import DOMPurify from "isomorphic-dompurify";

const SAFE_HTML_CONFIG = {
  ALLOWED_TAGS: ["b", "i", "em", "strong", "code", "p", "br", "ul", "ol", "li"],
  ALLOWED_ATTR: [] as string[],
};

/**
 * Sanitizes rich HTML using DOMPurify to prevent XSS attacks.
 */
export function sanitizeHtml(dirty: string): string {
  if (!dirty) return "";
  return DOMPurify.sanitize(dirty, SAFE_HTML_CONFIG);
}

/**
 * Strips all HTML tags and control characters from user-supplied plain text.
 */
export function sanitizePlainText(input: string): string {
  if (!input) return "";
  const stripped = DOMPurify.sanitize(input, {
    ALLOWED_TAGS: [],
    ALLOWED_ATTR: [],
  });
  return stripped.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
}

/**
 * Validates and normalizes external URLs, permitting only http: and https: protocols.
 */
export function sanitizeUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Escapes HTML special characters for safe interpolation outside JSX.
 */
export function escapeHtml(str: string): string {
  return str
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("/", "&#x2F;");
}

/**
 * Prevents spreadsheet formula injection (CSV injection) on exported/displayed cells.
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}
