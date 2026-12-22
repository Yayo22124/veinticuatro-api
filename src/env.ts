export interface Bindings {
  DB: D1Database;
  BUCKET: R2Bucket;

  // vars (wrangler.jsonc)
  ALLOWED_ORIGINS: string;
  R2_BUCKET_NAME: string;
  DEFAULT_QUOTA_BYTES: string;
  /** Public base URL of the Vercel app (links in emails). */
  APP_URL: string;
  EMAIL_FROM_NAME: string;

  // secrets (wrangler secret put)
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  R2_ENDPOINT: string;
  /** Only used once: bootstraps the first sysadmin account. */
  ADMIN_PASSWORD: string;
  JWT_SECRET: string;
  /** Shared with the Vercel server only: internal calls + download signatures. */
  INTERNAL_API_SECRET: string;
  VIEW_HASH_SALT: string;
  /** Optional in local dev: without it emails are logged to the console. */
  BREVO_API_KEY?: string;
  /** Verified Brevo sender (kept as a secret: the repo is public). */
  EMAIL_FROM: string;
  /** Sysadmin account email: bootstrap login + expired-event alerts. */
  SYSADMIN_EMAIL: string;
  /** Studio contact email printed in contracts (secret: the repo is public). */
  STUDIO_CONTACT_EMAIL?: string;

  /** Cloudflare Browser Run binding (contract PDFs). */
  BROWSER?: Fetcher;
}

export type Role = "sysadmin" | "admin";

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  role: Role;
}

export type AppEnv = { Bindings: Bindings; Variables: { user: AuthUser } };
