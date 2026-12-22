/** Spanish (es-MX) formatting helpers for the contract. */

const MONTHS = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

/** 450000 → "4,500.00" (the template adds "$" and "MXN"). */
export function money(cents: number): string {
  return (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** 15000 → "150" when there are no cents, else "150.50". */
export function shortMoney(cents: number): string {
  return cents % 100 === 0 ? (cents / 100).toLocaleString("en-US") : money(cents);
}

/** "2027-02-14" → "14 de febrero de 2027". */
export function longDate(isoDate: string): string {
  const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return isoDate;
  return `${d} de ${MONTHS[m - 1]} de ${y}`;
}

/** ISO timestamp → "21 de diciembre de 2026, 14:05 h (hora del centro de México)". */
export function longDateTime(iso: string): string {
  const date = new Date(iso);
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(date);
  const time = new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Mexico_City",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  return `${longDate(day)}, ${time} h (hora del centro de México)`;
}

const UNITS = [
  "", "un", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez",
  "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve", "veinte",
  "veintiún", "veintidós", "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve",
];
const TENS = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
const HUNDREDS = [
  "", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos",
  "seiscientos", "setecientos", "ochocientos", "novecientos",
];

function below1000(n: number): string {
  if (n === 0) return "";
  if (n === 100) return "cien";
  const h = Math.floor(n / 100);
  const rest = n % 100;
  let restText = "";
  if (rest < 30) restText = UNITS[rest]!;
  else {
    const t = Math.floor(rest / 10);
    const u = rest % 10;
    restText = u ? `${TENS[t]} y ${UNITS[u]}` : TENS[t]!;
  }
  return [HUNDREDS[h], restText].filter(Boolean).join(" ");
}

/** Integer → Spanish words using the apocopated "un" ("veintiún mil", "un millón"). */
export function numberToWords(n: number): string {
  if (!Number.isSafeInteger(n) || n < 0) return String(n);
  if (n === 0) return "cero";
  const millions = Math.floor(n / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1000);
  const rest = n % 1000;
  const parts: string[] = [];
  if (millions) parts.push(millions === 1 ? "un millón" : `${numberToWords(millions)} millones`);
  if (thousands) parts.push(thousands === 1 ? "mil" : `${below1000(thousands)} mil`);
  if (rest) parts.push(below1000(rest));
  return parts.join(" ");
}

/** 450000 → "cuatro mil quinientos pesos 00/100 M.N." */
export function moneyInWords(cents: number): string {
  const pesos = Math.floor(cents / 100);
  const centavos = String(cents % 100).padStart(2, "0");
  const words = numberToWords(pesos);
  // "un millón de pesos" / "un peso"
  const unit = pesos === 1 ? "peso" : /(millón|millones)$/.test(words) ? "de pesos" : "pesos";
  return `${words} ${unit} ${centavos}/100 M.N.`;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
