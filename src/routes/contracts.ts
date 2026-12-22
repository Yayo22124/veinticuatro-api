import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { computeAmounts, defaultTerms, PACKAGE_NAMES, PRINT_FINISH_LABELS, PRINT_SIZE_LABELS, parseClient, parseTerms } from "../contract/terms";
import type { AppEnv, Bindings } from "../env";
import {
  type ContractRow,
  ensurePdf,
  findContractByToken,
  generatePdf,
  getContract,
  getContractOverview,
  getCurrentContract,
  newTokenFields,
  parseSignature,
  pdfFileName,
  renderContract,
  serializeContract,
  signatureKey,
  termsOf,
} from "../lib/contracts";
import { getEventById } from "../lib/events";
import { badRequest, notFound, readJson } from "../lib/http";
import { presignDownload } from "../lib/r2";
import { requireInternal, requireStaff } from "../middleware/auth";

const now = () => new Date().toISOString();

async function respondWithOverview(env: Bindings, eventId: string, status = 200 as 200 | 201) {
  return Response.json({ contract: await getContractOverview(env, eventId) }, { status });
}

async function pdfUrl(env: Bindings, row: ContractRow, slug: string) {
  const ready = await ensurePdf(env, row);
  return presignDownload(env, ready.pdf_key!, pdfFileName(ready, slug), 300);
}

