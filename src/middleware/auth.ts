import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { sign, verify } from "hono/jwt";
import type { AppEnv, Role } from "../env";
import { safeEqual } from "../lib/crypto";
import { getUserById, toAuthUser, type UserRow } from "../lib/users";

export const ADMIN_TOKEN_TTL_SECONDS = 60 * 60 * 8;
export const ADMIN_AUDIENCE = "veinticuatro-admin";

export async function issueToken(c: Context<AppEnv>, user: UserRow) {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + ADMIN_TOKEN_TTL_SECONDS;
  const token = await sign(
    { sub: user.id, role: user.role, email: user.email, aud: ADMIN_AUDIENCE, iat: now, exp },
    c.env.JWT_SECRET,
    "HS256",
  );
  return { token, expiresAt: new Date(exp * 1000).toISOString() };
}

/**
 * Requires `Authorization: Bearer <jwt>` and an active user in D1. The user
 * is re-read on every request so disabling an account takes effect at once.
 */
export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  const header = c.req.header("Authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) throw new HTTPException(401, { message: "unauthorized" });

  let userId: string;
  try {
    const payload = await verify(token, c.env.JWT_SECRET, { alg: "HS256", aud: ADMIN_AUDIENCE });
    if (typeof payload.sub !== "string") throw new Error("bad subject");
    userId = payload.sub;
  } catch {
    throw new HTTPException(401, { message: "unauthorized" });
  }

  const user = await getUserById(c.env.DB, userId);
  if (!user || user.status !== "active") throw new HTTPException(401, { message: "unauthorized" });
  c.set("user", toAuthUser(user));
  await next();
});

/** Restricts a route to the given roles (use after requireAuth). */
export const requireRole = (...roles: Role[]) =>
  createMiddleware<AppEnv>(async (c, next) => {
    if (!roles.includes(c.get("user").role)) throw new HTTPException(403, { message: "forbidden" });
    await next();
  });

/** admin and sysadmin: events, uploads and metrics. Only sysadmin manages users. */
const allowStaff = requireRole("sysadmin", "admin");
export const requireStaff = createMiddleware<AppEnv>(async (c, next) => {
  await requireAuth(c, async () => {
    await allowStaff(c, next);
  });
});

/** Server-to-server calls from the Vercel backend (never from browsers). */
export const requireInternal = createMiddleware<AppEnv>(async (c, next) => {
  const provided = c.req.header("X-Internal-Secret") ?? "";
  if (!provided || !c.env.INTERNAL_API_SECRET || !(await safeEqual(provided, c.env.INTERNAL_API_SECRET))) {
    throw new HTTPException(401, { message: "unauthorized" });
  }
  await next();
});
