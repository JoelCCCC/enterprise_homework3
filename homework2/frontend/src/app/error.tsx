"use client";

import { useEffect } from "react";
import { ErrorState } from "@/components/StateViews";

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Unhandled route error:", error);
  }, [error]);

  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <ErrorState
        title="Something went wrong loading this view"
        message={error.message || "An unexpected client error occurred."}
        requestId={error.digest}
        onRetry={reset}
      />
    </div>
  );
}
