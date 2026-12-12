// Generates a realistic NTU FUN dataset and bulk-loads it with COPY.
//
// It is a small simulation rather than independent random tables: students enrol by
// degree/entry year, receive 1000 credits at the start of each semester they are enrolled in,
// sometimes top up through PayUNi, and spend credits over the semester on fundraisers that are
// active at that moment (weighted by a heavy-tailed popularity). Balances, amount_raised and
// milestone status are therefore consistent with the donation rows. Output is deterministic
// for a given --seed and reference date.
//
// Usage: npm run db:seed                 full dataset (~70k users, ~3M donations since 110-1)
//        npm run db:seed -- --small      quick dataset for development
//        npm run db:seed -- --no-indexes leave out the secondary indexes of sql/002 and 006 (for before/after benchmarks)
// Requires sql/001, 003, 004, 005 and 007 to be applied (npm run db:migrate -- --only 001,003,004,005,007). Existing data is replaced.
// The secondary indexes (002, then 006 which swaps one of them for BRIN) are rebuilt after loading.
import { fakerZH_TW as faker } from "@faker-js/faker";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { finished } from "node:stream/promises";
import path from "node:path";
import pg from "pg";
import { from as copyFrom } from "pg-copy-streams";
import { hashPassword } from "../src/shared/password.ts";
import { DATABASE_URL } from "./env.ts";
import {
  COMMENTS, COMPETITIONS, DEPARTMENTS, FILL, POST_BODIES, POST_TITLES, REPLIES, REPORT_REASONS, TEMPLATES,
} from "./seed-content.ts";
import { avatarUrl, coverUrl } from "./seed-images.ts";

const args = process.argv.slice(2);
const SMALL = args.includes("--small");
const NO_INDEXES = args.includes("--no-indexes");
const SEED = Number(args[args.indexOf("--seed") + 1]) || 115;
const CFG = SMALL ? { users: 6000, fundraisers: 550 } : { users: 70000, fundraisers: 4000 };

const DAY = 86_400_000;
const HOUR = 3_600_000;
// Reference "now": start of today, Asia/Taipei.
const NOW = Math.floor((Date.now() + 8 * HOUR) / DAY) * DAY - 8 * HOUR;
const LAUNCH = Date.parse("2021-09-15T00:00:00+08:00");
const DEMO_PASSWORD = "password123";

// ---------------------------------------------------------------------------
// Deterministic randomness
// ---------------------------------------------------------------------------
function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(SEED);
faker.seed(SEED);
const int = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;
const chance = (p: number) => rand() < p;
const between = (a: number, b: number) => a + rand() * (b - a);
function weighted<T>(pairs: readonly (readonly [T, number])[]): T {
  let r = rand() * pairs.reduce((s, [, w]) => s + w, 0);
  for (const [v, w] of pairs) if ((r -= w) <= 0) return v;
  return pairs.at(-1)![0];
}
function poisson(mean: number) {
  if (mean > 30) return Math.max(0, Math.round(mean + Math.sqrt(mean) * gaussian()));
  const l = Math.exp(-mean);
  let k = 0;
  for (let p = rand(); p > l; p *= rand()) k++;
  return k;
}
function gaussian() {
  return Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
}
const fill = (s: string, vars: Record<string, string>) =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? pick(FILL[k] ?? [k]));

