import { zValidator } from "@hono/zod-validator";
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../types";
import { fail, idParam, isAdminOverride, logAdminAction, requireStaff, requireUser, requireVisibleFundraiser, staffRole } from "../util";
import { lockFundraiser, requireSupporterOrStaff } from "./fundraisers";
import { withTx } from "../db";

const postBody = z.object({ title: z.string().trim().min(1).max(100), content: z.string().trim().min(1).max(1000) });
const commentBody = z.object({
  content: z.string().trim().min(1).max(1000),
  title: z.string().trim().max(100).optional(),
  replyTo: z.number().int().positive().nullable().optional(),
});

/** Both comment tables share a shape; `kind` picks the table and its parent column. */
const COMMENT = {
  fundraiser: { table: "comment_fundraiser", parent: "fundraiser_id" },
  post: { table: "comment_post", parent: "post_id" },
} as const;
type CommentKind = keyof typeof COMMENT;

const commentSelect = (kind: CommentKind) => `
  SELECT c.comment_id, c.user_id, c.title,
         CASE WHEN c.status = 'A' THEN c.content ELSE NULL END AS content,
         c.created_at, c.reply_to, c.status, c.last_modified_at, u.display_name, u.pfp_url
  FROM ${COMMENT[kind].table} c JOIN users u ON u.id = c.user_id
  WHERE c.${COMMENT[kind].parent} = $1
  ORDER BY c.created_at`;

/** The fundraiser a visible post belongs to; 404 if the post or its fundraiser was removed. */
async function fundraiserOfPost(c: Context<AppEnv>, postId: number) {
  const db = await c.var.db();
  const { rows } = await db.query<{ fundraiser_id: number }>("SELECT fundraiser_id FROM post WHERE post_id = $1 AND status = 'A'", [postId]);
  const fundraiserId = rows[0]?.fundraiser_id ?? fail(404, "找不到貼文");
  await requireVisibleFundraiser(c, fundraiserId);
  return fundraiserId;
}

/** Routes nested under /api/fundraisers/:id */
export const fundraiserPosts = new Hono<AppEnv>()
  .get("/:id/posts", async (c) => {
    const id = idParam(c);
    const db = await c.var.db();
    await requireVisibleFundraiser(c, id);
    const { rows } = await db.query(
      `SELECT p.post_id, p.title, p.content, p.created_at, p.last_modified_at, u.display_name AS creator_name,
              (SELECT COUNT(*) FROM comment_post cp WHERE cp.post_id = p.post_id AND cp.status = 'A')::int AS comment_count
       FROM post p JOIN users u ON u.id = p.creator_id
       WHERE p.fundraiser_id = $1 AND p.status = 'A'
       ORDER BY p.created_at DESC`,
      [id],
    );
    return c.json(rows);
  })
  .post("/:id/posts", zValidator("json", postBody), async (c) => {
    const id = idParam(c);
    const { title, content } = c.req.valid("json");
    const postId = await withTx(c, async (db) => {
      await lockFundraiser(db, id);
      const user = await requireStaff(c, id); // under the lock, like staff changes
      const { rows } = await db.query<{ post_id: number }>(
        "INSERT INTO post (fundraiser_id, creator_id, title, content) VALUES ($1, $2, $3, $4) RETURNING post_id",
        [id, user.id, title, content],
      );
      if (await isAdminOverride(c, db, id)) {
        await logAdminAction(db, user.id, { action: "post.create", targetType: "post", targetId: rows[0]!.post_id, detail: { fundraiser_id: id, title } });
      }
      return rows[0]!.post_id;
    });
    return c.json({ postId }, 201);
  })
  .get("/:id/comments", async (c) => {
    const id = idParam(c);
    const db = await c.var.db();
    await requireVisibleFundraiser(c, id);
    const { rows } = await db.query(commentSelect("fundraiser"), [id]);
    return c.json(rows);
  })
  .post("/:id/comments", zValidator("json", commentBody), async (c) => {
    const id = idParam(c);
    const user = requireUser(c);
    const body = c.req.valid("json");
    const db = await c.var.db();
    await requireVisibleFundraiser(c, id);
    await requireSupporterOrStaff(db, user.id, id);
    return c.json(await insertComment(db, "fundraiser", id, user.id, body), 201);
  });

