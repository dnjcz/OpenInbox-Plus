// Bindings and variables. The deploy asks for no secrets: setup generates ENCRYPTION_KEY and
// saves it to the Worker through the API (services/setup.ts). The *_API_BASE overrides exist only
// for local development and tests, which point every external API at a mock server.
export interface Env {
  DB: D1Database;
  S3_STORAGE?: Fetcher;
  S3_BUCKET?: string;
  S3_ENDPOINT?: string;
  S3_REGION?: string;
  S3_USE_VPC?: string;
  S3_ACCESS_KEY_ID?: string;
  S3_SECRET_ACCESS_KEY?: string;
  ENCRYPTION_KEY?: string;
  // Set only while rotating the key: old credentials still decrypt until re-encrypted.
  ENCRYPTION_KEY_PREVIOUS?: string;
  CF_API_TOKEN?: string;
  CF_API_BASE?: string;
  RESEND_API_BASE?: string;
  BREVO_API_BASE?: string;
  MAILJET_API_BASE?: string;
  GITHUB_API_BASE?: string;
  WORKER_NAME?: string;
  PROTOCOL_GATEWAY_SECRET?: string;
}

declare global {
  const __APP_VERSION__: string;
}