// ---------------------------------------------------------------------------
// Semesters (academic year, ROC calendar)
// ---------------------------------------------------------------------------
interface Semester { key: string; ay: number; start: number; end: number }
// The platform has run since 110-1, so the donation history spans 11 semesters (the report's
// large-data requirement); class start and end dates follow NTU's calendars.
const SEMESTERS: Semester[] = [
  { key: "110-1", ay: 110, start: Date.parse("2021-09-22T10:00:00+08:00"), end: Date.parse("2022-01-16T23:00:00+08:00") },
  { key: "110-2", ay: 110, start: Date.parse("2022-02-14T10:00:00+08:00"), end: Date.parse("2022-06-19T23:00:00+08:00") },
  { key: "111-1", ay: 111, start: Date.parse("2022-09-05T10:00:00+08:00"), end: Date.parse("2023-01-08T23:00:00+08:00") },
  { key: "111-2", ay: 111, start: Date.parse("2023-02-13T10:00:00+08:00"), end: Date.parse("2023-06-18T23:00:00+08:00") },
  { key: "112-1", ay: 112, start: Date.parse("2023-09-04T10:00:00+08:00"), end: Date.parse("2024-01-07T23:00:00+08:00") },
  { key: "112-2", ay: 112, start: Date.parse("2024-02-19T10:00:00+08:00"), end: Date.parse("2024-06-23T23:00:00+08:00") },
  { key: "113-1", ay: 113, start: Date.parse("2024-09-02T10:00:00+08:00"), end: Date.parse("2025-01-05T23:00:00+08:00") },
  { key: "113-2", ay: 113, start: Date.parse("2025-02-17T10:00:00+08:00"), end: Date.parse("2025-06-29T23:00:00+08:00") },
  { key: "114-1", ay: 114, start: Date.parse("2025-09-08T10:00:00+08:00"), end: Date.parse("2026-01-18T23:00:00+08:00") },
  { key: "114-2", ay: 114, start: Date.parse("2026-02-23T10:00:00+08:00"), end: Date.parse("2026-06-28T23:00:00+08:00") },
  { key: "115-1", ay: 115, start: Date.parse("2026-09-07T10:00:00+08:00"), end: Date.parse("2027-01-17T23:00:00+08:00") },
]
  .filter((s) => s.start < NOW)
  .map((s) => ({ ...s, end: Math.min(s.end, NOW - HOUR) }));

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------
interface User {
  id: number;
  studentId: string;
  fname: string;
  lname: string;
  displayName: string;
  email: string;
  tel: string;
  pfp: string | null;
  role: "user" | "admin";
  createdAt: number;
  semesters: Semester[];
  activity: number; // 0 = never donates
  balance: number;
}

const DEGREES = [
  { letter: "b", weight: 70, years: 4, entries: [107, 108, 109, 110, 111, 112, 113, 114, 115] },
  { letter: "r", weight: 25, years: 2, entries: [109, 110, 111, 112, 113, 114, 115] },
  { letter: "d", weight: 5, years: 5, entries: [106, 107, 108, 109, 110, 111, 112, 113, 114, 115] },
] as const;
const seqByPrefix = new Map<string, number>();
const users: User[] = [];

function addUser(u: Omit<User, "id" | "balance">) {
  const user = { ...u, id: users.length + 1, balance: 0 };
  users.push(user);
  return user;
}

function mobile() {
  return `09${String(int(0, 99_999_999)).padStart(8, "0")}`;
}

// Fixed accounts used in the README walkthrough.
addUser({
  studentId: "z00000001", fname: "管理員", lname: "系統", displayName: "NTU FUN 管理員", email: "admin@ntufun.tw",
  tel: "0223633633", pfp: null, role: "admin", createdAt: LAUNCH, semesters: [], activity: 0,
});
const demoOrganizer = addUser({
  studentId: "b13705999", fname: "小明", lname: "陳", displayName: "陳小明", email: "organizer@ntu.edu.tw",
  tel: mobile(), pfp: null, role: "user", createdAt: SEMESTERS[0]!.start - 5 * DAY, semesters: SEMESTERS, activity: 1,
});
const demoSupporter = addUser({
  studentId: "b14902999", fname: "小華", lname: "林", displayName: "林小華", email: "supporter@ntu.edu.tw",
  tel: mobile(), pfp: null, role: "user", createdAt: SEMESTERS.find((s) => s.ay >= 114)!.start - 3 * DAY,
  semesters: SEMESTERS.filter((s) => s.ay >= 114), activity: 0.3,
});

