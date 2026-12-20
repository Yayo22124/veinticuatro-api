import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";

/** Parses a JSON object body; returns {} for empty/invalid bodies. */
export async function readJson(c: Context): Promise<Record<string, unknown>> {
  try {
    const text = await c.req.text();
    const parsed: unknown = text ? JSON.parse(text) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function badRequest(message: string): never {
  throw new HTTPException(400, { message });
}

export function notFound(message = "not_found"): never {
  throw new HTTPException(404, { message });
}
