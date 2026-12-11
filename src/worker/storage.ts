import { Refused } from "./errors";

/** Caps the bytes a request may store. A body without a length is refused, so R2 never holds a partial upload. */
export function declaredSize(request: Request, maxBytes: number, what: string): number {
  const length = Number(request.headers.get("Content-Length"));
  if (!request.body || !Number.isInteger(length) || length <= 0) {
    throw new Refused(`Upload the ${what} with a Content-Length`, 411);
  }
  if (length > maxBytes) {
    throw new Refused(`The ${what} cannot be larger than ${Math.round(maxBytes / 1_000_000)} MB`, 413);
  }
  return length;
}

/** The audio type a browser recorded, without codec parameters a player does not need. */
export const audioTypeOf = (request: Request): string =>
  (request.headers.get("Content-Type") ?? "").split(";")[0]!.trim() || "audio/webm";

export async function putAudio(bucket: R2Bucket, key: string, request: Request, size: number): Promise<void> {
  // A fixed-length stream lets R2 take a body whose size is only in the header.
  const body = request.body!.pipeThrough(new FixedLengthStream(size));
  await bucket.put(key, body, { httpMetadata: { contentType: audioTypeOf(request) } });
}

/**
 * Serves a stored object with Range support, which the audio element uses to
 * seek. A missing object is a 404.
 */
export async function serveObject(
  bucket: R2Bucket,
  key: string,
  request: Request,
  cacheControl: string,
): Promise<Response> {
  const object = await bucket.get(key, { range: request.headers, onlyIf: request.headers });
  if (!object) return new Response("Not found", { status: 404 });
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("ETag", object.httpEtag);
  headers.set("Accept-Ranges", "bytes");
  headers.set("Cache-Control", cacheControl);
  if (!("body" in object)) return new Response(null, { status: 304, headers });
  const range = object.range as { offset?: number; length?: number; suffix?: number } | undefined;
  if (range && request.headers.has("Range")) {
    const offset = range.suffix !== undefined ? object.size - range.suffix : (range.offset ?? 0);
    const length = range.suffix ?? range.length ?? object.size - offset;
    headers.set("Content-Range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set("Content-Length", String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set("Content-Length", String(object.size));
  return new Response(object.body, { headers });
}
