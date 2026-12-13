"use client";

import { useMemo } from "react";
import { sanitizeHtml } from "@/lib/sanitize";

interface SafeHtmlProps {
  html: string;
  className?: string;
}

/**
 * Renders user-supplied HTML strictly sanitized with DOMPurify.
 * Raw dangerouslySetInnerHTML is disallowed elsewhere via ESLint (react/no-danger).
 */
export function SafeHtml({ html, className }: SafeHtmlProps) {
  const clean = useMemo(() => sanitizeHtml(html), [html]);
  return (
    <div
      className={className}
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{ __html: clean }}
    />
  );
}