/** Mounted at /api/admin (staff only). */
export const contractRoutes = new Hono<AppEnv>()
  .use("/events/:id/contract/*", requireStaff)
  .use("/events/:id/contract", requireStaff)

  .get("/events/:id/contract", async (c) => {
    const event = (await getEventById(c.env.DB, c.req.param("id"))) ?? notFound();
    return c.json({ contract: await getContractOverview(c.env, event.id), defaults: defaultTerms() });
  })

  /**
   * Creates or edits the studio terms.
   *  - draft: edited in place.
   *  - awaiting_client: back to draft and the studio signature is dropped (it
   *    signed other terms); the client link is kept and works again once re-signed.
   *  - signed: a new version is created; the signed one stays in the history.
   */
  .patch("/events/:id/contract", async (c) => {
    const event = (await getEventById(c.env.DB, c.req.param("id"))) ?? notFound();
    const body = await readJson(c);
    const terms = parseTerms(body.terms);
    const termsJson = JSON.stringify(terms);
    const current = await getCurrentContract(c.env.DB, event.id);
    const t = now();

    if (!current || current.status === "signed") {
      const statements = [];
      if (current) {
        statements.push(c.env.DB.prepare("UPDATE event_contracts SET superseded_at = ?, updated_at = ? WHERE id = ?").bind(t, t, current.id));
      }
      statements.push(
        c.env.DB.prepare(
          "INSERT INTO event_contracts (id, event_id, version, status, terms_json, created_at, updated_at) VALUES (?, ?, ?, 'draft', ?, ?, ?)",
        ).bind(crypto.randomUUID(), event.id, (current?.version ?? 0) + 1, termsJson, t, t),
      );
      await c.env.DB.batch(statements);
      return respondWithOverview(c.env, event.id, 201);
    }

    if (current.provider_signature_key) await c.env.BUCKET.delete(current.provider_signature_key);
    if (current.pdf_key) await c.env.BUCKET.delete(current.pdf_key);
    await c.env.DB.prepare(
      `UPDATE event_contracts SET terms_json = ?, status = 'draft', provider_signature_key = NULL, provider_signed_at = NULL,
         provider_signed_by = NULL, pdf_key = NULL, pdf_sha256 = NULL, updated_at = ? WHERE id = ?`,
    )
      .bind(termsJson, t, current.id)
      .run();
    return respondWithOverview(c.env, event.id);
  })

  /** Discards an unsigned contract (signed ones are kept as records). */
  .delete("/events/:id/contract", async (c) => {
    const event = (await getEventById(c.env.DB, c.req.param("id"))) ?? notFound();
    const current = (await getCurrentContract(c.env.DB, event.id)) ?? notFound();
    if (current.status === "signed") throw new HTTPException(409, { message: "contract_already_signed" });
    // Discarding an edit of a signed contract brings the previous signed version back as current.
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM event_contracts WHERE id = ?").bind(current.id),
      c.env.DB.prepare(
        `UPDATE event_contracts SET superseded_at = NULL, updated_at = ?
         WHERE id = (SELECT id FROM event_contracts WHERE event_id = ? AND id != ? ORDER BY version DESC LIMIT 1)`,
      ).bind(now(), event.id, current.id),
    ]);
    for (const key of [current.provider_signature_key, current.pdf_key]) if (key) await c.env.BUCKET.delete(key);
    return respondWithOverview(c.env, event.id);
  })

  /** HTML preview of the current contract, optionally with unsaved terms. */
  .post("/events/:id/contract/preview", async (c) => {
    const event = (await getEventById(c.env.DB, c.req.param("id"))) ?? notFound();
    const body = await readJson(c);
    const current = await getCurrentContract(c.env.DB, event.id);
    const terms = body.terms !== undefined ? parseTerms(body.terms) : current ? termsOf(current) : defaultTerms();
    // Editing a signed contract previews the next version, still without client data.
    const editable = current && current.status !== "signed" ? current : null;
    const placeholder: ContractRow = editable ?? {
      id: "—", event_id: event.id, version: (current?.version ?? 0) + 1, status: "draft", terms_json: JSON.stringify(terms), client_json: null,
      token_nonce: null, token_hash: null, provider_signature_key: null, provider_signed_at: null, provider_signed_by: null,
      client_signature_key: null, client_signed_at: null, client_ip: null, client_user_agent: null, pdf_key: null,
      pdf_sha256: null, superseded_at: null, created_at: now(), updated_at: now(),
    };
    return c.json({ html: await renderContract(c.env, placeholder, { terms }) });
  })

  /** Studio signature: the contract goes to 'awaiting_client' and gets its client link. */
  .post("/events/:id/contract/sign", async (c) => {
    const event = (await getEventById(c.env.DB, c.req.param("id"))) ?? notFound();
    const current = (await getCurrentContract(c.env.DB, event.id)) ?? notFound("contract_not_found");
    if (current.status === "signed") throw new HTTPException(409, { message: "contract_already_signed" });
    const signature = parseSignature((await readJson(c)).signature);

    const key = signatureKey(current, "provider");
    await c.env.BUCKET.put(key, signature, { httpMetadata: { contentType: "image/png" } });
    const token = current.token_nonce ? null : await newTokenFields(c.env, current.id);
    const t = now();
    await c.env.DB.prepare(
      `UPDATE event_contracts SET status = 'awaiting_client', provider_signature_key = ?, provider_signed_at = ?,
         provider_signed_by = ?, token_nonce = COALESCE(?, token_nonce), token_hash = COALESCE(?, token_hash),
         updated_at = ? WHERE id = ? AND status <> 'signed'`,
    )
      .bind(key, t, c.get("user").id, token?.nonce ?? null, token?.hash ?? null, t, current.id)
      .run();

    // Base PDF (studio signature only). Best effort: it is regenerated on demand.
    const signed = (await getContract(c.env.DB, event.id, current.id))!;
    await generatePdf(c.env, signed).catch((err) => console.error("[contracts] base pdf failed", String(err)));
    return respondWithOverview(c.env, event.id);
  })

  /** New client link; the previous one stops working. */
  .post("/events/:id/contract/link", async (c) => {
    const event = (await getEventById(c.env.DB, c.req.param("id"))) ?? notFound();
    const current = (await getCurrentContract(c.env.DB, event.id)) ?? notFound("contract_not_found");
    if (current.status === "draft" && !current.token_nonce) badRequest("contract_not_signed_by_studio");
    const token = await newTokenFields(c.env, current.id);
    await c.env.DB.prepare("UPDATE event_contracts SET token_nonce = ?, token_hash = ?, updated_at = ? WHERE id = ?")
      .bind(token.nonce, token.hash, now(), current.id)
      .run();
    return respondWithOverview(c.env, event.id);
  })

  /** Download link of the PDF (current contract, or ?contractId= from the history). */
  .get("/events/:id/contract/pdf", async (c) => {
    const event = (await getEventById(c.env.DB, c.req.param("id"))) ?? notFound();
    const id = c.req.query("contractId");
    const row = (id ? await getContract(c.env.DB, event.id, id) : await getCurrentContract(c.env.DB, event.id)) ?? notFound("contract_not_found");
    return c.json({ url: await pdfUrl(c.env, row, event.slug) });
  })

  /** Forces a new PDF (e.g. after a failed generation). */
  .post("/events/:id/contract/pdf", async (c) => {
    const event = (await getEventById(c.env.DB, c.req.param("id"))) ?? notFound();
    const current = (await getCurrentContract(c.env.DB, event.id)) ?? notFound("contract_not_found");
    await generatePdf(c.env, current);
    return respondWithOverview(c.env, event.id);
  });

// ------------------------------------------------------------ client link

