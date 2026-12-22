import puppeteer from "@cloudflare/puppeteer";
import { HTTPException } from "hono/http-exception";
import type { Bindings } from "../env";
import { PDF_FOOTER, PDF_HEADER } from "./template";

/** Renders the contract HTML to a Letter PDF with Cloudflare Browser Run. */
export async function renderPdf(env: Bindings, html: string): Promise<Uint8Array> {
  if (!env.BROWSER) throw new HTTPException(503, { message: "pdf_unavailable" });
  const browser = await puppeteer.launch(env.BROWSER);
  try {
    const page = await browser.newPage();
    // Fonts come from Google Fonts; wait for them so the PDF never falls back.
    await page.setContent(html, { waitUntil: "load", timeout: 20_000 });
    await page.evaluate("document.fonts.ready.then(() => true)");
    const pdf = await page.pdf({
      format: "Letter",
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: PDF_HEADER,
      footerTemplate: PDF_FOOTER,
      margin: { top: "2.3cm", right: "2.3cm", bottom: "2.4cm", left: "2.3cm" },
    });
    return new Uint8Array(pdf);
  } finally {
    await browser.close();
  }
}

export async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}