while (users.length < CFG.users) {
  const degree = weighted(DEGREES.map((d) => [d, d.weight] as const));
  const entry = pick(degree.entries);
  const semesters = SEMESTERS.filter((s) => entry <= s.ay && s.ay < entry + degree.years);
  if (semesters.length === 0) continue;
  const [dept] = pick(DEPARTMENTS);
  const prefix = `${degree.letter}${String(entry % 100).padStart(2, "0")}${dept}`;
  const seq = (seqByPrefix.get(prefix) ?? 0) + 1;
  if (seq > 999) continue;
  seqByPrefix.set(prefix, seq);
  const studentId = `${prefix}${String(seq).padStart(3, "0")}`;
  const lname = faker.person.lastName();
  const fname = faker.person.firstName();
  addUser({
    studentId,
    fname,
    lname,
    displayName: chance(0.7) ? `${lname}${fname}` : chance(0.5) ? fname : `${fname}${pick(["", "同學", "醬", "der"])}`,
    email: `${studentId}@ntu.edu.tw`,
    tel: mobile(),
    pfp: chance(0.15) ? avatarUrl(users.length + 1) : null, // = the user's id
    role: "user",
    createdAt: Math.max(LAUNCH, semesters[0]!.start - between(0, 20) * DAY),
    semesters,
    activity: chance(0.22) ? 0 : Math.exp(gaussian() * 0.6) * 0.9,
  });
}
console.log(`users: ${users.length}`);

// ---------------------------------------------------------------------------
// Fundraisers
// ---------------------------------------------------------------------------
interface Fundraiser {
  id: number;
  title: string;
  description: string;
  createdBy: string;
  createdAt: number;
  endsAt: number;
  status: "A" | "C" | "D";
  popularity: number;
  template: (typeof TEMPLATES)[number];
  staff: { userId: number; role: "admin" | "staff" }[];
  raised: number;
  supporters: Set<number>;
  images: string[];
  tags: string[];
}

const fundraisers: Fundraiser[] = [];
const semesterWeights = SEMESTERS.map((s) => [s, s.end - s.start] as const);
const activeUsersAt = (t: number) => users.filter((u) => u.role === "user" && u.createdAt <= t);

for (let id = 1; id <= CFG.fundraisers; id++) {
  const sem = weighted(semesterWeights);
  const createdAt = Math.min(between(sem.start - 7 * DAY, sem.end - 10 * DAY), NOW - 2 * DAY);
  const endsAt = createdAt + int(21, 100) * DAY + int(0, 23) * HOUR;
  const template = weighted(TEMPLATES.map((t) => [t, 1] as const));
  const candidates = activeUsersAt(createdAt);
  const organizer = pick(candidates);
  const [, deptName] = pick(DEPARTMENTS);
  // One value per blank, so the title and description talk about the same place / product.
  const vars: Record<string, string> = Object.fromEntries(Object.entries(FILL).map(([k, v]) => [k, pick(v)]));
  vars.dept = deptName;
  let personal = !template.orgs;
  if (template.category === "學術競賽") {
    [vars.org, vars.competition] = pick(COMPETITIONS);
  } else if (template.orgs) {
    vars.org = pick(template.orgs);
  } else if (template.category === "學生創業" && chance(0.5)) {
    vars.org = `${deptName}${pick(["新創團隊", "專題小組", "實驗室團隊"])}`;
    personal = false;
  }
  vars.org ??= `${deptName} ${organizer.lname}${organizer.fname}`;
  const org = vars.org;
  const staff: Fundraiser["staff"] = [{ userId: organizer.id, role: "admin" }];
  for (let i = poisson(personal ? 0.3 : 1.5); i > 0; i--) {
    const u = pick(candidates);
    if (!staff.some((s) => s.userId === u.id)) staff.push({ userId: u.id, role: chance(0.15) ? "admin" : "staff" });
  }
  fundraisers.push({
    id,
    title: fill(pick(template.titles), vars).slice(0, 100),
    description: fill(pick(template.descriptions), vars).slice(0, 1000),
    createdBy: org.slice(0, 100),
    createdAt,
    endsAt,
    status: endsAt <= NOW ? "C" : "A",
    // Heavy tail: a few fundraisers draw most of the attention.
    popularity: template.appeal * Math.min(15, Math.pow(1 - rand(), -1 / 1.5)),
    template,
    staff,
    raised: 0,
    supporters: new Set(),
    // The image pool in R2 (npm run images:seed), picked without drawing random numbers.
    images: Array.from({ length: int(1, 4) }, (_, n) => coverUrl(id * 7 + n + 1)),
    // Every fundraiser has its category; about half also name the department, so tag searches can combine.
    tags: [template.category, ...(chance(0.5) ? [deptName.slice(0, 20)] : [])],
  });
}

