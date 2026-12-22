import { badRequest } from "../lib/http";
import { DATE_RE } from "../lib/events";
import { EMAIL_RE } from "../lib/users";

/**
 * Contract model. `ContractTerms` is filled by the studio (prices, plans,
 * deliverables, cloud storage); `ContractClient` by the client through the
 * /contract/<token> link (personal data, chosen plan, optional products).
 * Amounts are integer cents; formatting to "4,500.00" happens in the template.
 */

export const PACKAGE_IDS = ["full", "from_ceremony"] as const;
export type PackageId = (typeof PACKAGE_IDS)[number];
export const PRINT_SIZES = ["small", "medium", "large"] as const;
export type PrintSize = (typeof PRINT_SIZES)[number];
export const PRINT_FINISHES = ["canvas", "ingles", "mariaLuisa"] as const;
export type PrintFinish = (typeof PRINT_FINISHES)[number];

export const PACKAGE_NAMES: Record<PackageId, string> = {
  full: "Cobertura completa (desde maquillaje)",
  from_ceremony: "Desde la misa (sin maquillaje)",
};

/** Fixed clause 2.1 text per plan (trusted HTML, never user input). */
export const PACKAGE_COVERAGE_HTML: Record<PackageId, string> = {
  full: "La cobertura es <strong>completa</strong>: inicia poco antes de que finalice el maquillaje y arreglo del Cliente o de los festejados.",
  from_ceremony:
    "La cobertura inicia <strong>desde la ceremonia (misa)</strong> y no incluye el maquillaje ni el arreglo previo del Cliente o de los festejados.",
};

export const PRINT_SIZE_LABELS: Record<PrintSize, string> = {
  small: "Chico 30 × 45 cm",
  medium: "Mediano 41 × 61 cm",
  large: "Grande 51 × 76 cm",
};
export const PRINT_FINISH_LABELS: Record<PrintFinish, string> = {
  canvas: "Canvas",
  ingles: "Marco inglés",
  mariaLuisa: "Marco María Luisa",
};

export interface ContractPackage {
  id: PackageId;
  priceCents: number;
  enabled: boolean;
}

export interface ContractTerms {
  /** YYYY-MM-DD, printed in "lo firman en …, el …". */
  contractDate: string;
  place: string;
  packages: ContractPackage[];
  depositPercent: number;
  depositDaysBefore: number;
  itineraryDaysBefore: number;
  deliveryTime: string;
  photosMin: number;
  photosMax: number;
  videoMinutesMin: number;
  sessionPhotosMin: number;
  sessionPhotosMax: number;
  changesMax: number;
  changesPeriod: string;
  photobook: { offered: boolean; priceCents: number; description: string };
  prints: { offered: boolean; prices: Record<PrintSize, Record<PrintFinish, number>> };
  /** Estimated product delivery, counted from the digital delivery. */
  productDelivery: string;
  /** Out-of-zone travel expenses agreed beforehand (charged separately), optional. */
  travelFeeCents: number | null;
  travelNote: string | null;
  cloud: {
    monthsIncluded: number;
    gbReference: string;
    ext1Period: string;
    ext1PriceCents: number;
    ext2Period: string;
    ext2PriceCents: number;
    graceDays: number;
  };
  provider: { name: string; representative: string; phone: string; videoLead: string; photoLead: string };
}

export interface ContractPrintLine {
  size: PrintSize;
  finish: PrintFinish;
  quantity: number;
}

export interface ContractClient {
  fullName: string;
  phone: string;
  email: string;
  eventType: string;
  /** YYYY-MM-DD */
  eventDate: string;
  venue: string;
  packageId: PackageId;
  extendedVersion: boolean;
  photobookQuantity: number;
  prints: ContractPrintLine[];
  otherProduct: string | null;
}

export function todayInMexico(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
}

