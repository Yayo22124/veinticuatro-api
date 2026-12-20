export interface Bindings {
  DB: D1Database;
  BUCKET: R2Bucket;

  // vars (wrangler.jsonc)
  ALLOWED_ORIGINS: string;
  R2_BUCKET_NAME: string;
  DEFAULT_QUOTA_BYTES: string;

  // secrets (wrangler secret put)
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  R2_ENDPOINT: string;
  ADMIN_PASSWORD: string;
  JWT_SECRET: string;
  /** Shared with the Vercel server only: internal calls + download signatures. */
  INTERNAL_API_SECRET: string;
  VIEW_HASH_SALT: string;
}

export type AppEnv = { Bindings: Bindings };