// The demo organizer runs three of the most popular fundraisers that are still active.
for (const f of fundraisers.filter((f) => f.status === "A").sort((a, b) => b.popularity - a.popularity).slice(0, 3)) {
  f.staff = [{ userId: demoOrganizer.id, role: "admin" }, ...f.staff.filter((s) => s.userId !== demoOrganizer.id).map((s) => ({ ...s, role: "staff" as const }))];
}
console.log(`fundraisers: ${fundraisers.length}`);

// Active fundraisers per day, with cumulative popularity for weighted picks.
const dayIndex = (t: number) => Math.floor((t - LAUNCH) / DAY);
const activeByDay: { ids: Int32Array; cum: Float64Array }[] = [];
for (let d = 0; d <= dayIndex(NOW); d++) {
  const dayStart = LAUNCH + d * DAY;
  const list = fundraisers.filter((f) => f.createdAt <= dayStart + DAY && f.endsAt > dayStart);
  const ids = new Int32Array(list.length);
  const cum = new Float64Array(list.length);
  let s = 0;
  list.forEach((f, i) => {
    ids[i] = f.id;
    // Fresh fundraisers get a boost; interest fades with age.
    const ageDays = (dayStart - f.createdAt) / DAY;
    s += f.popularity * (ageDays < 7 ? 1.6 : ageDays > 150 ? 0.15 : ageDays > 60 ? 0.5 : 1);
    cum[i] = s;
  });
  activeByDay.push({ ids, cum });
}
function pickActiveFundraiser(t: number) {
  const day = activeByDay[dayIndex(t)];
  if (!day || day.ids.length === 0) return null;
  const r = rand() * day.cum[day.cum.length - 1]!;
  let lo = 0;
  let hi = day.cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (day.cum[mid]! < r) lo = mid + 1;
    else hi = mid;
  }
  return fundraisers[day.ids[lo]! - 1]!;
}

// ---------------------------------------------------------------------------
// Money: grants, PayUNi top-ups, donations
// ---------------------------------------------------------------------------
interface Topup { userId: number; amount: number; createdAt: number; status: "S" | "F"; type: "P" | "G" }
const topups: Topup[] = [];
const AMOUNTS = [[10, 25], [20, 20], [30, 10], [50, 20], [100, 15], [200, 6], [500, 3], [1000, 1]] as const;

const donationCap = SMALL ? 1_000_000 : 6_000_000;
const dUser = new Int32Array(donationCap);
const dFund = new Int32Array(donationCap);
const dAmount = new Int32Array(donationCap);
const dTime = new Float64Array(donationCap);
let nDonations = 0;

for (const u of users) {
  for (const sem of u.semesters) {
    if (u.createdAt > sem.start) continue;
    const events: { t: number; amount?: number; purchase?: Topup }[] = [];
    topups.push({ userId: u.id, amount: 1000, createdAt: sem.start, status: "S", type: "G" });
    u.balance += 1000;
    if (u.activity > 0 && chance(Math.min(0.25, 0.06 * u.activity))) {
      for (let i = int(1, 2); i > 0; i--) {
        const t = between(sem.start + DAY, sem.end);
        const purchase: Topup = { userId: u.id, amount: pick([100, 200, 300, 500, 1000]), createdAt: t, status: chance(0.95) ? "S" : "F", type: "P" };
        topups.push(purchase);
        events.push({ t, purchase });
      }
    }
    for (let k = u.activity === 0 ? 0 : poisson(u.activity * 17); k > 0; k--) {
      events.push({ t: between(sem.start + HOUR, sem.end), amount: weighted(AMOUNTS) });
    }
    events.sort((a, b) => a.t - b.t);
    for (const e of events) {
      if (e.purchase) {
        if (e.purchase.status === "S") u.balance += e.purchase.amount;
        continue;
      }
      if (u.balance < 10) continue;
      const f = pickActiveFundraiser(e.t);
      // Fundraisers are bucketed by day, so check the exact window too (its last day ends at endsAt).
      if (!f || f.createdAt > e.t || f.endsAt <= e.t || nDonations >= donationCap) continue;
      const amount = Math.min(e.amount!, u.balance);
      u.balance -= amount;
      f.raised += amount;
      f.supporters.add(u.id);
      dUser[nDonations] = u.id;
      dFund[nDonations] = f.id;
      dAmount[nDonations] = amount;
      dTime[nDonations] = e.t;
      nDonations++;
    }
  }
}
// donation_id follows time, as a serial column would.
const donationOrder = Array.from({ length: nDonations }, (_, i) => i).sort((a, b) => dTime[a]! - dTime[b]!);
topups.sort((a, b) => a.createdAt - b.createdAt);
console.log(`donations: ${nDonations}, top-ups: ${topups.length}`);

