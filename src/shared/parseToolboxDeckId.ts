/**
 * Accepts a Toolbox deck id or a deck URL.
 * URLs use the `deck` query param, or a trailing numeric path segment.
 */
export function parseToolboxDeckId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) return trimmed;

  const url = toHttpUrl(trimmed);
  if (!url) return null;

  const fromQuery = url.searchParams.get("deck");
  if (fromQuery && /^\d+$/.test(fromQuery)) return fromQuery;

  const segments = url.pathname.split("/").filter(Boolean);
  const last = segments[segments.length - 1];
  if (last && /^\d+$/.test(last)) return last;

  return null;
}

function toHttpUrl(value: string): URL | null {
  const candidates = /^https?:\/\//i.test(value) ? [value] : [`https://${value}`];
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate);
      if (url.protocol === "http:" || url.protocol === "https:") return url;
    } catch {
      continue;
    }
  }
  return null;
}