export function defaultTerms(): ContractTerms {
  return {
    contractDate: todayInMexico(),
    place: "Huauchinango",
    packages: [
      { id: "full", priceCents: 450_000, enabled: true },
      { id: "from_ceremony", priceCents: 400_000, enabled: true },
    ],
    depositPercent: 50,
    depositDaysBefore: 7,
    itineraryDaysBefore: 7,
    deliveryTime: "2 (dos) a 3 (tres) semanas",
    photosMin: 300,
    photosMax: 500,
    videoMinutesMin: 5,
    sessionPhotosMin: 15,
    sessionPhotosMax: 30,
    changesMax: 3,
    changesPeriod: "2 (dos) semanas",
    photobook: { offered: true, priceCents: 220_000, description: "25 × 51 cm, 20 páginas, hasta 60 fotografías" },
    prints: {
      offered: true,
      prices: {
        small: { canvas: 120_000, ingles: 85_000, mariaLuisa: 90_000 },
        medium: { canvas: 150_000, ingles: 110_000, mariaLuisa: 120_000 },
        large: { canvas: 200_000, ingles: 140_000, mariaLuisa: 150_000 },
      },
    },
    productDelivery: "2 (dos) semanas a 1 (un) mes",
    travelFeeCents: null,
    travelNote: null,
    cloud: {
      monthsIncluded: 3,
      gbReference: "20 y 25",
      ext1Period: "6 meses",
      ext1PriceCents: 15_000,
      ext2Period: "1 año",
      ext2PriceCents: 25_000,
      graceDays: 15,
    },
    provider: {
      name: "Veinticuatro Studio",
      representative: "Eli Haziel Ortiz Ramirez",
      phone: "764 115 1920",
      videoLead: "Eli Haziel Ortiz Ramirez",
      photoLead: "Alejandro Gonzalez Romero",
    },
  };
}

// ------------------------------------------------------------------ parsing

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});

function text(v: unknown, field: string, max: number, fallback?: string): string {
  if (v === undefined && fallback !== undefined) return fallback;
  if (typeof v !== "string" || !v.trim() || v.length > max) badRequest(`invalid_${field}`);
  return v.trim().replace(/\s+/g, " ");
}

function optText(v: unknown, field: string, max: number): string | null {
  if (v === undefined || v === null || (typeof v === "string" && !v.trim())) return null;
  return text(v, field, max);
}

function int(v: unknown, field: string, min: number, max: number, fallback?: number): number {
  if (v === undefined && fallback !== undefined) return fallback;
  if (!Number.isSafeInteger(v) || (v as number) < min || (v as number) > max) badRequest(`invalid_${field}`);
  return v as number;
}

const cents = (v: unknown, field: string, fallback?: number) => int(v, field, 0, 100_000_000, fallback);

function date(v: unknown, field: string, fallback?: string): string {
  if (v === undefined && fallback !== undefined) return fallback;
  if (typeof v !== "string" || !DATE_RE.test(v) || Number.isNaN(Date.parse(v))) badRequest(`invalid_${field}`);
  return v;
}

