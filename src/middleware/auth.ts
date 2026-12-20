import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { verify } from "hono/jwt";
import type { AppEnv } from "../env";
import { safeEqual } from "../lib/crypto";

export const ADMIN_TOKEN_TTL_SECONDS = 60 * 60 * 8;
export const ADMIN_AUDIENCE = "veinticuatro-admin";

/** Requires `Authorization: Bearer <jwt>` issued by POST /api/admin/login. */
export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  const header = c.req.header("Authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) throw new HTTPException(401, { message: "unauthorized" });

  try {
    const payload = await verify(token, c.env.JWT_SECRET, { alg: "HS256", aud: ADMIN_AUDIENCE });
    if (payload.sub !== "admin") throw new Error("bad subject");
  } catch {
    throw new HTTPException(401, { message: "unauthorized" });
  }
  await next();
});

/** Server-to-server calls from the Vercel backend (never from browsers). */
export const requireInternal = createMiddleware<AppEnv>(async (c, next) => {
  const provided = c.req.header("X-Internal-Secret") ?? "";
  if (!provided || !c.env.INTERNAL_API_SECRET || !(await safeEqual(provided, c.env.INTERNAL_API_SECRET))) {
    throw new HTTPException(401, { message: "unauthorized" });
  }
  await next();
});
