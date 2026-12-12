# Overview

# Mock Payment

This system uses PAYUNi sandbox APIs. You may use the following card numbers to test it:

| Card number | Brand | Result |
|---|---|---|
| `4147631000000001` | Visa | payment succeeds |
| `3560511000000001` | JCB | payment succeeds |
| `4147631000000002` | Visa | payment fails (simulated 3D Secure mismatch, authorisation cancelled) |
| `3560511000000002` | JCB | payment fails (simulated 3D Secure mismatch, authorisation cancelled) |

Any future expiry date (e.g. `12/28`) and any 3-digit CVC (e.g. `123`) are accepted. These cards only
work in the sandbox (`sandbox-api.payuni.com.tw`). No real money is charged. A failed payment leaves the
top-up in status `F`, and a successful one credits the points once PayUNi's notify/return arrives.

# Schema notes

`001_schema.sql` implements the relational schema from the proposal (Figure 2 and Appendix 1).
`003_fundraiser_tag.sql` adds fundraiser tags.
`002_indexes.sql` holds the secondary indexes, kept separate so they can be benchmarked
(`npm run db:benchmark`, results in `docs/benchmark.md`). `analytics/` holds the analysis queries
that the admin dashboard runs.

## Differences from the proposal's data dictionary

The final report should be updated to match these changes.

| Where | Proposal | Implemented | Why |
|---|---|---|---|
| `USER` | table `USER`, PK `USER_ID` | table `users`, PK `id` | `USER` is reserved in PostgreSQL; better-auth expects `id` |
| `USER` | no password, no `STATUS` | `status` {A active, D deleted}; password hash lives in better-auth's `account` table | soft delete; the ER diagram had `status` but the data dictionary didn't |
| `USER` | — | `email_verified`, `banned`, `ban_reason`, `ban_expires`, `created_at`, `updated_at` | required by better-auth and its admin plugin (`banned` = admin suspension) |
| `USER.STUDENT_ID` | NOT NULL | NOT NULL + CHECK on the format; unique among **active** users (partial unique index) | a student can register again after deleting their account |
| `USER.EMAIL` | any address | must be `<student id>@ntu.edu.tw`; registration sets a random password and mails a set-password link, and `email_verified` becomes true when the password is set through it | owning the NTU mailbox proves being that student (NTU SSO is not available). Nobody can pre-claim another student's account, because the real student can always take it over through the link. Only verified accounts can sign in, and only verified, non-banned accounts receive the semester grant |
| New tables | — | `session`, `account`, `verification` | better-auth (login sessions, credentials, tokens), 16 tables in total |
| `FUNDRAISER_STAFF.ROLE` | `VARCHAR(200)`, meaning "Image URL", domain on `USER_ID` [1, 20] | `VARCHAR(20)` {admin, staff} | typos in the data dictionary |
| `MILESTONE.SEQ_ID`, `TIER.MIN_AMT` | mixed names | `seq_no`, `min_amount` everywhere | consistency with the relational schema figure |
| `TIER` | PK unspecified | PK (`fundraiser_id`, `seq_no`) | same as `MILESTONE` |
| `COMMENT_*.TITLE` | NOT NULL | nullable | comments in the UI have no title field |
| `COMMENT_*.CONTENT`, `POST.CONTENT` | nullable | NOT NULL | an empty comment or post is meaningless |
| `TOPUP.STATUS` | {S, F} | {P, S, F} | PayUNi confirms asynchronously, so an order is Pending until notify/return arrives |
| `TOPUP` | — | `type` {P PayUNi payment, G semester grant} | the 1000-credit semester grant needs a record in the credit history |
| Creator of a fundraiser | `CREATED_BY` | `created_by` stays the display name of the group/person; the creator is the first `fundraiser_staff` row with role `admin` | `CREATED_BY` is a name, not a user FK |
| `FUNDRAISER_TAG` | — | new table (`fundraiser_id`, `tag`), PK on both, `003_fundraiser_tag.sql`; every fundraiser needs 1–10 tags of up to 20 characters | lets users filter fundraisers by topic; tags are stored normalized (no leading `#`, Latin letters lower-cased, no commas) so a filter is an equality match |
| Referential triggers | everything `ON DELETE CASCADE` | see below | the course brief warns that cascading deletes destroy history |

### Delete behaviour

Users, fundraisers, posts and comments are never physically deleted. Their `status` changes
instead (users `D`, fundraisers `D` removed / `C` closed, posts and comments `D`). Every foreign key that
points at them from historical data is `ON DELETE RESTRICT`, so a stray `DELETE` fails instead of
taking donations with it. The affected tables are `donation`, `topup`, `transaction_event`, `report`,
`post`, `comment_*`.

`CASCADE` is kept only where the child rows have no meaning without the parent: `fundraiser_image`, `fundraiser_tag`,
`fundraiser_staff`, `milestone`, `tier`, and better-auth's `session` / `account`.

Deleting an account (`DELETE /api/me`) sets `status = 'D'` and clears personal data: the display name
becomes "已刪除的使用者", the email becomes `deleted-<id>@deleted.invalid`, and the real name, phone and
avatar are cleared. It also deletes the sessions and credentials. The donations, comments and top-ups
stay, attributed to the anonymised row. `student_id` is kept because the row still accounts for
university-funded credits, but no query that shows other users returns it for a deleted account.
Deletion is refused while the user is the only active admin of a fundraiser, or has a PayUNi order
started within the last hour that is still pending or failed (a failed order can be retried). Older pending orders are marked failed. A payment that still
arrives for a deleted account is never credited: it leaves an `S` transaction_event on an `F` topup,
which marks it for a manual refund.

### Derived attributes

As argued in the proposal's normalization section, `fundraiser.amount_raised` and
`milestone.status` are stored rather than computed. Both are updated inside the donation
transaction, so they cannot drift. `scripts/seed.ts` and the race test check that invariant. 