// ---------------------------------------------------------------------------
// Milestones and tiers (goals set relative to how the fundraiser actually did)
// ---------------------------------------------------------------------------
const milestones: { fid: number; seq: number; name: string; desc: string; goal: number; status: "F" | "R" }[] = [];
const tiers: { fid: number; seq: number; name: string; desc: string; min: number }[] = [];
for (const f of fundraisers) {
  const k = Math.min(f.template.milestones.length, int(1, 4));
  const base = Math.max(f.raised, 800);
  const goals = [...new Set(Array.from({ length: k }, () => Math.max(300, Math.round((base * between(0.3, f.status === "A" ? 1.8 : 1.3)) / 100) * 100)))].sort((a, b) => a - b);
  goals.forEach((goal, i) => {
    const [name, desc] = f.template.milestones[i]!;
    milestones.push({ fid: f.id, seq: i + 1, name, desc: fill(desc, {}), goal, status: goal <= f.raised ? "R" : "F" });
  });
  const tierCount = Math.min(f.template.tiers.length, int(1, 4));
  const thresholds = [30, 50, 100, 200, 300, 500, 800, 1000, 2000].filter(() => chance(0.5)).slice(0, tierCount);
  while (thresholds.length < tierCount) thresholds.push((thresholds.at(-1) ?? 50) * 2);
  thresholds.sort((a, b) => a - b).forEach((min, i) => {
    const [name, desc] = f.template.tiers[i]!;
    tiers.push({ fid: f.id, seq: i + 1, name, desc, min });
  });
}

// ---------------------------------------------------------------------------
// Posts, comments, reports
// ---------------------------------------------------------------------------
const lastActivity = (f: Fundraiser) => Math.min(NOW - HOUR, f.endsAt + 21 * DAY);
const supportersOf = (f: Fundraiser) => [...f.supporters];

interface Post { id: number; fid: number; creator: number; title: string; content: string; createdAt: number; modifiedAt: number; status: "A" | "D" }
const posts: Post[] = [];
for (const f of fundraisers) {
  const n = Math.min(12, poisson(0.8 + Math.sqrt(f.popularity)));
  const times = Array.from({ length: n }, () => between(f.createdAt + HOUR, lastActivity(f))).sort((a, b) => a - b);
  for (const t of times) {
    posts.push({
      id: 0,
      fid: f.id,
      creator: pick(f.staff).userId,
      title: pick(POST_TITLES),
      content: fill(pick(POST_BODIES), { n: String(int(3, 9)) }),
      createdAt: t,
      modifiedAt: chance(0.2) ? t + between(1, 48) * HOUR : t,
      status: chance(0.03) ? "D" : "A",
    });
  }
}
posts.sort((a, b) => a.createdAt - b.createdAt).forEach((p, i) => (p.id = i + 1));

