import { Hono } from "hono";
import { sign } from "hono/jwt";
import type { AppEnv } from "../env";
import { safeEqual } from "../lib/crypto";
import { ADMIN_AUDIENCE, ADMIN_TOKEN_TTL_SECONDS, requireAdmin } from "../middleware/auth";
import { readJson } from "../lib/http";

const LOGIN_DELAY_MS = 600;

export const adminAuthRoutes = new Hono<AppEnv>()
  .post("/login", async (c) => {
    const body = await readJson(c);
    const password = typeof body.password === "string" ? body.password : "";

    // Flat delay to slow down brute force regardless of outcome.
    await new Promise((resolve) => setTimeout(resolve, LOGIN_DELAY_MS));

    if (!c.env.ADMIN_PASSWORD || !password || !(await safeEqual(password, c.env.ADMIN_PASSWORD))) {
      return c.json({ error: "invalid_credentials" }, 401);
    }

    const now = Math.floor(Date.now() / 1000);
    const exp = now + ADMIN_TOKEN_TTL_SECONDS;
    const token = await sign(
      { sub: "admin", aud: ADMIN_AUDIENCE, iat: now, exp },
      c.env.JWT_SECRET,
      "HS256",
    );
    return c.json({ token, expiresAt: new Date(exp * 1000).toISOString() });
  })
  .get("/me", requireAdmin, (c) => c.json({ ok: true }));
