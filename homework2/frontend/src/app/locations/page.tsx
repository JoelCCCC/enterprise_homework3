"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { Archive, MapPin, Truck } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { EmptyState, ErrorState, FormField, SkeletonTable } from "@/components/StateViews";
import { useToast } from "@/components/ToastContext";
import { ApiError, apiFetch } from "@/lib/client-api";
import { sanitizePlainText } from "@/lib/sanitize";
import type { LocationItem, Supplier } from "@/lib/types";
import { FieldErrors, validateLocationFields, validateSupplierFields } from "@/lib/validation";

export default function LocationsPage() {
  const { user, hasScope } = useAuth();
  const { notify } = useToast();

  const [locations, setLocations] = useState<LocationItem[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null);

  // Location form
  const [parentId, setParentId] = useState("");
  const [level, setLevel] = useState<"warehouse" | "zone" | "aisle" | "bin">("bin");
  const [code, setCode] = useState("");
  const [locName, setLocName] = useState("");
  const [capacity, setCapacity] = useState("500");
  const [locTouched, setLocTouched] = useState<Record<string, boolean>>({});
  const [locErrors, setLocErrors] = useState<FieldErrors>({});
  const [locSubmitting, setLocSubmitting] = useState(false);

  // Supplier form
  const [supName, setSupName] = useState("");
  const [supEmail, setSupEmail] = useState("");
  const [supPhone, setSupPhone] = useState("");
  const [supLead, setSupLead] = useState("7");
  const [supTouched, setSupTouched] = useState<Record<string, boolean>>({});
  const [supErrors, setSupErrors] = useState<FieldErrors>({});
  const [supSubmitting, setSupSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const tasks: Promise<void>[] = [
        apiFetch<{ items: LocationItem[] }>("/locations?limit=100").then((r) =>
          setLocations(r.items || []),
        ),
      ];
      if (hasScope("suppliers:read")) {
        tasks.push(
          apiFetch<{ items: Supplier[] }>("/suppliers").then((r) => setSuppliers(r.items || [])),
        );
      }
      await Promise.all(tasks);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? { message: err.detail, requestId: err.requestId }
          : { message: "Failed to load locations and suppliers." },
      );
    } finally {
      setLoading(false);
    }
  }, [user, hasScope]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadAll();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadAll]);

  const handleCreateLocation = async (e: FormEvent) => {
    e.preventDefault();
    setLocTouched({ level: true, code: true, name: true, capacity: true });
    const errs = validateLocationFields({ level, code, name: locName, capacity });
    setLocErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setLocSubmitting(true);
    try {
      await apiFetch("/locations", {
        method: "POST",
        idempotent: false,
        body: {
          parent_id: parentId || null,
          level,
          code: sanitizePlainText(code),
          name: sanitizePlainText(locName),
          capacity: parseInt(capacity, 10),
          status: "active",
        },
      });
      notify("Location created.", "success");
      setCode("");
      setLocName("");
      setLocTouched({});
      await loadAll();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Could not create location.", "error");
    } finally {
      setLocSubmitting(false);
    }
  };

  const handleArchiveLocation = async (loc: LocationItem) => {
    try {
      await apiFetch(`/locations/${loc.id}`, { method: "DELETE", idempotent: false });
      notify(`Archived location ${loc.code}.`, "info");
      await loadAll();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Archive failed.", "error");
    }
  };

  const handleCreateSupplier = async (e: FormEvent) => {
    e.preventDefault();
    setSupTouched({ name: true, contactEmail: true, leadTimeDays: true });
    const errs = validateSupplierFields({
      name: supName,
      contactEmail: supEmail,
      leadTimeDays: supLead,
    });
    setSupErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSupSubmitting(true);
    try {
      await apiFetch("/suppliers", {
        method: "POST",
        idempotent: false,
        body: {
          name: sanitizePlainText(supName),
          contact_email: sanitizePlainText(supEmail),
          phone: sanitizePlainText(supPhone),
          lead_time_days: parseInt(supLead, 10),
        },
      });
      notify("Supplier added.", "success");
      setSupName("");
      setSupEmail("");
      setSupPhone("");
      setSupTouched({});
      await loadAll();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Could not create supplier.", "error");
    } finally {
      setSupSubmitting(false);
    }
  };

  return (
    <AppShell
      title="Locations & Suppliers"
      subtitle="Manage warehouse -> zone -> aisle -> bin topology and vendor lead times."
    >
      <div className="space-y-6">
        {hasScope("locations:write") && (
          <section aria-labelledby="add-loc-heading" className="card-surface p-5">
            <h2 id="add-loc-heading" className="mb-4 flex items-center gap-2 text-base font-bold">
              <MapPin className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
              Create Storage Location
            </h2>
            <form onSubmit={handleCreateLocation} noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <FormField id="loc-parent" label="Parent Location">
                <select
                  id="loc-parent"
                  value={parentId}
                  onChange={(e) => setParentId(e.target.value)}
                  className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                >
                  <option value="">None (Top-level)</option>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.code} ({l.level})
                    </option>
                  ))}
                </select>
              </FormField>

              <FormField id="loc-level" label="Level" required error={locTouched.level ? locErrors.level : undefined}>
                <select
                  id="loc-level"
                  value={level}
                  onChange={(e) => setLevel(e.target.value as "warehouse" | "zone" | "aisle" | "bin")}
                  className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                >
                  <option value="warehouse">Warehouse</option>
                  <option value="zone">Zone</option>
                  <option value="aisle">Aisle</option>
                  <option value="bin">Bin</option>
                </select>
              </FormField>

              <FormField id="loc-code" label="Code" required error={locTouched.code ? locErrors.code : undefined}>
                <input
                  id="loc-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  onBlur={() => {
                    setLocTouched((t) => ({ ...t, code: true }));
                    setLocErrors(validateLocationFields({ level, code, name: locName, capacity }));
                  }}
                  placeholder="BIN-A1-03"
                  className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                />
              </FormField>

              <FormField id="loc-name" label="Name" required error={locTouched.name ? locErrors.name : undefined}>
                <input
                  id="loc-name"
                  value={locName}
                  onChange={(e) => setLocName(e.target.value)}
                  onBlur={() => {
                    setLocTouched((t) => ({ ...t, name: true }));
                    setLocErrors(validateLocationFields({ level, code, name: locName, capacity }));
                  }}
                  placeholder="Bin A1-03"
                  className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                />
              </FormField>

              <div className="flex items-end gap-2">
                <div className="w-24">
                  <FormField id="loc-cap" label="Capacity" error={locTouched.capacity ? locErrors.capacity : undefined}>
                    <input
                      id="loc-cap"
                      type="number"
                      value={capacity}
                      onChange={(e) => setCapacity(e.target.value)}
                      className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                    />
                  </FormField>
                </div>
                <button
                  type="submit"
                  disabled={locSubmitting}
                  aria-busy={locSubmitting}
                  className="touch-target flex-1 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
                  style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                >
                  {locSubmitting ? "Saving..." : "Add"}
                </button>
              </div>
            </form>
          </section>
        )}

        {loading ? (
          <SkeletonTable rows={5} cols={5} />
        ) : error ? (
          <ErrorState message={error.message} requestId={error.requestId} onRetry={loadAll} />
        ) : (
          <section aria-label="Locations Hierarchy Table" className="card-surface overflow-hidden p-5">
            <h2 className="mb-3 text-base font-bold">Warehouse Locations</h2>
            {locations.length === 0 ? (
              <EmptyState title="No locations configured" description="Create a warehouse or bin location to begin tracking stock." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                      <th scope="col" className="py-2.5 pr-4">Code</th>
                      <th scope="col" className="py-2.5 pr-4">Name</th>
                      <th scope="col" className="py-2.5 pr-4">Level</th>
                      <th scope="col" className="py-2.5 pr-4">Status</th>
                      <th scope="col" className="py-2.5 pr-4 text-right">Capacity</th>
                      {hasScope("locations:write") && (
                        <th scope="col" className="py-2.5 text-right">Actions</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {locations.map((l) => (
                      <tr key={l.id} className="border-b border-[var(--border)] last:border-none">
                        <td className="py-3 pr-4 font-mono text-xs font-semibold">{l.code}</td>
                        <td className="py-3 pr-4 font-medium">{l.name}</td>
                        <td className="py-3 pr-4 text-xs capitalize">{l.level}</td>
                        <td className="py-3 pr-4">
                          <span
                            className="inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold uppercase"
                            style={{
                              backgroundColor: l.status === "active" ? "var(--ok-soft)" : "var(--warn-soft)",
                              color: l.status === "active" ? "var(--ok-text)" : "var(--warn-text)",
                            }}
                          >
                            {l.status}
                          </span>
                        </td>
                        <td className="py-3 pr-4 text-right tabular-nums">{l.capacity.toLocaleString()}</td>
                        {hasScope("locations:write") && (
                          <td className="py-3 text-right">
                            <button
                              type="button"
                              onClick={() => void handleArchiveLocation(l)}
                              aria-label={`Archive location ${l.code}`}
                              className="touch-target inline-flex items-center justify-center rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold"
                              style={{ color: "var(--danger-text)" }}
                            >
                              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {hasScope("suppliers:read") && (
          <section aria-labelledby="suppliers-heading" className="card-surface space-y-5 p-5">
            <h2 id="suppliers-heading" className="flex items-center gap-2 text-base font-bold">
              <Truck className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
              Suppliers Directory
            </h2>

            {hasScope("suppliers:write") && (
              <form onSubmit={handleCreateSupplier} noValidate className="grid grid-cols-1 gap-4 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-4 sm:grid-cols-2 lg:grid-cols-5 lg:items-start">
                <FormField id="sup-name" label="Supplier Name" required error={supTouched.name ? supErrors.name : undefined}>
                  <input
                    id="sup-name"
                    value={supName}
                    onChange={(e) => setSupName(e.target.value)}
                    onBlur={() => {
                      setSupTouched((t) => ({ ...t, name: true }));
                      setSupErrors(validateSupplierFields({ name: supName, contactEmail: supEmail, leadTimeDays: supLead }));
                    }}
                    placeholder="Global Parts Co"
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  />
                </FormField>

                <FormField id="sup-email" label="Contact Email" error={supTouched.contactEmail ? supErrors.contactEmail : undefined}>
                  <input
                    id="sup-email"
                    type="email"
                    value={supEmail}
                    onChange={(e) => setSupEmail(e.target.value)}
                    onBlur={() => {
                      setSupTouched((t) => ({ ...t, contactEmail: true }));
                      setSupErrors(validateSupplierFields({ name: supName, contactEmail: supEmail, leadTimeDays: supLead }));
                    }}
                    placeholder="orders@supplier.example"
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  />
                </FormField>

                <FormField id="sup-phone" label="Phone">
                  <input
                    id="sup-phone"
                    value={supPhone}
                    onChange={(e) => setSupPhone(e.target.value)}
                    placeholder="+1-555-0199"
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  />
                </FormField>

                <FormField id="sup-lead" label="Lead Time (Days)" error={supTouched.leadTimeDays ? supErrors.leadTimeDays : undefined}>
                  <input
                    id="sup-lead"
                    type="number"
                    value={supLead}
                    onChange={(e) => setSupLead(e.target.value)}
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  />
                </FormField>

                <div className="lg:pt-6">
                  <button
                    type="submit"
                    disabled={supSubmitting}
                    aria-busy={supSubmitting}
                    className="touch-target w-full rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
                    style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                  >
                    {supSubmitting ? "Adding..." : "Add Supplier"}
                  </button>
                </div>
              </form>
            )}

            {suppliers.length === 0 ? (
              <EmptyState title="No suppliers registered" description="Add a supplier above to create inbound purchase orders." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                      <th scope="col" className="py-2.5 pr-4">Name</th>
                      <th scope="col" className="py-2.5 pr-4">Contact Email</th>
                      <th scope="col" className="py-2.5 pr-4">Phone</th>
                      <th scope="col" className="py-2.5 text-right">Lead Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {suppliers.map((s) => (
                      <tr key={s.id} className="border-b border-[var(--border)] last:border-none">
                        <td className="py-3 pr-4 font-medium">{s.name}</td>
                        <td className="py-3 pr-4 text-xs">{s.contact_email || "—"}</td>
                        <td className="py-3 pr-4 text-xs text-[var(--muted)]">{s.phone || "—"}</td>
                        <td className="py-3 text-right tabular-nums">{s.lead_time_days} days</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>
    </AppShell>
  );
}
