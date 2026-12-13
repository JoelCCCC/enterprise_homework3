"use client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body className="flex min-h-screen items-center justify-center bg-slate-950 p-6 text-slate-100">
        <div role="alert" className="max-w-md rounded-xl border border-red-500/40 bg-slate-900 p-6">
          <h1 className="text-lg font-bold text-red-300">Application Error</h1>
          <p className="mt-2 text-sm text-slate-300">
            {error.message || "A critical rendering error occurred."}
          </p>
          <button
            type="button"
            onClick={reset}
            className="mt-4 min-h-[44px] rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white"
          >
            Reload Application
          </button>
        </div>
      </body>
    </html>
  );
}
