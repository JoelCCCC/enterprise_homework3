"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Eye, Search, ShoppingCart } from "lucide-react";
import { useAuth } from "./AuthContext";
import { SafeHtml } from "./SafeHtml";
import { EmptyState, ErrorState, FormField, SkeletonGrid } from "./StateViews";
import { useToast } from "./ToastContext";
import { ApiError, apiFetch } from "@/lib/client-api";
import type { StoreListing } from "@/lib/types";

const ListingDetailModal = dynamic(
  () => import("./ListingDetailModal").then((m) => m.ListingDetailModal),
  { ssr: false },
);

export function CatalogBrowser() {
  const router = useRouter();
  const { user, refreshCartCount } = useAuth();
  const { notify } = useToast();

  const [items, setItems] = useState<StoreListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null);

  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [inStockOnly, setInStockOnly] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [selected, setSelected] = useState<StoreListing | null>(null);

  const loadCatalog = useCallback(async () => {
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (query.trim()) qs.set("q", query.trim());
      if (category.trim()) qs.set("category", category.trim());
      if (inStockOnly) qs.set("in_stock", "true");
      const res = await apiFetch<{ items: StoreListing[] }>(`/catalog?${qs.toString()}`);
      setItems(res.items || []);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? { message: err.detail, requestId: err.requestId }
          : { message: "Could not load storefront catalog." },
      );
    } finally {
      setLoading(false);
    }
  }, [query, category, inStockOnly]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadCatalog();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadCatalog]);

  const handleAddToCart = async (listing: StoreListing, quantity = 1) => {
    if (!user) {
      notify("Please sign in to add items to your cart.", "info");
      router.push("/login");
      return;
    }
    setAddingId(listing.id);
    try {
      await apiFetch("/cart/items", {
        method: "POST",
        idempotent: false,
        body: { listing_id: listing.id, quantity },
      });
      await refreshCartCount();
      notify(`Added ${quantity} × ${listing.title} to cart.`, "success");
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Could not add item to cart.", "error");
    } finally {
      setAddingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <section aria-label="Filter Storefront Products" className="card-surface p-5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setLoading(true);
            void loadCatalog();
          }}
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 lg:items-end"
        >
          <FormField id="cat-search" label="Search Catalog">
            <input
              id="cat-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Keyboard, mouse, SKU..."
              className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
            />
          </FormField>

          <FormField id="cat-category" label="Category">
            <select
              id="cat-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
            >
              <option value="">All Categories</option>
              <option value="electronics">Electronics</option>
              <option value="accessories">Accessories</option>
              <option value="general">General</option>
            </select>
          </FormField>

          <label className="touch-target flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--border)] px-3.5 py-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={inStockOnly}
              onChange={(e) => setInStockOnly(e.target.checked)}
              className="h-5 w-5 accent-[var(--accent-bg)]"
            />
            <span>In stock only</span>
          </label>

          <button
            type="submit"
            className="touch-target inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold"
            style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            Filter Catalog
          </button>
        </form>
      </section>

      {loading ? (
        <SkeletonGrid count={6} />
      ) : error ? (
        <ErrorState message={error.message} requestId={error.requestId} onRetry={loadCatalog} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No products match your filter"
          description="Try clearing your search or category filter to browse all available items."
          actionLabel="Show All Products"
          onAction={() => {
            setQuery("");
            setCategory("");
            setInStockOnly(false);
          }}
        />
      ) : (
        <section aria-label="Product Listings" className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <article key={item.id} className="card-surface flex flex-col justify-between overflow-hidden">
              <div>
                <div className="relative">
                  <Image
                    src="/images/product-placeholder.webp"
                    alt={item.title}
                    width={480}
                    height={360}
                    loading="lazy"
                    sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                    className="h-48 w-full object-cover"
                  />
                  <span
                    className="absolute right-3 top-3 rounded-full px-2.5 py-1 text-xs font-bold shadow"
                    style={{
                      backgroundColor: item.in_stock ? "var(--ok-soft)" : "var(--danger-soft)",
                      color: item.in_stock ? "var(--ok-text)" : "var(--danger-text)",
                    }}
                  >
                    {item.in_stock ? `${item.cached_available} in stock` : "Out of stock"}
                  </span>
                </div>

                <div className="p-5">
                  <div className="flex items-center justify-between text-xs text-[var(--muted)]">
                    <span className="font-mono">{item.sku}</span>
                    <span className="capitalize">{item.category}</span>
                  </div>
                  <h2 className="mt-1.5 text-base font-bold">{item.title}</h2>
                  {item.description && (
                    <SafeHtml
                      html={item.description}
                      className="mt-1.5 line-clamp-2 text-xs text-[var(--muted)]"
                    />
                  )}
                  <div className="mt-3 flex items-baseline gap-2">
                    <span className="text-lg font-bold tabular-nums">${item.price.toFixed(2)}</span>
                    {item.compare_at_price && item.compare_at_price > item.price && (
                      <span className="text-xs text-[var(--muted)] line-through">
                        ${item.compare_at_price.toFixed(2)}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex gap-2 border-t border-[var(--border)] p-4">
                <button
                  type="button"
                  onClick={() => setSelected(item)}
                  className="touch-target inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] px-3.5 py-2 text-xs font-semibold"
                >
                  <Eye className="h-4 w-4" aria-hidden="true" />
                  Details
                </button>
                <button
                  type="button"
                  disabled={!item.in_stock || addingId === item.id}
                  aria-busy={addingId === item.id}
                  onClick={() => void handleAddToCart(item, 1)}
                  className="touch-target flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-50"
                  style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                >
                  <ShoppingCart className="h-4 w-4" aria-hidden="true" />
                  {addingId === item.id ? "Adding..." : item.in_stock ? "Add to Cart" : "Out of Stock"}
                </button>
              </div>
            </article>
          ))}
        </section>
      )}

      {selected && (
        <ListingDetailModal
          listing={selected}
          onClose={() => setSelected(null)}
          onAddToCart={handleAddToCart}
          adding={addingId === selected.id}
        />
      )}
    </div>
  );
}
