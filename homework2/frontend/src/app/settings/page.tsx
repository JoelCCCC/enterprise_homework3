"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { KeyRound, ShieldCheck, Webhook } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { EmptyState, ErrorState, FormField, SkeletonTable } from "@/components/StateViews";
import { useToast } from "@/components/ToastContext";
import { ApiError, apiFetch } from "@/lib/client-api";
import { sanitizePlainText, sanitizeUrl } from "@/lib/sanitize";
import type { AuditLogEntry, WebhookEndpoint } from "@/lib/types";
import { FieldErrors, validateWebhookFields } from "@/lib/validation";

const WEBHOOK_EVENTS = [
  "stock.low",
  "stock.updated",
  "order.fulfilled",
  "transfer.completed",
];

const API_KEY_SCOPES = [
  "stock:read",
  "stock:adjust",
  "products:read",
  "products:write",
  "orders:read",
  "orders:write",
  "reports:read",
];

export default function SettingsPage() {
  const { user, hasScope } = useAuth();
  const { notify } = useToast();

  const [webhooks, setWebhooks] = useState<WebhookEndpoint[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null);

  // Webhook form
  const [whUrl, setWhUrl] = useState("");
  const [whEvents, setWhEvents] = useState<string[]>(["stock.low", "stock.updated"]);
  const [whErrors, setWhErrors] = useState<FieldErrors>({});
  const [whSecret, setWhSecret] = useState<string | null>(null);
  const [whSubmitting, setWhSubmitting] = useState(false);

  // API key form
  const [keyName, setKeyName] = useState("");
  const [keyScopes, setKeyScopes] = useState<string[]>(["stock:read", "products:read"]);
  const [createdKey, setCreatedKey] = useState<{ id: string; api_key: string; notice?: string } | null>(null);
  const [keySubmitting, setKeySubmitting] = useState(false);

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const tasks: Promise<void>[] = [];
      if (hasScope("webhooks:write")) {
        tasks.push(
          apiFetch<{ items: WebhookEndpoint[] }>("/webhooks").then((r) =>
            setWebhooks(r.items || []),
          ),
        );
      }
      if (hasScope("audit:read")) {
        tasks.push(
          apiFetch<{ items: AuditLogEntry[] }>("/audit-logs?limit=25").then((r) =>
            setAuditLogs(r.items || []),
          ),
        );
      }
      await Promise.all(tasks);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? { message: err.detail, requestId: err.requestId }
          : { message: "Failed to load security settings." },
      );
    } finally {
      setLoading(false);
    }
  }, [user, hasScope]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadData]);

  const handleCreateWebhook = async (e: FormEvent) => {
    e.preventDefault();
    const errs = validateWebhookFields({ url: whUrl, events: whEvents });
    setWhErrors(errs);
    if (Object.keys(errs).length > 0) return;

    const safeUrl = sanitizeUrl(whUrl);
    if (!safeUrl) {
      setWhErrors({ url: "Enter a valid http:// or https:// URL." });
      return;
    }

    setWhSubmitting(true);
    try {
      const res = await apiFetch<{ id: string; secret: string }>("/webhooks", {
        method: "POST",
        idempotent: false,
        body: { url: safeUrl, events: whEvents },
      });
      setWhSecret(res.secret);
      setWhUrl("");
      notify("Webhook endpoint registered.", "success");
      await loadData();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Failed to register webhook.", "error");
    } finally {
      setWhSubmitting(false);
    }
  };

  const handleCreateApiKey = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = sanitizePlainText(keyName);
    if (!cleanName || keyScopes.length === 0) {
      notify("Provide a key name and select at least one scope.", "error");
      return;
    }

    setKeySubmitting(true);
    try {
      const res = await apiFetch<{ id: string; api_key: string; notice?: string }>("/api-keys", {
        method: "POST",
        idempotent: false,
        body: { name: cleanName, scopes: keyScopes },
      });
      setCreatedKey(res);
      setKeyName("");
      notify("Scoped API key created.", "success");
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Could not create API key.", "error");
    } finally {
      setKeySubmitting(false);
    }
  };

  return (
    <AppShell
      title="Security, Webhooks & Audit Logs"
      subtitle="Manage HMAC-signed webhook endpoints, scoped API keys, and compliance audit logs."
    >
      <div className="space-y-6">
        {loading ? (
          <SkeletonTable rows={5} cols={4} />
        ) : error ? (
          <ErrorState message={error.message} requestId={error.requestId} onRetry={loadData} />
        ) : (
          <>
            {hasScope("webhooks:write") && (
              <section aria-labelledby="webhooks-heading" className="card-surface space-y-4 p-5">
                <h2 id="webhooks-heading" className="flex items-center gap-2 text-base font-bold">
                  <Webhook className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                  HMAC-Signed Webhooks
                </h2>

                {whSecret && (
                  <div
                    role="status"
                    className="rounded-lg border p-3 text-xs"
                    style={{ backgroundColor: "var(--ok-soft)", borderColor: "var(--ok-text)" }}
                  >
                    <p className="font-bold">Webhook Signing Secret (shown once):</p>
                    <code className="mt-1 block break-all font-mono">{whSecret}</code>
                  </div>
                )}

                <form onSubmit={handleCreateWebhook} noValidate className="space-y-4">
                  <FormField id="wh-url" label="Endpoint URL" required error={whErrors.url}>
                    <input
                      id="wh-url"
                      type="url"
                      value={whUrl}
                      onChange={(e) => setWhUrl(e.target.value)}
                      placeholder="https://erp.example.com/webhooks/inventory"
                      className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                    />
                  </FormField>

                  <fieldset>
                    <legend className="mb-2 text-sm font-medium">Subscribed Events</legend>
                    <div className="flex flex-wrap gap-2">
                      {WEBHOOK_EVENTS.map((ev) => {
                        const checked = whEvents.includes(ev);
                        return (
                          <label
                            key={ev}
                            className="touch-target flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-mono"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setWhEvents((prev) =>
                                  e.target.checked ? [...prev, ev] : prev.filter((x) => x !== ev),
                                )
                              }
                              className="h-4 w-4 accent-[var(--accent-bg)]"
                            />
                            {ev}
                          </label>
                        );
                      })}
                    </div>
                    {whErrors.events && (
                      <p role="alert" className="mt-1 text-xs font-medium" style={{ color: "var(--danger-text)" }}>
                        {whErrors.events}
                      </p>
                    )}
                  </fieldset>

                  <button
                    type="submit"
                    disabled={whSubmitting}
                    aria-busy={whSubmitting}
                    className="touch-target rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
                    style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                  >
                    {whSubmitting ? "Registering..." : "Register Webhook"}
                  </button>
                </form>

                {webhooks.length > 0 && (
                  <div className="overflow-x-auto border-t border-[var(--border)] pt-4">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                          <th scope="col" className="py-2 pr-4">Endpoint URL</th>
                          <th scope="col" className="py-2 pr-4">Events</th>
                          <th scope="col" className="py-2">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {webhooks.map((w) => (
                          <tr key={w.id} className="border-b border-[var(--border)] last:border-none">
                            <td className="py-2.5 pr-4 font-mono text-xs">{w.url}</td>
                            <td className="py-2.5 pr-4 font-mono text-xs text-[var(--muted)]">
                              {w.events.join(", ")}
                            </td>
                            <td className="py-2.5 text-xs font-semibold">
                              {w.is_active ? "Active" : "Paused"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}

            {hasScope("apikeys:write") && (
              <section aria-labelledby="apikeys-heading" className="card-surface space-y-4 p-5">
                <h2 id="apikeys-heading" className="flex items-center gap-2 text-base font-bold">
                  <KeyRound className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                  Create Scoped Machine API Key
                </h2>

                {createdKey && (
                  <div
                    role="status"
                    className="rounded-lg border p-3 text-xs"
                    style={{ backgroundColor: "var(--ok-soft)", borderColor: "var(--ok-text)" }}
                  >
                    <p className="font-bold">API Key Created (copy now — shown only once):</p>
                    <code className="mt-1 block break-all font-mono">{createdKey.api_key}</code>
                  </div>
                )}

                <form onSubmit={handleCreateApiKey} className="space-y-4">
                  <FormField id="apikey-name" label="Key Label" required>
                    <input
                      id="apikey-name"
                      value={keyName}
                      onChange={(e) => setKeyName(e.target.value)}
                      placeholder="erp-sync-worker"
                      className="touch-target w-full max-w-md rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                    />
                  </FormField>

                  <fieldset>
                    <legend className="mb-2 text-sm font-medium">Permission Scopes</legend>
                    <div className="flex flex-wrap gap-2">
                      {API_KEY_SCOPES.map((sc) => (
                        <label
                          key={sc}
                          className="touch-target flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-mono"
                        >
                          <input
                            type="checkbox"
                            checked={keyScopes.includes(sc)}
                            onChange={(e) =>
                              setKeyScopes((prev) =>
                                e.target.checked ? [...prev, sc] : prev.filter((x) => x !== sc),
                              )
                            }
                            className="h-4 w-4 accent-[var(--accent-bg)]"
                          />
                          {sc}
                        </label>
                      ))}
                    </div>
                  </fieldset>

                  <button
                    type="submit"
                    disabled={keySubmitting}
                    aria-busy={keySubmitting}
                    className="touch-target rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
                    style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                  >
                    {keySubmitting ? "Generating..." : "Generate API Key"}
                  </button>
                </form>
              </section>
            )}

            {hasScope("audit:read") && (
              <section aria-labelledby="audit-heading" className="card-surface p-5">
                <h2 id="audit-heading" className="mb-4 flex items-center gap-2 text-base font-bold">
                  <ShieldCheck className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                  Immutable Audit Logs
                </h2>
                {auditLogs.length === 0 ? (
                  <EmptyState title="No audit events" description="Sensitive mutations and logins are logged here." />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                          <th scope="col" className="py-2 pr-4">Time</th>
                          <th scope="col" className="py-2 pr-4">Action</th>
                          <th scope="col" className="py-2 pr-4">Resource</th>
                          <th scope="col" className="py-2 pr-4">Actor</th>
                          <th scope="col" className="py-2">Request ID</th>
                        </tr>
                      </thead>
                      <tbody>
                        {auditLogs.map((a) => (
                          <tr key={a.id} className="border-b border-[var(--border)] last:border-none">
                            <td className="py-2.5 pr-4 text-xs text-[var(--muted)] whitespace-nowrap">
                              {new Date(a.created_at).toLocaleString()}
                            </td>
                            <td className="py-2.5 pr-4 font-mono text-xs font-semibold">{a.action}</td>
                            <td className="py-2.5 pr-4 text-xs">
                              {a.resource_type} <span className="font-mono text-[var(--muted)]">{a.resource_id.slice(0, 8)}</span>
                            </td>
                            <td className="py-2.5 pr-4 font-mono text-xs">{a.actor_id.slice(0, 8)}</td>
                            <td className="py-2.5 font-mono text-xs text-[var(--muted)]">
                              {a.request_id.slice(0, 8) || "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
