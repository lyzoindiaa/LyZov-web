import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { useSearchParams, useParams, useNavigate, Link } from "react-router-dom";
import { SlidersHorizontal, X, ChevronRight } from "lucide-react";
import ProductGrid from "../components/product/ProductGrid";
import FilterSidebar from "../components/product/FilterSidebar";
import { productService } from "../services/productService";
import { categoryService } from "../services/categoryService";
import SEO from "../components/common/SEO";

const sortOptions = [
  { label: "Recommended", value: "popular" },
  { label: "Newest Arrivals", value: "newest" },
  { label: "Price: Low to High", value: "price-asc" },
  { label: "Price: High to Low", value: "price-desc" },
  { label: "Top Rated", value: "rating-desc" },
];

const formatSlugLabel = (raw) =>
  String(raw || "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());

const getEffectivePrice = (p) =>
  Number(p?.discountPrice) > 0 ? Number(p.discountPrice) : Number(p?.price) || 0;

const ShopPage = () => {
  const { slug: routeCategorySlug } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [meta, setMeta] = useState({ page: 1, totalPages: 1, total: 0 });
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const loadMoreRef = useRef(null);
  const loadingMoreRef = useRef(false);

  const searchFilters = Object.fromEntries(searchParams.entries());
  const activeCategorySlug = routeCategorySlug || searchFilters.category || "";
  const filters = useMemo(
    () => ({
      ...searchFilters,
      ...(activeCategorySlug ? { category: activeCategorySlug } : {}),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searchParams.toString(), activeCategorySlug]
  );
  const filtersKey = useMemo(
    () => `${activeCategorySlug}::${searchParams.toString()}`,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeCategorySlug, searchParams.toString()]
  );

  const hasClientPriceRule = Boolean(
    filters.minPrice ||
      filters.maxPrice ||
      filters.sort === "price-asc" ||
      filters.sort === "price-desc"
  );

  useEffect(() => {
    categoryService
      .getCategories()
      .then((res) => setCategories(res?.data || []))
      .catch(() => {});
  }, []);

  const activeCategory = useMemo(() => {
    if (!activeCategorySlug) return null;
    const norm = activeCategorySlug.toLowerCase();
    return (
      categories.find(
        (c) => String(c.slug || "").toLowerCase() === norm || String(c._id) === activeCategorySlug
      ) || null
    );
  }, [categories, activeCategorySlug]);

  const subcategories = useMemo(() => {
    if (!activeCategory) return [];
    return categories.filter((c) => {
      const parentId = c.parent?._id ? String(c.parent._id) : c.parent ? String(c.parent) : "";
      return parentId === String(activeCategory._id);
    });
  }, [categories, activeCategory]);

  const applyEffectivePriceFilterAndSort = useCallback(
    (rawList) => {
      let list = [...(rawList || [])];
      const hasMin = filters.minPrice !== undefined && filters.minPrice !== "";
      const hasMax = filters.maxPrice !== undefined && filters.maxPrice !== "";
      const minVal = hasMin ? Number(filters.minPrice) : null;
      const maxVal = hasMax ? Number(filters.maxPrice) : null;

      if (minVal !== null && !Number.isNaN(minVal)) {
        list = list.filter((p) => getEffectivePrice(p) >= minVal);
      }
      if (maxVal !== null && !Number.isNaN(maxVal)) {
        list = list.filter((p) => getEffectivePrice(p) <= maxVal);
      }

      if (filters.sort === "price-asc") {
        list.sort((a, b) => getEffectivePrice(a) - getEffectivePrice(b));
      } else if (filters.sort === "price-desc") {
        list.sort((a, b) => getEffectivePrice(b) - getEffectivePrice(a));
      }

      return list;
    },
    [filters.minPrice, filters.maxPrice, filters.sort]
  );

  const fetchProducts = useCallback(async () => {
    setIsLoading(true);
    loadingMoreRef.current = false;
    try {
      const queryFilters = { ...filters };
      delete queryFilters.page;

      // Omit minPrice/maxPrice from server query when client selling-price filter is active
      // so discounted products (where discountPrice <= maxPrice < MRP) are never dropped
      if (hasClientPriceRule) {
        delete queryFilters.minPrice;
        delete queryFilters.maxPrice;
        const res = await productService.getProducts({ ...queryFilters, page: 1, limit: 200 });
        const filtered = applyEffectivePriceFilterAndSort(res.data || []);
        setProducts(filtered);
        setMeta({ page: 1, totalPages: 1, total: filtered.length });
      } else {
        const res = await productService.getProducts({ ...queryFilters, page: 1, limit: 12 });
        setProducts(res.data || []);
        setMeta(res.meta || { page: 1, totalPages: 1, total: res.data?.length || 0 });
      }
    } catch {
      setProducts([]);
      setMeta({ page: 1, totalPages: 1, total: 0 });
    } finally {
      setIsLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersKey]);

  useEffect(() => {
    fetchProducts();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [fetchProducts]);

  const loadMoreProducts = useCallback(async () => {
    if (hasClientPriceRule || loadingMoreRef.current || meta.page >= meta.totalPages) return;

    loadingMoreRef.current = true;
    setIsLoadingMore(true);
    try {
      const queryFilters = { ...filters };
      delete queryFilters.page;
      const res = await productService.getProducts({
        ...queryFilters,
        page: meta.page + 1,
        limit: 12,
      });
      setProducts((currentProducts) => [...currentProducts, ...(res.data || [])]);
      setMeta(res.meta || { ...meta, page: meta.page + 1 });
    } finally {
      loadingMoreRef.current = false;
      setIsLoadingMore(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersKey, meta, hasClientPriceRule]);

  useEffect(() => {
    const sentinel = loadMoreRef.current;
    if (!sentinel || isLoading || hasClientPriceRule || meta.page >= meta.totalPages) return undefined;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) loadMoreProducts();
      },
      { rootMargin: "320px 0px" }
    );
    observer.observe(sentinel);

    return () => observer.disconnect();
  }, [isLoading, loadMoreProducts, meta.page, meta.totalPages, hasClientPriceRule]);

  const updateFilters = (updates) => {
    const next = { ...searchFilters, ...updates };
    delete next.page;
    const nextCategory = Object.prototype.hasOwnProperty.call(updates, "category")
      ? updates.category
      : activeCategorySlug;
    delete next.category;

    const params = new URLSearchParams();
    Object.keys(next).forEach((key) => {
      if (next[key] !== undefined && next[key] !== "") {
        params.set(key, next[key]);
      }
    });
    const qs = params.toString();

    if (nextCategory) {
      navigate(`/category/${encodeURIComponent(nextCategory)}${qs ? `?${qs}` : ""}`);
    } else if (routeCategorySlug) {
      navigate(`/shop${qs ? `?${qs}` : ""}`);
    } else {
      setSearchParams(params);
    }
  };

  const clearFilters = () => {
    if (routeCategorySlug) {
      navigate("/shop");
    } else {
      setSearchParams({});
    }
  };

  const brandParam = searchParams.get("brand");
  const searchParam = searchParams.get("search");
  const minPriceParam = searchParams.get("minPrice");
  const maxPriceParam = searchParams.get("maxPrice");
  const minRatingParam = searchParams.get("minRating");

  const priceChipLabel = useMemo(() => {
    if (minPriceParam && maxPriceParam) return `₹${minPriceParam} – ₹${maxPriceParam}`;
    if (maxPriceParam) return `Under ₹${maxPriceParam}`;
    if (minPriceParam) return `₹${minPriceParam}+`;
    return "";
  }, [minPriceParam, maxPriceParam]);

  const categoryName =
    activeCategory?.name || (activeCategorySlug ? formatSlugLabel(activeCategorySlug) : "");
  const canonicalCategorySlug = activeCategory?.slug || activeCategorySlug;

  let pageTitle = "Shop All Products — Quality-Checked Goods | LyZov";
  let headingTitle = "All Products";
  if (categoryName) {
    headingTitle = priceChipLabel ? `${categoryName} (${priceChipLabel})` : categoryName;
    pageTitle = `${headingTitle} — Buy Online in India | LyZov`;
  } else if (brandParam) {
    const brandName = formatSlugLabel(brandParam);
    headingTitle = `${brandName} Collection`;
    pageTitle = `${brandName} Collection — Shop | LyZov`;
  } else if (searchParam) {
    headingTitle = `Results for "${searchParam}"`;
    pageTitle = `Results for "${searchParam}" — Shop | LyZov`;
  } else if (priceChipLabel) {
    headingTitle = `Products ${priceChipLabel}`;
    pageTitle = `Products ${priceChipLabel} — Shop | LyZov`;
  }

  const pageDescription = activeCategory?.description
    ? activeCategory.description
    : categoryName
      ? `Shop curated, quality-checked ${categoryName} products online on LyZov. Enjoy transparent pricing, secure UPI checkout, and safe Pan-India delivery.`
      : `Explore ${headingTitle} on LyZov. Discover curated, quality-checked products with direct pricing and safe Pan-India delivery.`;

  const origin = typeof window !== "undefined" ? window.location.origin : "https://www.lyzov.com";
  const canonicalUrl = canonicalCategorySlug
    ? `${origin}/category/${encodeURIComponent(canonicalCategorySlug)}`
    : `${origin}/shop`;

  const hasAnyActiveFilter = Boolean(
    activeCategorySlug ||
      filters.search ||
      filters.minPrice ||
      filters.maxPrice ||
      filters.minRating ||
      filters.brand
  );

  const hasNonCanonicalParams = Boolean(
    filters.search || filters.minPrice || filters.maxPrice || filters.minRating || filters.sort || filters.brand
  );

  const collectionSchema = useMemo(
    () => ({
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "CollectionPage",
          "@id": `${canonicalUrl}#collection`,
          name: headingTitle,
          description: pageDescription,
          url: canonicalUrl,
          mainEntity: {
            "@type": "ItemList",
            numberOfItems: meta.total || products.length,
            itemListElement: products.slice(0, 12).map((prod, idx) => ({
              "@type": "ListItem",
              position: idx + 1,
              url: `${origin}/product/${encodeURIComponent(prod.slug || prod._id)}`,
              name: prod.title || prod.name,
            })),
          },
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "Home", item: `${origin}/` },
            { "@type": "ListItem", position: 2, name: "Shop", item: `${origin}/shop` },
            ...(categoryName
              ? [{ "@type": "ListItem", position: 3, name: categoryName, item: canonicalUrl }]
              : []),
          ],
        },
      ],
    }),
    [canonicalUrl, headingTitle, pageDescription, meta.total, products, origin, categoryName]
  );

  return (
    <div className="min-h-screen bg-[#F4F4F6] dark:bg-[#0D0E11] text-slate-900 dark:text-slate-100 py-5 sm:py-7">
      <SEO
        title={pageTitle}
        description={pageDescription}
        canonicalUrl={canonicalUrl}
        noIndex={hasNonCanonicalParams}
        schema={collectionSchema}
      />

      <div className="max-w-6xl mx-auto px-4 sm:px-5 space-y-4">
        {/* Breadcrumbs */}
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400"
        >
          <Link to="/" className="hover:text-amber-600 no-underline text-inherit transition-colors">
            Home
          </Link>
          <ChevronRight size={12} />
          {categoryName ? (
            <>
              <Link to="/shop" className="hover:text-amber-600 no-underline text-inherit transition-colors">
                Shop
              </Link>
              {Array.isArray(activeCategory?.ancestors) &&
                activeCategory.ancestors.map((anc) => (
                  <span key={anc._id} className="inline-flex items-center gap-1.5">
                    <ChevronRight size={12} />
                    <Link
                      to={`/category/${encodeURIComponent(anc.slug)}`}
                      className="hover:text-amber-600 no-underline text-inherit transition-colors"
                    >
                      {anc.name}
                    </Link>
                  </span>
                ))}
              <ChevronRight size={12} />
              <span className="font-semibold text-slate-900 dark:text-slate-100">{categoryName}</span>
            </>
          ) : (
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {priceChipLabel ? `Shop (${priceChipLabel})` : "Shop"}
            </span>
          )}
        </nav>

        {/* Subcategory Pills */}
        {subcategories.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {subcategories.map((sub) => (
              <Link
                key={sub._id}
                to={`/category/${encodeURIComponent(sub.slug || sub._id)}`}
                className="rounded-full border border-slate-200 dark:border-neutral-800 bg-white dark:bg-[#15171C] px-3.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-amber-500 no-underline transition-colors"
              >
                {sub.name}
              </Link>
            ))}
          </div>
        )}

        {/* Main Split Layout: Sticky Filter Sidebar + v5 Clean Bento Catalog Card */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[240px_1fr] items-start">
          <div className="hidden lg:block sticky top-28">
            <FilterSidebar filters={filters} onChange={updateFilters} onClear={clearFilters} />
          </div>

          {/* Mobile Filter Drawer */}
          {isFilterOpen && (
            <div className="fixed inset-0 z-[95] lg:hidden">
              <div
                className="absolute inset-0 bg-black/60 backdrop-blur-sm"
                onClick={() => setIsFilterOpen(false)}
              />
              <div className="absolute left-0 top-0 h-full w-full max-w-xs overflow-y-auto p-4 bg-[#F4F4F6] dark:bg-[#0D0E11] border-r border-slate-200 dark:border-neutral-800">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-sm font-bold">Filter Products</span>
                  <button
                    type="button"
                    onClick={() => setIsFilterOpen(false)}
                    className="btn-icon"
                    aria-label="Close filters"
                  >
                    <X size={18} />
                  </button>
                </div>
                <FilterSidebar
                  filters={filters}
                  onChange={(f) => {
                    updateFilters(f);
                    setIsFilterOpen(false);
                  }}
                  onClear={() => {
                    clearFilters();
                    setIsFilterOpen(false);
                  }}
                />
              </div>
            </div>
          )}

          {/* Right Bento Container */}
          <div
            id="shop-products-grid"
            className="bg-white dark:bg-[#15171C] border border-slate-200/70 dark:border-neutral-800 rounded-2xl p-4 sm:p-5 shadow-xs"
          >
            {/* Header + Sort Row */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 mb-4 border-b border-slate-100 dark:border-neutral-800">
              <div>
                <h1 className="text-base sm:text-xl font-extrabold text-slate-900 dark:text-slate-100 m-0">
                  {headingTitle}
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {isLoading
                    ? "Loading products..."
                    : `Showing ${products.length} of ${meta.total} curated items`}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsFilterOpen(true)}
                  className="lg:hidden inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-900 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
                >
                  <SlidersHorizontal size={13} className="text-amber-500" />
                  <span>Filters</span>
                </button>

                <select
                  value={filters.sort || "popular"}
                  onChange={(e) => updateFilters({ sort: e.target.value })}
                  aria-label="Sort products"
                  className="rounded-xl border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-900 text-slate-800 dark:text-slate-100 px-3 py-1.5 text-xs font-semibold outline-none cursor-pointer"
                >
                  {sortOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Applied Filter Chips */}
            {hasAnyActiveFilter && (
              <div className="flex flex-wrap items-center gap-2 mb-4">
                {activeCategorySlug && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-400 px-3 py-1 text-xs font-bold">
                    {categoryName || "Category"}
                    <button
                      type="button"
                      onClick={() => updateFilters({ category: undefined })}
                      aria-label="Remove category filter"
                      className="bg-transparent border-none cursor-pointer p-0 text-inherit flex items-center"
                    >
                      <X size={12} />
                    </button>
                  </span>
                )}

                {filters.search && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-400 px-3 py-1 text-xs font-bold">
                    &ldquo;{filters.search}&rdquo;
                    <button
                      type="button"
                      onClick={() => updateFilters({ search: undefined })}
                      aria-label="Remove search filter"
                      className="bg-transparent border-none cursor-pointer p-0 text-inherit flex items-center"
                    >
                      <X size={12} />
                    </button>
                  </span>
                )}

                {priceChipLabel && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500 text-slate-950 px-3 py-1 text-xs font-bold">
                    {priceChipLabel}
                    <button
                      type="button"
                      onClick={() => updateFilters({ minPrice: undefined, maxPrice: undefined })}
                      aria-label="Remove price filter"
                      className="bg-transparent border-none cursor-pointer p-0 text-slate-950 flex items-center"
                    >
                      <X size={12} />
                    </button>
                  </span>
                )}

                {minRatingParam && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-400 px-3 py-1 text-xs font-bold">
                    {minRatingParam}★ &amp; above
                    <button
                      type="button"
                      onClick={() => updateFilters({ minRating: undefined })}
                      aria-label="Remove rating filter"
                      className="bg-transparent border-none cursor-pointer p-0 text-inherit flex items-center"
                    >
                      <X size={12} />
                    </button>
                  </span>
                )}

                {brandParam && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-400 px-3 py-1 text-xs font-bold">
                    {formatSlugLabel(brandParam)}
                    <button
                      type="button"
                      onClick={() => updateFilters({ brand: undefined })}
                      aria-label="Remove brand filter"
                      className="bg-transparent border-none cursor-pointer p-0 text-inherit flex items-center"
                    >
                      <X size={12} />
                    </button>
                  </span>
                )}

                <button
                  type="button"
                  onClick={clearFilters}
                  className="text-xs font-bold text-amber-600 dark:text-amber-400 hover:underline bg-transparent border-none cursor-pointer px-1"
                >
                  Clear All
                </button>
              </div>
            )}

            <ProductGrid
              products={products}
              isLoading={isLoading}
              emptyMessage="No products match your selected filters"
              hasSidebar={true}
            />

            <div ref={loadMoreRef} style={{ minHeight: "1px", marginTop: "1.5rem" }} aria-hidden="true" />
            {isLoadingMore && (
              <div className="flex items-center justify-center gap-2 py-4 text-slate-500 text-xs font-semibold">
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping" />
                Loading more products...
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ShopPage;
