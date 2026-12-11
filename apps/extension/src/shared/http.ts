/** Reads the site's `{error}` body, falling back to the status line. */
export async function failureMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === "string") return body.error;
  } catch {
    // Not JSON: a proxy or platform error page.
  }
  return `${response.status} ${response.statusText}`.trim();
}
