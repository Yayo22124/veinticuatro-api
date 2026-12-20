import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { AppEnv } from "../env";
import { hashPassword, randomToken, sha256Hex } from "../lib/crypto";
import { badRequest, readJson } from "../lib/http";
import {
  EMAIL_RE,
  getUserByEmail,
  getUserById,
  MIN_PASSWORD_LENGTH,
  normalizeEmail,
  serializeUser,
  type UserRow,
} from "../lib/users";
import { issueToken, requireAuth, requireRole } from "../middleware/auth";
import { invitationEmail, sendEmail } from "../services/email";

const INVITE_TTL_HOURS = 72;

interface InvitationRow {
  id: string;
  email: string;
  role: "admin";
  token_hash: string;
  invited_by: string | null;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

const serializeInvitation = (inv: InvitationRow) => ({
  id: inv.id,
  email: inv.email,
  role: inv.role,
  expiresAt: inv.expires_at,
  usedAt: inv.used_at,
  createdAt: inv.created_at,
});

async function findValidInvitation(db: D1Database, token: string): Promise<InvitationRow | null> {
  if (!token || token.length > 200) return null;
  const inv = await db
    .prepare("SELECT * FROM invitations WHERE token_hash = ?")
    .bind(await sha256Hex(token))
    .first<InvitationRow>();
  if (!inv || inv.used_at || Date.parse(inv.expires_at) <= Date.now()) return null;
  return inv;
}

/** sysadmin only: list users and invite new admins. */
export const userRoutes = new Hono<AppEnv>()
  .use("*", requireAuth, requireRole("sysadmin"))

  .get("/", async (c) => {
    const [users, invitations] = await Promise.all([
      c.env.DB.prepare("SELECT * FROM users ORDER BY role DESC, created_at").all<UserRow>(),
      c.env.DB.prepare(
        "SELECT * FROM invitations WHERE used_at IS NULL AND expires_at > ? ORDER BY created_at DESC",
      )
        .bind(new Date().toISOString())
        .all<InvitationRow>(),
    ]);
    return c.json({
      users: users.results.map(serializeUser),
      pendingInvitations: invitations.results.map(serializeInvitation),
    });
  })

  .post("/invite", async (c) => {
    const body = await readJson(c);
    const email = typeof body.email === "string" ? normalizeEmail(body.email) : "";
    if (!EMAIL_RE.test(email) || email.length > 254) badRequest("invalid_email");
    if (await getUserByEmail(c.env.DB, email)) throw new HTTPException(409, { message: "user_exists" });

    const token = randomToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + INVITE_TTL_HOURS * 3600_000).toISOString();
    const invitation: InvitationRow = {
      id: crypto.randomUUID(),
      email,
      role: "admin",
      token_hash: await sha256Hex(token),
      invited_by: c.get("user").id,
      expires_at: expiresAt,
      used_at: null,
      created_at: now.toISOString(),
    };

    // A new invitation replaces any pending one for the same email.
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM invitations WHERE email = ? AND used_at IS NULL").bind(email),
      c.env.DB.prepare(
        "INSERT INTO invitations (id, email, role, token_hash, invited_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).bind(invitation.id, email, invitation.role, invitation.token_hash, invitation.invited_by, expiresAt, invitation.created_at),
    ]);

    const inviter = c.get("user");
    const sent = await sendEmail(
      c.env,
      invitationEmail(c.env, { to: email, token, invitedBy: inviter.name ?? inviter.email, expiresAt }),
    );

    return c.json(
      { invitation: serializeInvitation(invitation), emailSent: sent.ok, emailMode: sent.ok ? sent.mode : null, emailError: sent.ok ? null : sent.error },
      201,
    );
  })

  .delete("/invitations/:id", async (c) => {
    await c.env.DB.prepare("DELETE FROM invitations WHERE id = ? AND used_at IS NULL").bind(c.req.param("id")).run();
    return c.json({ ok: true });
  });

/** Public invitation endpoints (the token is the credential). */
export const invitationAuthRoutes = new Hono<AppEnv>()
  /** GET /api/auth/invite?token= → which email the invitation is for. */
  .get("/invite", async (c) => {
    const inv = await findValidInvitation(c.env.DB, c.req.query("token") ?? "");
    if (!inv) return c.json({ error: "invalid_or_expired_invitation" }, 404);
    return c.json({ email: inv.email, role: inv.role, expiresAt: inv.expires_at });
  })

  /** POST /api/auth/accept-invite { token, name, password } → session token. */
  .post("/accept-invite", async (c) => {
    const body = await readJson(c);
    const token = typeof body.token === "string" ? body.token : "";
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
    const password = typeof body.password === "string" ? body.password : "";

    if (password.length < MIN_PASSWORD_LENGTH || password.length > 200) badRequest("weak_password");
    if (!name) badRequest("invalid_name");

    const inv = await findValidInvitation(c.env.DB, token);
    if (!inv) return c.json({ error: "invalid_or_expired_invitation" }, 404);
    if (await getUserByEmail(c.env.DB, inv.email)) throw new HTTPException(409, { message: "user_exists" });

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const results = await c.env.DB.batch([
      // used_at guard makes the token single-use even under concurrent requests
      c.env.DB.prepare("UPDATE invitations SET used_at = ? WHERE id = ? AND used_at IS NULL").bind(now, inv.id),
      c.env.DB.prepare(
        "INSERT INTO users (id, email, name, password_hash, role, status, last_login_at, created_at) SELECT ?, ?, ?, ?, ?, 'active', ?, ? WHERE changes() = 1",
      ).bind(id, inv.email, name, await hashPassword(password), inv.role, now, now),
    ]);
    if ((results[1]?.meta.changes ?? 0) !== 1) return c.json({ error: "invalid_or_expired_invitation" }, 404);

    const user = (await getUserById(c.env.DB, id))!;
    return c.json({ ...(await issueToken(c, user)), user: serializeUser(user) }, 201);
  });
