/** The site the extension opens to connect before any token names one. */
export const WEB_ORIGIN: string = import.meta.env.WXT_WEB_ORIGIN ?? "https://verbatim.rising.sh";

/** The page that mints a token and hands it to the extension. */
export const CONNECT_PATH = "/connect";

export const FLUSH_INTERVAL_MS = 4000;

/** Matches the site's per-request line limit. */
export const MAX_BATCH = 50;

export const OFFSCREEN_URL = "/offscreen.html";

export const MIC_PERMISSION_URL = "/mic-permission.html";

/**
 * WebM/Opus. The container header omits duration, so it is stored separately.
 */
export const AUDIO_MIME_TYPE = "audio/webm;codecs=opus";

export const AUDIO_BITS_PER_SECOND = 32_000;

/** Bounds how much buffered audio a crash can lose. */
export const AUDIO_TIMESLICE_MS = 5_000;