/** Validates studio terms, filling missing fields with the defaults. */
export function parseTerms(raw: unknown): ContractTerms {
  const d = defaultTerms();
  const b = obj(raw);

  const packagesIn = Array.isArray(b.packages) ? b.packages.map(obj) : [];
  const packages = PACKAGE_IDS.map((id) => {
    const p = packagesIn.find((x) => x.id === id);
    const def = d.packages.find((x) => x.id === id)!;
    return {
      id,
      priceCents: p ? cents(p.priceCents, "package_price", def.priceCents) : def.priceCents,
      enabled: p ? p.enabled !== false : def.enabled,
    };
  });
  if (!packages.some((p) => p.enabled)) badRequest("no_package_enabled");

  const photobook = obj(b.photobook);
  const prints = obj(b.prints);
  const priceTable = obj(prints.prices);
  const cloud = obj(b.cloud);
  const provider = obj(b.provider);

  const photosMin = int(b.photosMin, "photos_min", 0, 5000, d.photosMin);
  const sessionPhotosMin = int(b.sessionPhotosMin, "session_photos_min", 0, 1000, d.sessionPhotosMin);

  return {
    contractDate: date(b.contractDate, "contract_date", d.contractDate),
    place: text(b.place, "place", 80, d.place),
    packages,
    depositPercent: int(b.depositPercent, "deposit_percent", 0, 100, d.depositPercent),
    depositDaysBefore: int(b.depositDaysBefore, "deposit_days", 0, 365, d.depositDaysBefore),
    itineraryDaysBefore: int(b.itineraryDaysBefore, "itinerary_days", 0, 365, d.itineraryDaysBefore),
    deliveryTime: text(b.deliveryTime, "delivery_time", 80, d.deliveryTime),
    photosMin,
    photosMax: int(b.photosMax, "photos_max", photosMin, 5000, d.photosMax),
    videoMinutesMin: int(b.videoMinutesMin, "video_minutes", 0, 600, d.videoMinutesMin),
    sessionPhotosMin,
    sessionPhotosMax: int(b.sessionPhotosMax, "session_photos_max", sessionPhotosMin, 1000, d.sessionPhotosMax),
    changesMax: int(b.changesMax, "changes_max", 0, 50, d.changesMax),
    changesPeriod: text(b.changesPeriod, "changes_period", 80, d.changesPeriod),
    photobook: {
      offered: photobook.offered === undefined ? d.photobook.offered : photobook.offered === true,
      priceCents: cents(photobook.priceCents, "photobook_price", d.photobook.priceCents),
      description: text(photobook.description, "photobook_description", 160, d.photobook.description),
    },
    prints: {
      offered: prints.offered === undefined ? d.prints.offered : prints.offered === true,
      prices: Object.fromEntries(
        PRINT_SIZES.map((size) => {
          const row = obj(priceTable[size]);
          return [
            size,
            Object.fromEntries(
              PRINT_FINISHES.map((finish) => [finish, cents(row[finish], "print_price", d.prints.prices[size][finish])]),
            ),
          ];
        }),
      ) as ContractTerms["prints"]["prices"],
    },
    productDelivery: text(b.productDelivery, "product_delivery", 80, d.productDelivery),
    travelFeeCents: b.travelFeeCents === undefined || b.travelFeeCents === null || b.travelFeeCents === "" ? null : cents(b.travelFeeCents, "travel_fee"),
    travelNote: optText(b.travelNote, "travel_note", 200),
    cloud: {
      monthsIncluded: int(cloud.monthsIncluded, "cloud_months", 0, 60, d.cloud.monthsIncluded),
      gbReference: text(cloud.gbReference, "cloud_gb", 40, d.cloud.gbReference),
      ext1Period: text(cloud.ext1Period, "cloud_ext1_period", 40, d.cloud.ext1Period),
      ext1PriceCents: cents(cloud.ext1PriceCents, "cloud_ext1_price", d.cloud.ext1PriceCents),
      ext2Period: text(cloud.ext2Period, "cloud_ext2_period", 40, d.cloud.ext2Period),
      ext2PriceCents: cents(cloud.ext2PriceCents, "cloud_ext2_price", d.cloud.ext2PriceCents),
      graceDays: int(cloud.graceDays, "cloud_grace_days", 0, 365, d.cloud.graceDays),
    },
    provider: {
      name: text(provider.name, "provider_name", 120, d.provider.name),
      representative: text(provider.representative, "provider_representative", 120, d.provider.representative),
      phone: text(provider.phone, "provider_phone", 40, d.provider.phone),
      videoLead: text(provider.videoLead, "provider_video", 120, d.provider.videoLead),
      photoLead: text(provider.photoLead, "provider_photo", 120, d.provider.photoLead),
    },
  };
}