/** Routes under /api/posts and /api/comments */
export const posts = new Hono<AppEnv>()
  .get("/posts/:id", async (c) => {
    const id = idParam(c);
    const db = await c.var.db();
    const { rows } = await db.query(
      `SELECT p.post_id, p.fundraiser_id, p.title, p.content, p.created_at, p.last_modified_at, u.display_name AS creator_name, f.title AS fundraiser_title
       FROM post p JOIN users u ON u.id = p.creator_id JOIN fundraiser f ON f.fundraiser_id = p.fundraiser_id
       WHERE p.post_id = $1 AND p.status = 'A'`,
      [id],
    );
    if (!rows[0]) return fail(404, "找不到貼文");
    await requireVisibleFundraiser(c, rows[0].fundraiser_id);
    const comments = await db.query(commentSelect("post"), [id]);
    return c.json({ ...rows[0], comments: comments.rows });
  })
  // Optimistic concurrency: the client sends the last_modified_at it loaded; a stale edit gets 409.
  .patch("/posts/:id", zValidator("json", postBody.extend({ lastModifiedAt: z.string() })), async (c) => {
    const id = idParam(c);
    const { title, content, lastModifiedAt } = c.req.valid("json");
    const rows = await withTx(c, async (db) => {
      const fundraiserId = await fundraiserOfPost(c, id);
      await lockFundraiser(db, fundraiserId);
      const user = await requireStaff(c, fundraiserId);
      const updated = (await db.query(
      `UPDATE post SET title = $2, content = $3, last_modified_at = now()
       WHERE post_id = $1 AND status = 'A' AND date_trunc('milliseconds', last_modified_at) = date_trunc('milliseconds', $4::timestamptz)
       RETURNING last_modified_at`,
        [id, title, content, lastModifiedAt],
      )).rows;
      if (updated[0] && (await isAdminOverride(c, db, fundraiserId))) {
        await logAdminAction(db, user.id, { action: "post.update", targetType: "post", targetId: id, detail: { fundraiser_id: fundraiserId, title } });
      }
      return updated;
    });
    if (!rows[0]) return fail(409, "貼文已被其他人修改，請重新載入後再編輯");
    return c.json({ lastModifiedAt: rows[0].last_modified_at });
  })
  .delete("/posts/:id", async (c) => {
    const id = idParam(c);
    await withTx(c, async (db) => {
      const fundraiserId = await fundraiserOfPost(c, id);
      await lockFundraiser(db, fundraiserId);
      const user = await requireStaff(c, fundraiserId);
      const { rowCount } = await db.query(
        "UPDATE post SET status = 'D', last_modified_at = now() WHERE post_id = $1 AND status <> 'D'",
        [id],
      );
      if (rowCount && (await isAdminOverride(c, db, fundraiserId))) {
        await logAdminAction(db, user.id, { action: "post.delete", targetType: "post", targetId: id, detail: { fundraiser_id: fundraiserId } });
      }
    });
    return c.json({ ok: true });
  })
  .post("/posts/:id/comments", zValidator("json", commentBody), async (c) => {
    const id = idParam(c);
    const user = requireUser(c);
    const body = c.req.valid("json");
    const db = await c.var.db();
    await requireSupporterOrStaff(db, user.id, await fundraiserOfPost(c, id));
    return c.json(await insertComment(db, "post", id, user.id, body), 201);
  })
  .patch(
    "/comments/:kind/:id",
    zValidator("param", z.object({ kind: z.enum(["fundraiser", "post"]), id: z.coerce.number().int().positive() })),
    zValidator("json", commentBody.pick({ content: true, title: true })),
    async (c) => {
      const user = requireUser(c);
      const { kind, id } = c.req.valid("param");
      const { content, title } = c.req.valid("json");
      const db = await c.var.db();
      const { rowCount } = await db.query(
        `UPDATE ${COMMENT[kind].table} SET content = $3, title = $4, last_modified_at = now()
         WHERE comment_id = $1 AND user_id = $2 AND status = 'A'`,
        [id, user.id, content, title ?? null],
      );
      if (!rowCount) fail(404, "找不到留言或沒有權限");
      return c.json({ ok: true });
    },
  )
  // Soft delete: by the author, the fundraiser's staff, or a platform admin.
  .delete(
    "/comments/:kind/:id",
    zValidator("param", z.object({ kind: z.enum(["fundraiser", "post"]), id: z.coerce.number().int().positive() })),
    async (c) => {
      const user = requireUser(c);
      const { kind, id } = c.req.valid("param");
      const db = await c.var.db();
      const fundraiserExpr =
        kind === "fundraiser" ? "c.fundraiser_id" : "(SELECT fundraiser_id FROM post p WHERE p.post_id = c.post_id)";
      const { rows } = await db.query<{ user_id: number; fundraiser_id: number }>(
        `SELECT c.user_id, ${fundraiserExpr} AS fundraiser_id FROM ${COMMENT[kind].table} c WHERE c.comment_id = $1`,
        [id],
      );
      const row = rows[0] ?? fail(404, "找不到留言");
      const ownOrStaff = row.user_id === user.id || !!(await staffRole(db, user.id, row.fundraiser_id));
      if (!ownOrStaff && user.role !== "admin") fail(403, "沒有刪除此留言的權限");
      await withTx(c, async (tx) => {
        const { rowCount } = await tx.query(
          `UPDATE ${COMMENT[kind].table} SET status = 'D', last_modified_at = now() WHERE comment_id = $1 AND status <> 'D'`,
          [id],
        );
        // Deleting someone else's comment on a fundraiser they don't belong to is an admin operation.
        if (rowCount && !ownOrStaff) {
          await logAdminAction(tx, user.id, {
            action: "comment.delete",
            targetType: COMMENT[kind].table as "comment_fundraiser" | "comment_post",
            targetId: id,
            detail: { fundraiser_id: row.fundraiser_id, author_id: row.user_id },
          });
        }
      });
      return c.json({ ok: true });
    },
  );

async function insertComment(
  db: Awaited<ReturnType<AppEnv["Variables"]["db"]>>,
  kind: CommentKind,
  parentId: number,
  userId: number,
  body: z.infer<typeof commentBody>,
) {
  const { table, parent } = COMMENT[kind];
  if (body.replyTo) {
    const { rows } = await db.query(`SELECT 1 FROM ${table} WHERE comment_id = $1 AND ${parent} = $2`, [body.replyTo, parentId]);
    if (!rows.length) fail(422, "回覆的留言不存在");
  }
  const { rows } = await db.query(
    `INSERT INTO ${table} (user_id, ${parent}, title, content, reply_to) VALUES ($1, $2, $3, $4, $5) RETURNING comment_id`,
    [userId, parentId, body.title ?? null, body.content, body.replyTo ?? null],
  );
  return { commentId: rows[0].comment_id };
}
