// Secrets a deploy may leave unset. wrangler.jsonc lists the required ones.
interface OptionalSecrets {
  /** Unset disables lesson analysis. */
  REPLICATE_API_TOKEN?: string;
  /** Signs the per-run audio and callback URLs Replicate is given. */
  SCORING_CALLBACK_SECRET?: string;
  /** Unset disables retry scoring. */
  OPENPRONOUNCE_URL?: string;
  /** Modal proxy auth in front of OpenPronounce. */
  OPENPRONOUNCE_KEY?: string;
  OPENPRONOUNCE_SECRET?: string;
}

interface Env extends OptionalSecrets {}

declare namespace Cloudflare {
  interface Env extends OptionalSecrets {}
}