interface CommentRow { id: number; userId: number; parent: number; content: string; createdAt: number; replyTo: number | null; status: "A" | "D"; modifiedAt: number; tmp: number; replyTmp: number | null }
function makeComments(parentId: number, start: number, end: number, authors: number[], staff: number[], count: number, out: CommentRow[]) {
  const roots: CommentRow[] = [];
  for (let i = 0; i < count && authors.length; i++) {
    const t = between(start, end);
    const isReply = roots.length > 0 && chance(0.2);
    const parent = isReply ? pick(roots) : null;
    const created = parent ? Math.min(end, parent.createdAt + between(0.2, 72) * HOUR) : t;
    const row: CommentRow = {
      id: 0,
      userId: parent && chance(0.6) ? pick(staff) : pick(authors),
      parent: parentId,
      content: parent ? pick(REPLIES) : pick(COMMENTS),
      createdAt: created,
      replyTo: null,
      status: chance(0.02) ? "D" : "A",
      modifiedAt: chance(0.05) ? created + between(0.1, 10) * HOUR : created,
      tmp: out.length,
      replyTmp: parent ? parent.tmp : null,
    };
    out.push(row);
    if (!parent) roots.push(row);
  }
}
function finalizeComments(rows: CommentRow[]) {
  rows.sort((a, b) => a.createdAt - b.createdAt || (a.replyTmp === null ? -1 : 1));
  const idByTmp = new Map<number, number>();
  rows.forEach((r, i) => {
    r.id = i + 1;
    idByTmp.set(r.tmp, r.id);
  });
  for (const r of rows) r.replyTo = r.replyTmp === null ? null : idByTmp.get(r.replyTmp)!;
}

const fundraiserComments: CommentRow[] = [];
for (const f of fundraisers) {
  const supporters = supportersOf(f);
  const count = Math.min(150, poisson(Math.pow(supporters.length, 0.6) * 0.8));
  makeComments(f.id, f.createdAt + HOUR, lastActivity(f), supporters, f.staff.map((s) => s.userId), count, fundraiserComments);
}
finalizeComments(fundraiserComments);

const postComments: CommentRow[] = [];
for (const p of posts) {
  const f = fundraisers[p.fid - 1]!;
  const supporters = supportersOf(f);
  makeComments(p.id, p.createdAt + 0.5 * HOUR, Math.max(p.createdAt + HOUR, lastActivity(f)), supporters, f.staff.map((s) => s.userId), Math.min(30, poisson(Math.pow(supporters.length, 0.35))), postComments);
}
finalizeComments(postComments);

// Reports: concentrated on a handful of problematic fundraisers, a few scattered elsewhere.
interface Report { userId: number; fid: number; title: string; content: string; submittedAt: number; status: "A" | "R" }
const reports: Report[] = [];
const withSupporters = fundraisers.filter((f) => f.supporters.size > 5);
const troubled = new Set<Fundraiser>();
while (troubled.size < Math.round(withSupporters.length * 0.05)) troubled.add(pick(withSupporters));
for (const f of troubled) {
  const removed = chance(0.3);
  if (removed) f.status = "D";
  const supporters = supportersOf(f);
  for (let i = int(3, removed ? 25 : 12); i > 0; i--) {
    const [title, content] = pick(REPORT_REASONS);
    const submittedAt = between(f.createdAt + DAY, lastActivity(f));
    reports.push({ userId: pick(supporters), fid: f.id, title, content, submittedAt, status: removed || submittedAt < NOW - 45 * DAY || chance(0.5) ? "R" : "A" });
  }
}
for (let i = Math.round(withSupporters.length * 0.3); i > 0; i--) {
  const f = pick(withSupporters);
  const [title, content] = pick(REPORT_REASONS);
  const submittedAt = between(f.createdAt + DAY, lastActivity(f));
  reports.push({ userId: pick(supportersOf(f)), fid: f.id, title, content, submittedAt, status: submittedAt < NOW - 30 * DAY || chance(0.6) ? "R" : "A" });
}
reports.sort((a, b) => a.submittedAt - b.submittedAt);
console.log(`posts: ${posts.length}, comments: ${fundraiserComments.length} + ${postComments.length}, reports: ${reports.length}`);

// ---------------------------------------------------------------------------
// Load
// ---------------------------------------------------------------------------
type Cell = string | number | boolean | null | undefined;
const iso = (t: number) => new Date(t).toISOString();
function csv(row: Cell[]) {
  return (
    row
      .map((v) => {
        if (v === null || v === undefined) return "";
        if (typeof v === "boolean") return v ? "t" : "f";
        if (typeof v === "number") return String(v);
        return `"${v.replace(/"/g, '""')}"`;
      })
      .join(",") + "\n"
  );
}

