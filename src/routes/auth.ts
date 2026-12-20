import { Hono } from "hono";
import type { AppEnv } from "../env";
import { hashPassword, safeEqual, verifyPassword } from "../lib/crypto";
import { readJson } from "../lib/http";
import {
  EMAIL_RE,
  getUserByEmail,
  getUserById,
  normalizeEmail,
  serializeUser,
  sysadminExists,
  type UserRow,
} from "../lib/users";
import { issueToken, requireAuth } from "../middleware/auth";

const LOGIN_DELAY_MS = 600;
const delay = () => new Promise((resolve) => setTimeout(resolve, LOGIN_DELAY_MS));

/**
 * First-run bootstrap: while no sysadmin exists, SYSADMIN_EMAIL + the
 * ADMIN_PASSWORD secret create the sysadmin account (PBKDF2 hash). Nothing is
 * seeded from the repo, and after this ADMIN_PASSWORD is no longer used.
 */
async function bootstrapSysadmin(env: AppEnv["Bindings"], email: string, password: string): Promise<UserRow | null> {
  if (!env.SYSADMIN_EMAIL || !env.ADMIN_PASSWORD) return null;
  if (normalizeEmail(email) !== normalizeEmail(env.SYSADMIN_EMAIL)) return null;
  if (!(await safeEqual(password, env.ADMIN_PASSWORD))) return null;
  if (await sysadminExists(env.DB)) return null;

  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO users (id, email, name, password_hash, role, status) VALUES (?, ?, ?, ?, 'sysadmin', 'active')",
  )
    .bind(id, normalizeEmail(env.SYSADMIN_EMAIL), "Sysadmin", await hashPassword(password))
    .run();
  return getUserById(env.DB, id);
}

async function authenticate(env: AppEnv["Bindings"], email: string, password: string): Promise<UserRow | null> {
  const user = await getUserByEmail(env.DB, email);
  if (user) {
    const ok = user.status === "active" && user.password_hash !== null && (await verifyPassword(password, user.password_hash));
    return ok ? user : null;
  }
  return bootstrapSysadmin(env, email, password);
}

export const authRoutes = new Hono<AppEnv>()
  /** POST /api/auth/login { email, password } → { token, expiresAt, user } */
  .post("/login", async (c) => {
    const body = await readJson(c);
    const email = typeof body.email === "string" ? body.email : "";
    const password = typeof body.password === "string" ? body.password : "";
    await delay();

    const user = EMAIL_RE.test(email) && password ? await authenticate(c.env, email, password) : null;
    if (!user) return c.json({ error: "invalid_credentials" }, 401);

    await c.env.DB.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").bind(new Date().toISOString(), user.id).run();
    return c.json({ ...(await issueToken(c, user)), user: serializeUser(user) });
  })

  .get("/me", requireAuth, async (c) => {
    const user = await getUserById(c.env.DB, c.get("user").id);
    return c.json({ user: serializeUser(user!) });
  });

/**
 * Transitional: the previous password-only dashboard login. Signs in as the
 * sysadmin (bootstrapping it if needed) so the deployed dashboard keeps
 * working until the email login ships. Remove once Vercel is updated.
 */
export const legacyAdminAuthRoutes = new Hono<AppEnv>().post("/login", async (c) => {
  const body = await readJson(c);
  const password = typeof body.password === "string" ? body.password : "";
  await delay();
  if (!c.env.SYSADMIN_EMAIL || !password) return c.json({ error: "invalid_credentials" }, 401);

  const user = await authenticate(c.env, c.env.SYSADMIN_EMAIL, password);
  if (!user) return c.json({ error: "invalid_credentials" }, 401);
  return c.json(await issueToken(c, user));
});