/** What the client page needs; never exposes ids, keys or other events. */
async function publicPayload(env: Bindings, row: ContractRow) {
  const event = (await getEventById(env.DB, row.event_id))!;
  const terms = termsOf(row);
  const serialized = serializeContract(row, null);
  return {
    status: row.status === "draft" ? ("updating" as const) : row.status,
    version: row.version,
    eventTitle: event.title,
    clientSignedAt: row.client_signed_at,
    terms: {
      packages: terms.packages.filter((p) => p.enabled).map((p) => ({ id: p.id, name: PACKAGE_NAMES[p.id], priceCents: p.priceCents })),
      depositPercent: terms.depositPercent,
      photobook: terms.photobook,
      prints: terms.prints,
      printSizeLabels: PRINT_SIZE_LABELS,
      printFinishLabels: PRINT_FINISH_LABELS,
      productDelivery: terms.productDelivery,
      travelFeeCents: terms.travelFeeCents,
      travelNote: terms.travelNote,
    },
    // Pre-filled from the event so the client only confirms what we already know.
    prefill: {
      fullName: event.client_name,
      email: event.client_email,
      phone: event.client_phone,
      eventType: event.event_type,
      eventDate: event.event_date,
      venue: event.event_venue,
    },
    client: row.status === "signed" ? serialized.client : null,
    amounts: row.status === "signed" ? serialized.amounts : computeAmounts(terms, null),
  };
}

async function contractFromToken(env: Bindings, token: string) {
  const row = await findContractByToken(env, token);
  if (!row) notFound("contract_not_found");
  return row;
}

/** Mounted at /api/internal/contracts (Vercel server only, X-Internal-Secret). */
export const publicContractRoutes = new Hono<AppEnv>()
  .use("*", requireInternal)

  .get("/:token", async (c) => {
    const row = await contractFromToken(c.env, c.req.param("token"));
    return c.json({ contract: await publicPayload(c.env, row), html: row.status === "draft" ? null : await renderContract(c.env, row) });
  })

  /** Contract with the client's data filled in (review step, before signing). */
  .post("/:token/preview", async (c) => {
    const row = await contractFromToken(c.env, c.req.param("token"));
    if (row.status !== "awaiting_client") throw new HTTPException(409, { message: `contract_${row.status}` });
    const client = parseClient((await readJson(c)).client, termsOf(row));
    return c.json({ html: await renderContract(c.env, row, { client, withClientSignature: false }), amounts: computeAmounts(termsOf(row), client) });
  })

  .post("/:token/sign", async (c) => {
    const row = await contractFromToken(c.env, c.req.param("token"));
    if (row.status !== "awaiting_client") throw new HTTPException(409, { message: `contract_${row.status}` });
    const body = await readJson(c);
    const client = parseClient(body.client, termsOf(row));
    const signature = parseSignature(body.signature);
    const ip = typeof body.ip === "string" ? body.ip.slice(0, 64) : null;
    const userAgent = typeof body.userAgent === "string" ? body.userAgent.slice(0, 300) : null;

    const key = signatureKey(row, "client");
    await c.env.BUCKET.put(key, signature, { httpMetadata: { contentType: "image/png" } });
    const t = now();
    const result = await c.env.DB.prepare(
      `UPDATE event_contracts SET status = 'signed', client_json = ?, client_signature_key = ?, client_signed_at = ?,
         client_ip = ?, client_user_agent = ?, updated_at = ? WHERE id = ? AND status = 'awaiting_client'`,
    )
      .bind(JSON.stringify(client), key, t, ip, userAgent, t, row.id)
      .run();
    if (!result.meta.changes) throw new HTTPException(409, { message: "contract_already_signed" });

    // The signed contract is the source of truth for the client's data.
    await c.env.DB.prepare(
      `UPDATE events SET client_name = ?, client_email = ?, client_phone = ?, event_type = ?, event_venue = ?,
         event_date = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(client.fullName, client.email, client.phone, client.eventType, client.venue, client.eventDate, t, row.event_id)
      .run();

    const signed = (await getContract(c.env.DB, row.event_id, row.id))!;
    let hasPdf = false;
    try {
      await generatePdf(c.env, signed);
      hasPdf = true;
    } catch (err) {
      console.error("[contracts] final pdf failed (retried on download)", String(err));
    }
    console.log("[contracts] signed by client", { id: row.id, event: row.event_id, version: row.version });
    return c.json({ ok: true, hasPdf });
  })

  .get("/:token/pdf", async (c) => {
    const row = await contractFromToken(c.env, c.req.param("token"));
    if (row.status === "draft") throw new HTTPException(409, { message: "contract_updating" });
    const event = (await getEventById(c.env.DB, row.event_id))!;
    return c.json({ url: await pdfUrl(c.env, row, event.slug) });
  });