async function copy(client: pg.Client, table: string, columns: string[], rows: Iterable<Cell[]>) {
  const started = Date.now();
  const stream = client.query(copyFrom(`COPY ${table} (${columns.join(", ")}) FROM STDIN WITH (FORMAT csv)`));
  let n = 0;
  for (const row of rows) {
    n++;
    if (!stream.write(csv(row))) await once(stream, "drain");
  }
  stream.end();
  await finished(stream);
  console.log(`  ${table.padEnd(20)} ${String(n).padStart(9)} rows  ${Date.now() - started} ms`);
}

const client = new pg.Client({ connectionString: DATABASE_URL });
await client.connect();
const exists = await client.query("SELECT to_regclass('public.users') IS NOT NULL AND to_regclass('public.fundraiser_tag') IS NOT NULL AND to_regclass('public.donation_daily') IS NOT NULL AND to_regclass('public.admin_log') IS NOT NULL AS t");
if (!exists.rows[0].t) {
  console.error("schema missing: run `npm run db:migrate -- --only 001,003,004,005,007` first");
  process.exit(1);
}

const INDEX_MIGRATIONS = ["002_indexes.sql", "006_donation_created_brin.sql"];
const indexSql = INDEX_MIGRATIONS.map((f) => readFileSync(path.resolve(import.meta.dirname, "../sql", f), "utf8")).join("\n");
const secondaryIndexes = [...indexSql.matchAll(/CREATE INDEX IF NOT EXISTS (\w+)/g)].map((m) => m[1]!);
const passwordHash = await hashPassword(DEMO_PASSWORD);

console.log("loading…");
await client.query("BEGIN");
await client.query(`TRUNCATE users, session, account, verification, fundraiser, fundraiser_image, fundraiser_tag, fundraiser_staff, milestone, tier,
                    post, comment_fundraiser, comment_post, report, topup, transaction_event, donation, donation_daily RESTART IDENTITY CASCADE`);
// Load without secondary indexes (faster); they are recreated at the end unless --no-indexes.
for (const name of secondaryIndexes) await client.query(`DROP INDEX IF EXISTS ${name}`);
await client.query("DELETE FROM schema_migrations WHERE name = ANY($1)", [INDEX_MIGRATIONS]);

await copy(client, "users",
  ["id", "student_id", "fname", "lname", "display_name", "email", "email_verified", "tel_no", "pfp_url", "account_balance", "role", "status", "created_at", "updated_at"],
  users.map((u) => [u.id, u.studentId, u.fname, u.lname, u.displayName.slice(0, 50), u.email, true, u.tel, u.pfp, u.balance, u.role, "A", iso(u.createdAt), iso(u.createdAt)]));
await copy(client, "account", ["user_id", "account_id", "provider_id", "password", "created_at", "updated_at"],
  users.map((u) => [u.id, String(u.id), "credential", passwordHash, iso(u.createdAt), iso(u.createdAt)]));
await copy(client, "fundraiser", ["fundraiser_id", "title", "description", "created_by", "created_at", "ends_at", "amount_raised", "status"],
  fundraisers.map((f) => [f.id, f.title, f.description, f.createdBy, iso(f.createdAt), iso(f.endsAt), f.raised, f.status]));
await copy(client, "fundraiser_image", ["fundraiser_id", "seq_no", "url"],
  fundraisers.flatMap((f) => f.images.map((url, i) => [f.id, i + 1, url])));
await copy(client, "fundraiser_tag", ["fundraiser_id", "tag"],
  fundraisers.flatMap((f) => [...new Set(f.tags)].map((tag) => [f.id, tag])));
await copy(client, "fundraiser_staff", ["user_id", "fundraiser_id", "role"],
  fundraisers.flatMap((f) => f.staff.map((s) => [s.userId, f.id, s.role])));
await copy(client, "milestone", ["fundraiser_id", "seq_no", "name", "description", "goal_amt", "status"],
  milestones.map((m) => [m.fid, m.seq, m.name, m.desc, m.goal, m.status]));
