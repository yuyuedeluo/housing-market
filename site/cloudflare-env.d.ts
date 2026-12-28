declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    S1_LLM_URL?: string;
    S1_LLM_TOKEN?: string;
    S1_LLM_TIMEOUT_MS?: string;
  }
}
