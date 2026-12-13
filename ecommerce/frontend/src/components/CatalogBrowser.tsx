"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Check, Eye, Search, ShoppingCart, Sparkles } from "lucide-react";
import { useAuth } from "./AuthContext";
import { SafeHtml } from "./SafeHtml";
import { EmptyState, ErrorState, FormField, SkeletonGrid } from "./StateViews";
import { useToast } from "./ToastContext";
import { ApiError, apiFetch } from "@/lib/client-api";
import type { StoreInfo, StoreListing } from "@/lib/types";

const ListingDetailModal = dynamic(
  () => import("./ListingDetailModal").then((m) => m.ListingDetailModal),
  { ssr: false },
);

export function resolveListingImage(imageUrl?: string): string {
  if (imageUrl && imageUrl.startsWith("/images/")) {
    return imageUrl;
  }
  return "/images/product-placeholder.webp";
}

export function CatalogBrowser() {
  const router = useRouter();
  const { user, refreshCartCount } = useAuth();
  const { notify } = useToast();

  const [items, setItems] = useState<StoreListing[]>([]);
  const [categories, setCategories] = useState<string[]>([
    "electronics",
    "displays",
    "audio",
    "workspace",
    "accessories",
  ]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null);

  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState("newest");
  const [inStockOnly, setInStockOnly] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [recentlyAddedId, setRecentlyAddedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<StoreListing | null>(null);

  useEffect(() => {
    apiFetch<StoreInfo>("/store")
      .then((info) => {
        if (info.categories && info.categories.length > 0) {
          setCategories(info.categories);
        }
      })
      .catch(() => null);
  }, []);

  const loadCatalog = useCallback(async () => {
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (query.trim()) qs.set("q", query.trim());
      if (category.trim()) qs.set("category", category.trim());
      if (inStockOnly) qs.set("in_stock", "true");
      if (sort && sort !== "newest") qs.set("sort", sort);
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
  }, [query, category, inStockOnly, sort]);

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
      setRecentlyAddedId(listing.id);
      setTimeout(() => setRecentlyAddedId((prev) => (prev === listing.id ? null : prev)), 1800);
      notify(`Added ${quantity} × ${listing.title} to cart.`, "success");
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Could not add item to cart.", "error");
    } finally {
      setAddingId(null);
    }
  };

  return (
    <div id="catalog-section" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by category">
          <button
            type="button"
            onClick={() => setCategory("")}
            className="touch-target rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors"
            style={
              category === ""
                ? { backgroundColor: "var(--accent-bg)", borderColor: "var(--accent-bg)", color: "var(--accent-fg)" }
                : { borderColor: "var(--border)", backgroundColor: "var(--surface)", color: "var(--text)" }
            }
          >
            All Products
          </button>
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className="touch-target rounded-full border px-3.5 py-1.5 text-xs font-semibold capitalize transition-colors"
              style={
                category === cat
                  ? { backgroundColor: "var(--accent-bg)", borderColor: "var(--accent-bg)", color: "var(--accent-fg)" }
                  : { borderColor: "var(--border)", backgroundColor: "var(--surface)", color: "var(--text)" }
              }
            >
              {cat}
            </button>
          ))}
        </div>

        <p className="text-xs font-medium text-[var(--muted)]">
          Showing <strong className="text-[var(--text)]">{items.length}</strong> product{items.length === 1 ? "" : "s"}
        </p>
      </div>

      <section aria-label="Search and Sort Storefront Products" className="card-surface p-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setLoading(true);
            void loadCatalog();
          }}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end"
        >
          <FormField id="cat-search" label="Search Products">
            <input
              id="cat-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Keyboard, 4K monitor, dock, SKU..."
              className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
            />
          </FormField>

          <FormField id="cat-sort" label="Sort By">
            <select
              id="cat-sort"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
            >
              <option value="newest">Featured / Newest</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="title_asc">Name: A to Z</option>
              <option value="stock_desc">Availability: Most in Stock</option>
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
            Search Catalog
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
          description="Try clearing your search or category filter to browse all available gear."
          actionLabel="Show All Products"
          onAction={() => {
            setQuery("");
            setCategory("");
            setSort("newest");
            setInStockOnly(false);
          }}
        />
      ) : (
        <section aria-label="Product Listings" className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {items.map((item) => {
            const savingsPct =
              item.compare_at_price && item.compare_at_price > item.price
                ? Math.round(((item.compare_at_price - item.price) / item.compare_at_price) * 100)
                : 0;
            const isLowStock = item.in_stock && (item.low_stock_alert || item.cached_available <= 10);
            const justAdded = recentlyAddedId === item.id;

            return (
              <article
                key={item.id}
                className="card-surface flex flex-col justify-between overflow-hidden transition-shadow hover:shadow-md"
              >
                <div>
                  <button
                    type="button"
                    onClick={() => setSelected(item)}
                    className="relative block w-full text-left"
                    aria-label={`Inspect ${item.title}`}
                  >
                    <Image
                      src={resolveListingImage(item.image_url)}
                      alt={item.title}
                      width={480}
                      height={360}
                      loading="lazy"
                      sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
                      className="h-44 w-full object-cover"
                    />
                    {savingsPct > 0 && (
                      <span
                        className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold shadow"
                        style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                      >
                        <Sparkles className="h-3 w-3" aria-hidden="true" />
                        SAVE {savingsPct}%
                      </span>
                    )}
                    <span
                      className="absolute right-3 top-3 rounded-full px-2.5 py-0.5 text-[11px] font-bold shadow"
                      style={{
                        backgroundColor: !item.in_stock
                          ? "var(--danger-soft)"
                          : isLowStock
                            ? "var(--warn-soft)"
                            : "var(--ok-soft)",
                        color: !item.in_stock
                          ? "var(--danger-text)"
                          : isLowStock
                            ? "var(--warn-text)"
                            : "var(--ok-text)",
                      }}
                    >
                      {!item.in_stock
                        ? "Out of stock"
                        : isLowStock
                          ? `Only ${item.cached_available} left`
                          : `${item.cached_available} in stock`}
                    </span>
                  </button>

                  <div className="p-4">
                    <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
                      <span className="font-mono">{item.sku}</span>
                      <span className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 font-medium capitalize">
                        {item.category}
                      </span>
                    </div>
                    <h2 className="mt-1.5 text-sm font-bold leading-snug">{item.title}</h2>
                    {item.description && (
                      <SafeHtml
                        html={item.description}
                        className="mt-1 line-clamp-2 text-xs text-[var(--muted)]"
                      />
                    )}
                    <div className="mt-3 flex items-baseline gap-2">
                      <span className="text-lg font-bold tabular-nums">${item.price.toFixed(2)}</span>
                      {item.compare_at_price && item.compare_at_price > item.price && (
                        <span className="text-xs text-[var(--muted)] line-through tabular-nums">
                          ${item.compare_at_price.toFixed(2)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex gap-2 border-t border-[var(--border)] p-3.5">
                  <button
                    type="button"
                    onClick={() => setSelected(item)}
                    className="touch-target inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold hover:bg-[var(--surface-muted)]"
                  >
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    Details
                  </button>
                  <button
                    type="button"
                    disabled={!item.in_stock || addingId === item.id}
                    aria-busy={addingId === item.id}
                    onClick={() => void handleAddToCart(item, 1)}
                    className="touch-target flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-50"
                    style={
                      justAdded
                        ? { backgroundColor: "var(--ok-soft)", color: "var(--ok-text)" }
                        : { backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }
                    }
                  >
                    {justAdded ? (
                      <>
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        Added!
                      </>
                    ) : (
                      <>
                        <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                        {addingId === item.id ? "Adding..." : item.in_stock ? "Add to Cart" : "Out of Stock"}
                      </>
                    )}
                  </button>
                </div>
              </article>
            );
          })}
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