await copy(client, "tier", ["fundraiser_id", "seq_no", "name", "description", "min_amount"],
  tiers.map((t) => [t.fid, t.seq, t.name, t.desc, t.min]));
await copy(client, "post", ["post_id", "fundraiser_id", "creator_id", "title", "content", "created_at", "status", "last_modified_at"],
  posts.map((p) => [p.id, p.fid, p.creator, p.title, p.content, iso(p.createdAt), p.status, iso(p.modifiedAt)]));
const commentCols = (parent: string) => ["comment_id", "user_id", parent, "content", "created_at", "reply_to", "status", "last_modified_at"];
const commentRow = (c: CommentRow): Cell[] => [c.id, c.userId, c.parent, c.content, iso(c.createdAt), c.replyTo, c.status, iso(c.modifiedAt)];
await copy(client, "comment_fundraiser", commentCols("fundraiser_id"), fundraiserComments.map(commentRow));
await copy(client, "comment_post", commentCols("post_id"), postComments.map(commentRow));
await copy(client, "report", ["user_id", "fundraiser_id", "title", "content", "submitted_at", "status"],
  reports.map((r) => [r.userId, r.fid, r.title, r.content, iso(r.submittedAt), r.status]));
await copy(client, "topup", ["order_id", "user_id", "amount", "created_at", "status", "type"],
  topups.map((t, i) => [i + 1, t.userId, t.amount, iso(t.createdAt), t.status, t.type]));
// PayUNi sends a server-side notify and the browser comes back through return (sometimes it never does).
await copy(client, "transaction_event", ["order_id", "event_type", "payuni_trade_no", "amount", "received_at", "status"],
  (function* () {
    for (const [i, t] of topups.entries()) {
      if (t.type !== "P") continue;
      const tradeNo = `${Math.floor(t.createdAt / 1000)}${String(int(0, 99999)).padStart(5, "0")}`;
      const status = t.status;
      yield [i + 1, "notify", tradeNo, t.amount, iso(t.createdAt + int(2, 40) * 1000), status];
      if (chance(0.9)) yield [i + 1, "return", tradeNo, t.amount, iso(t.createdAt + int(5, 90) * 1000), status];
    }
  })());
await copy(client, "donation", ["donation_id", "user_id", "fundraiser_id", "amount", "created_at", "status"],
  (function* () {
    let id = 0;
    for (const i of donationOrder) yield [++id, dUser[i]!, dFund[i]!, dAmount[i]!, iso(dTime[i]!), "S"];
  })());

for (const [table, column] of [
  ["users", "id"], ["account", "id"], ["fundraiser", "fundraiser_id"], ["post", "post_id"], ["comment_fundraiser", "comment_id"],
  ["comment_post", "comment_id"], ["report", "report_id"], ["topup", "order_id"], ["transaction_event", "event_id"], ["donation", "donation_id"],
] as const) {
  await client.query(`SELECT setval(pg_get_serial_sequence('${table}', '${column}'), GREATEST((SELECT MAX(${column}) FROM ${table}), 1))`);
}
await client.query("COMMIT");

if (!NO_INDEXES) {
  const started = Date.now();
  await client.query(indexSql);
  await client.query("INSERT INTO schema_migrations (name) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING", [INDEX_MIGRATIONS]);
  console.log(`secondary indexes created in ${Date.now() - started} ms`);
} else {
  console.log("secondary indexes skipped (--no-indexes); create them later with `npm run db:migrate`");
}
// The rollup the daily cron maintains, built for every complete day.
await client.query(readFileSync(path.resolve(import.meta.dirname, "../sql/rollup/donation_daily_refresh.sql"), "utf8"));
await client.query("ANALYZE");
await client.end();

console.log(`\ndone. Demo accounts (password: ${DEMO_PASSWORD}):
  admin@ntufun.tw        platform admin
  organizer@ntu.edu.tw   runs ${fundraisers.filter((f) => f.staff.some((s) => s.userId === demoOrganizer.id)).length} fundraisers
  supporter@ntu.edu.tw   balance ${demoSupporter.balance}
  any student, e.g. ${users[10]!.email}`);