/** Validates what the client filled in against the offered terms. */
export function parseClient(raw: unknown, terms: ContractTerms): ContractClient {
  const b = obj(raw);
  const email = text(b.email, "client_email", 254).toLowerCase();
  if (!EMAIL_RE.test(email)) badRequest("invalid_client_email");
  const phone = text(b.phone, "client_phone", 40);
  if (!/^[+\d][\d\s().-]{6,}$/.test(phone)) badRequest("invalid_client_phone");

  const enabled = terms.packages.filter((p) => p.enabled).map((p) => p.id);
  const packageId = (enabled.length === 1 && b.packageId === undefined ? enabled[0] : b.packageId) as PackageId;
  if (!enabled.includes(packageId)) badRequest("invalid_package");

  const printsIn = Array.isArray(b.prints) ? b.prints.map(obj) : [];
  if (printsIn.length > 10) badRequest("invalid_prints");
  const prints = terms.prints.offered
    ? printsIn.map((p) => {
        if (!PRINT_SIZES.includes(p.size as PrintSize) || !PRINT_FINISHES.includes(p.finish as PrintFinish)) badRequest("invalid_prints");
        return { size: p.size as PrintSize, finish: p.finish as PrintFinish, quantity: int(p.quantity, "print_quantity", 1, 20) };
      })
    : [];

  return {
    fullName: text(b.fullName, "client_name", 120),
    phone,
    email,
    eventType: text(b.eventType, "event_type", 80),
    eventDate: date(b.eventDate, "event_date"),
    venue: text(b.venue, "event_venue", 300),
    packageId,
    extendedVersion: b.extendedVersion === true,
    photobookQuantity: terms.photobook.offered ? int(b.photobookQuantity, "photobook_quantity", 0, 10, 0) : 0,
    prints,
    otherProduct: optText(b.otherProduct, "other_product", 200),
  };
}

// --------------------------------------------------------------- amounts

export interface ProductLine {
  description: string;
  quantity: number;
  unitCents: number;
  totalCents: number;
}

export interface ContractAmounts {
  packageId: PackageId | null;
  packageName: string | null;
  serviceCents: number | null;
  depositCents: number | null;
  balanceCents: number | null;
  depositPercent: number;
  balancePercent: number;
  products: ProductLine[];
  productsCents: number;
  travelCents: number | null;
}

/** Service price split (deposit/balance) excludes products and travel, which are charged separately. */
export function computeAmounts(terms: ContractTerms, client: ContractClient | null): ContractAmounts {
  const enabled = terms.packages.filter((p) => p.enabled);
  const pkg = client ? terms.packages.find((p) => p.id === client.packageId) : enabled.length === 1 ? enabled[0] : undefined;
  const serviceCents = pkg?.priceCents ?? null;
  const depositCents = serviceCents === null ? null : Math.round((serviceCents * terms.depositPercent) / 100);

  const products: ProductLine[] = [];
  if (client?.photobookQuantity) {
    products.push({
      description: `Fotolibro (${terms.photobook.description})`,
      quantity: client.photobookQuantity,
      unitCents: terms.photobook.priceCents,
      totalCents: terms.photobook.priceCents * client.photobookQuantity,
    });
  }
  for (const line of client?.prints ?? []) {
    const unit = terms.prints.prices[line.size][line.finish];
    products.push({
      description: `Cuadro ${PRINT_FINISH_LABELS[line.finish]} · ${PRINT_SIZE_LABELS[line.size]}`,
      quantity: line.quantity,
      unitCents: unit,
      totalCents: unit * line.quantity,
    });
  }

  return {
    packageId: pkg?.id ?? null,
    packageName: pkg ? PACKAGE_NAMES[pkg.id] : null,
    serviceCents,
    depositCents,
    balanceCents: serviceCents === null || depositCents === null ? null : serviceCents - depositCents,
    depositPercent: terms.depositPercent,
    balancePercent: 100 - terms.depositPercent,
    products,
    productsCents: products.reduce((sum, p) => sum + p.totalCents, 0),
    travelCents: terms.travelFeeCents,
  };
}
