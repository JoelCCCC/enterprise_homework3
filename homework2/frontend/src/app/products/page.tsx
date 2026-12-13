"use client";

import dynamic from "next/dynamic";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { Archive, Download, Edit3, Plus, Search, Upload, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { SafeHtml } from "@/components/SafeHtml";
import { EmptyState, ErrorState, FormField, SkeletonTable } from "@/components/StateViews";
import { useToast } from "@/components/ToastContext";
import { ApiError, apiFetch } from "@/lib/client-api";
import { sanitizePlainText } from "@/lib/sanitize";
import type { Product } from "@/lib/types";
import { FieldErrors, validateProductFields } from "@/lib/validation";

const ProductImportModal = dynamic(
  () => import("@/components/ProductImportModal").then((m) => m.ProductImportModal),
  { ssr: false },
);

export default function ProductsPage() {
  const { user, hasScope } = useAuth();
  const { notify } = useToast();

  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null);
  const [query, setQuery] = useState("");

  // Create form
  const [sku, setSku] = useState("");
  const [barcode, setBarcode] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("general");
  const [unitCost, setUnitCost] = useState("19.99");
  const [reorderPoint, setReorderPoint] = useState("10");
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);

  // Edit modal
  const [editing, setEditing] = useState<Product | null>(null);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editCost, setEditCost] = useState("");
  const [editReorder, setEditReorder] = useState("");
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [showImport, setShowImport] = useState(false);

  const loadProducts = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : "";
      const res = await apiFetch<{ items: Product[] }>(`/products${qs}`);
      setProducts(res.items || []);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? { message: err.detail, requestId: err.requestId }
          : { message: "Failed to load product catalog." },
      );
    } finally {
      setLoading(false);
    }
  }, [user, query]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadProducts();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadProducts]);

  const runValidation = (overrides?: Partial<Record<string, string>>) => {
    const errs = validateProductFields({
      sku: overrides?.sku ?? sku,
      name: overrides?.name ?? name,
      barcode: overrides?.barcode ?? barcode,
      category: overrides?.category ?? category,
      unitCost: overrides?.unitCost ?? unitCost,
      reorderPoint: overrides?.reorderPoint ?? reorderPoint,
    });
    setErrors(errs);
    return errs;
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setTouched({ sku: true, name: true, barcode: true, unitCost: true, reorderPoint: true });
    const errs = runValidation();
    if (Object.keys(errs).length > 0) return;

    setSubmitting(true);
    try {
      await apiFetch("/products", {
        method: "POST",
        idempotent: false,
        body: {
          sku: sanitizePlainText(sku),
          barcode: sanitizePlainText(barcode),
          name: sanitizePlainText(name),
          description: sanitizePlainText(description),
          category: sanitizePlainText(category) || "general",
          base_uom: "each",
          unit_cost: Number(unitCost),
          reorder_point: parseInt(reorderPoint, 10),
        },
      });
      notify("Product added to catalog.", "success");
      setSku("");
      setBarcode("");
      setName("");
      setDescription("");
      setTouched({});
      setErrors({});
      await loadProducts();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Could not create product.", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const openEdit = (p: Product) => {
    setEditing(p);
    setEditName(p.name);
    setEditDesc(p.description || "");
    setEditCost(String(p.unit_cost));
    setEditReorder(String(p.reorder_point));
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setEditSubmitting(true);
    try {
      await apiFetch(`/products/${editing.id}`, {
        method: "PATCH",
        idempotent: false,
        body: {
          name: sanitizePlainText(editName),
          description: sanitizePlainText(editDesc),
          unit_cost: Number(editCost),
          reorder_point: parseInt(editReorder, 10),
          version: editing.version,
        },
      });
      notify("Product updated.", "success");
      setEditing(null);
      await loadProducts();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Update failed.", "error");
    } finally {
      setEditSubmitting(false);
    }
  };

  const handleArchive = async (p: Product) => {
    try {
      await apiFetch(`/products/${p.id}`, { method: "DELETE", idempotent: false });
      notify(`Archived ${p.sku}.`, "info");
      await loadProducts();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Archive failed.", "error");
    }
  };

  const handleExportCsv = async () => {
    try {
      const csvText = await apiFetch<string>("/products/export?format=csv");
      const blob = new Blob([csvText], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "products-catalog.csv";
      a.click();
      URL.revokeObjectURL(url);
      notify("Exported products CSV.", "success");
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "CSV export failed.", "error");
    }
  };

  return (
    <AppShell
      title="Product Catalog"
      subtitle="Manage SKUs, barcodes, unit costs, reorder thresholds, and bulk imports."
    >
      <div className="space-y-6">
        <section aria-label="Search and Catalog Actions" className="card-surface p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadProducts();
              }}
              className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-end"
            >
              <div className="flex-1">
                <FormField id="prod-search" label="Search SKU or Name">
                  <input
                    id="prod-search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search catalog..."
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  />
                </FormField>
              </div>
              <button
                type="submit"
                className="touch-target inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold"
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              >
                <Search className="h-4 w-4" aria-hidden="true" />
                Search
              </button>
            </form>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleExportCsv}
                className="touch-target inline-flex items-center gap-2 rounded-lg border border-[var(--border)] px-3.5 py-2 text-sm font-semibold"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Export CSV
              </button>
              {hasScope("products:write") && (
                <button
                  type="button"
                  onClick={() => setShowImport(true)}
                  className="touch-target inline-flex items-center gap-2 rounded-lg border border-[var(--border)] px-3.5 py-2 text-sm font-semibold"
                >
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  Import JSON
                </button>
              )}
            </div>
          </div>
        </section>

        {hasScope("products:write") && (
          <section aria-labelledby="add-product-heading" className="card-surface p-5">
            <h2 id="add-product-heading" className="mb-4 flex items-center gap-2 text-base font-bold">
              <Plus className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
              Add New Product
            </h2>
            <form onSubmit={handleCreate} noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <FormField id="prod-sku" label="SKU (auto-generated if blank)" error={touched.sku ? errors.sku : undefined}>
                <input
                  id="prod-sku"
                  value={sku}
                  onChange={(e) => {
                    setSku(e.target.value);
                    if (touched.sku) runValidation({ sku: e.target.value });
                  }}
                  onBlur={() => {
                    setTouched((t) => ({ ...t, sku: true }));
                    runValidation();
                  }}
                  placeholder="SKU-MON-004"
                  className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                />
              </FormField>

              <FormField id="prod-name" label="Product Name" required error={touched.name ? errors.name : undefined}>
                <input
                  id="prod-name"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (touched.name) runValidation({ name: e.target.value });
                  }}
                  onBlur={() => {
                    setTouched((t) => ({ ...t, name: true }));
                    runValidation();
                  }}
                  aria-invalid={Boolean(touched.name && errors.name)}
                  placeholder="27in 4K Monitor"
                  className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                />
              </FormField>

              <FormField id="prod-barcode" label="Barcode" error={touched.barcode ? errors.barcode : undefined}>
                <input
                  id="prod-barcode"
                  value={barcode}
                  onChange={(e) => {
                    setBarcode(e.target.value);
                    if (touched.barcode) runValidation({ barcode: e.target.value });
                  }}
                  onBlur={() => {
                    setTouched((t) => ({ ...t, barcode: true }));
                    runValidation();
                  }}
                  placeholder="890100100004"
                  className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                />
              </FormField>

              <FormField id="prod-category" label="Category">
                <input
                  id="prod-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                />
              </FormField>

              <FormField id="prod-cost" label="Unit Cost ($)" required error={touched.unitCost ? errors.unitCost : undefined}>
                <input
                  id="prod-cost"
                  type="number"
                  step="0.01"
                  value={unitCost}
                  onChange={(e) => {
                    setUnitCost(e.target.value);
                    if (touched.unitCost) runValidation({ unitCost: e.target.value });
                  }}
                  onBlur={() => {
                    setTouched((t) => ({ ...t, unitCost: true }));
                    runValidation();
                  }}
                  className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                />
              </FormField>

              <FormField id="prod-reorder" label="Reorder Point" required error={touched.reorderPoint ? errors.reorderPoint : undefined}>
                <input
                  id="prod-reorder"
                  type="number"
                  value={reorderPoint}
                  onChange={(e) => {
                    setReorderPoint(e.target.value);
                    if (touched.reorderPoint) runValidation({ reorderPoint: e.target.value });
                  }}
                  onBlur={() => {
                    setTouched((t) => ({ ...t, reorderPoint: true }));
                    runValidation();
                  }}
                  className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                />
              </FormField>

              <div className="sm:col-span-2 lg:col-span-2">
                <FormField id="prod-desc" label="Description">
                  <input
                    id="prod-desc"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Optional product specifications"
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  />
                </FormField>
              </div>

              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={submitting}
                  aria-busy={submitting}
                  className="touch-target w-full rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
                  style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                >
                  {submitting ? "Creating..." : "Create Product"}
                </button>
              </div>
            </form>
          </section>
        )}

        {loading ? (
          <SkeletonTable rows={6} cols={6} />
        ) : error ? (
          <ErrorState message={error.message} requestId={error.requestId} onRetry={loadProducts} />
        ) : products.length === 0 ? (
          <EmptyState
            title="No products found"
            description="No catalog items matched your query. Try clearing the search filter or add a new SKU."
            actionLabel={query ? "Reset Search" : undefined}
            onAction={query ? () => setQuery("") : undefined}
          />
        ) : (
          <section aria-label="Products Table" className="card-surface overflow-hidden p-5">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                    <th scope="col" className="py-2.5 pr-4">SKU</th>
                    <th scope="col" className="py-2.5 pr-4">Name &amp; Notes</th>
                    <th scope="col" className="py-2.5 pr-4">Category</th>
                    <th scope="col" className="py-2.5 pr-4 text-right">Unit Cost</th>
                    <th scope="col" className="py-2.5 pr-4 text-right">Reorder Pt</th>
                    {hasScope("products:write") && (
                      <th scope="col" className="py-2.5 text-right">Actions</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {products.map((p) => (
                    <tr key={p.id} className="border-b border-[var(--border)] last:border-none">
                      <td className="py-3 pr-4 align-top">
                        <span className="font-mono text-xs font-semibold">{p.sku}</span>
                        {p.barcode && (
                          <span className="mt-0.5 block font-mono text-[11px] text-[var(--muted)]">
                            {p.barcode}
                          </span>
                        )}
                      </td>
                      <td className="py-3 pr-4 align-top">
                        <span className="font-medium">{p.name}</span>
                        {p.description && (
                          <SafeHtml
                            html={p.description}
                            className="mt-0.5 text-xs text-[var(--muted)]"
                          />
                        )}
                      </td>
                      <td className="py-3 pr-4 align-top text-xs">{p.category}</td>
                      <td className="py-3 pr-4 align-top text-right tabular-nums">
                        ${p.unit_cost.toFixed(2)}
                      </td>
                      <td className="py-3 pr-4 align-top text-right tabular-nums">{p.reorder_point}</td>
                      {hasScope("products:write") && (
                        <td className="py-3 align-top text-right">
                          <div className="inline-flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEdit(p)}
                              aria-label={`Edit ${p.sku}`}
                              className="touch-target inline-flex items-center justify-center rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold"
                            >
                              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleArchive(p)}
                              aria-label={`Archive ${p.sku}`}
                              className="touch-target inline-flex items-center justify-center rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold"
                              style={{ color: "var(--danger-text)" }}
                            >
                              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>

      {editing && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-product-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div className="card-surface w-full max-w-lg p-6">
            <div className="mb-4 flex items-center justify-between border-b border-[var(--border)] pb-3">
              <h2 id="edit-product-title" className="text-lg font-bold">
                Edit {editing.sku} (v{editing.version})
              </h2>
              <button
                type="button"
                onClick={() => setEditing(null)}
                aria-label="Close edit modal"
                className="touch-target inline-flex items-center justify-center rounded-lg p-2"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="space-y-4">
              <FormField id="edit-prod-name" label="Name" required>
                <input
                  id="edit-prod-name"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                />
              </FormField>
              <FormField id="edit-prod-desc" label="Description">
                <input
                  id="edit-prod-desc"
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                />
              </FormField>
              <div className="grid grid-cols-2 gap-3">
                <FormField id="edit-prod-cost" label="Unit Cost ($)" required>
                  <input
                    id="edit-prod-cost"
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={editCost}
                    onChange={(e) => setEditCost(e.target.value)}
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  />
                </FormField>
                <FormField id="edit-prod-reorder" label="Reorder Point" required>
                  <input
                    id="edit-prod-reorder"
                    type="number"
                    min="0"
                    required
                    value={editReorder}
                    onChange={(e) => setEditReorder(e.target.value)}
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  />
                </FormField>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="touch-target rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editSubmitting}
                  aria-busy={editSubmitting}
                  className="touch-target rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
                  style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                >
                  {editSubmitting ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showImport && (
        <ProductImportModal
          onClose={() => setShowImport(false)}
          onSuccess={() => void loadProducts()}
        />
      )}
    </AppShell>
  );
}
