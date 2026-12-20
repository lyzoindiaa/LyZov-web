import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { useSearchParams, useNavigate, Link } from "react-router-dom";
import {
  ChevronLeft,
  ChevronRight,
  ShoppingBag,
  Sparkles,
  Cpu,
  Dumbbell,
  Percent,
} from "lucide-react";
import CollectionHero from "../components/layout/CollectionHero";
import ProductGrid from "../components/product/ProductGrid";
import LazyImage from "../components/common/LazyImage";
import { productService } from "../services/productService";
import { categoryService } from "../services/categoryService";
import { formatCurrency } from "../utils/formatters";
import SEO from "../components/common/SEO";
import FaqSection from "../components/common/FaqSection";
import { STORE_FAQS, buildFaqJsonLd } from "../data/faqData";
import { useHoverImageCycle } from "../hooks/useHoverImageCycle";

const DealRailCard = ({ prod, timerSlot }) => {
  const images = useMemo(
    () => (prod.images || []).map((img) => img?.url).filter(Boolean),
    [prod.images]
  );
  const {
    currentIndex,
    currentImage,
    isHovered,
    hasMultiple,
    onMouseEnter,
    onMouseLeave,
  } = useHoverImageCycle(images, 2000);

  const price = getEffectivePrice(prod);
  const disc =
    prod.discountPrice > 0 && prod.price > 0
      ? Math.round(((prod.price - prod.discountPrice) / prod.price) * 100)
      : 0;
  const rating = Number(prod.ratingsAverage ?? prod.rating ?? 0);
  const reviews = Number(prod.ratingsCount ?? prod.ratingsQuantity ?? prod.reviewCount ?? 0);

  return (
    <Link
      to={`/product/${prod.slug || prod._id}`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className="w-[152px] sm:w-[192px] shrink-0 rounded-xl border border-slate-200/90 dark:border-purple-900/40 bg-white dark:bg-[#161224] p-2.5 sm:p-3 flex flex-col justify-between no-underline hover:border-[#5B2D90]/50 hover:shadow-md transition-all"
    >
      <div>
        <div className="sm:hidden mb-1.5">
          {timerSlot}
        </div>

        <div className="relative aspect-square w-full rounded-lg overflow-hidden bg-slate-50 dark:bg-[#0D0B14] mb-2.5">
          <LazyImage
            src={currentImage}
            alt={prod.images?.[currentIndex]?.altText || prod.title || prod.name}
            aspectRatio="1/1"
            objectFit="cover"
            fallbackComponent={
              <div className="w-full h-full flex items-center justify-center">
                <ShoppingBag size={24} className="text-[#5B2D90] opacity-50" />
              </div>
            }
          />
          {hasMultiple && isHovered && (
            <div className="absolute bottom-1.5 left-1/2 -translate-x-1/2 flex gap-1 z-10">
              {images.map((_, idx) => (
                <span
                  key={idx}
                  className={`w-1.5 h-1.5 rounded-full ${
                    idx === currentIndex ? "bg-[#5B2D90]" : "bg-white/75"
                  }`}
                />
              ))}
            </div>
          )}
        </div>

        <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-100 line-clamp-2 leading-snug min-h-[2.4em]">
          {prod.title || prod.name}
        </h3>
      </div>

      <div className="mt-2 space-y-1">
        <div className="flex items-baseline gap-1.5 flex-wrap">
          <span className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white tabular-nums">
            {formatCurrency(price)}
          </span>
          {disc > 0 && (
            <span className="text-[10px] sm:text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
              {disc}% OFF
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400">
          {rating > 0 ? (
            <>
              <span className="text-amber-500">★</span>
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                {rating.toFixed(1)}
              </span>
              {reviews > 0 && <span>({reviews})</span>}
            </>
          ) : (
            <span className="text-slate-400 dark:text-slate-500">No reviews yet</span>
          )}
        </div>
      </div>
    </Link>
  );
};

const CategoryHighlightCard = ({ cat }) => {
  const { currentImage, onMouseEnter, onMouseLeave } = useHoverImageCycle(cat.images || [], 2000);

  return (
    <Link
      to={cat.to}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className="group flex items-center justify-between gap-3 p-4 rounded-xl border border-slate-200/90 dark:border-purple-900/40 bg-white dark:bg-[#161224] hover:border-[#5B2D90]/50 hover:shadow-md no-underline transition-all"
    >
      <div className="min-w-0">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-[#5B2D90] dark:group-hover:text-purple-300 transition-colors leading-snug m-0">
          {cat.name}
        </h3>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 m-0">{cat.sub}</p>
      </div>

      <div className="w-16 h-16 rounded-lg overflow-hidden shrink-0 bg-slate-50 dark:bg-[#0D0B14] border border-slate-100 dark:border-purple-900/30 flex items-center justify-center">
        {currentImage ? (
          <img
            src={currentImage}
            alt={cat.name}
            loading="lazy"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
          />
        ) : (
          <ShoppingBag size={22} className="text-[#5B2D90] opacity-50" />
        )}
      </div>
    </Link>
  );
};

const getSecondsUntilMidnight = () => {
  const now = new Date();
  const midnight = new Date(now);
  midnight.setHours(23, 59, 59, 999);
  return Math.max(3600, Math.floor((midnight.getTime() - now.getTime()) / 1000));
};

const formatDealTimer = (sec) => {
  const h = String(Math.floor(sec / 3600)).padStart(2, "0");
  const m = String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${h}h : ${m}m : ${s}s`;
};

const getEffectivePrice = (p) =>
  Number(p?.discountPrice) > 0 ? Number(p.discountPrice) : Number(p?.price) || 0;

const DealsCountdownBadge = ({ prefix = "", className = "" }) => {
  const [sec, setSec] = useState(getSecondsUntilMidnight);

  useEffect(() => {
    const id = setInterval(() => {
      setSec((prev) => (prev > 0 ? prev - 1 : getSecondsUntilMidnight()));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <span className={className}>
      {prefix}{formatDealTimer(sec)}
    </span>
  );
};

const LandingPage = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const [products, setProducts] = useState([]);
  const [dealsPool, setDealsPool] = useState([]);
  const [categories, setCategories] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [meta, setMeta] = useState({ page: 1, totalPages: 1, total: 0 });

  const dealsRailRef = useRef(null);
  const loadMoreRef = useRef(null);
  const loadingMoreRef = useRef(false);

  // Forward legacy filter queries on / to /shop so the Product page applies them cleanly
  useEffect(() => {
    const hasFilterQuery =
      searchParams.get("search") ||
      searchParams.get("category") ||
      searchParams.get("maxPrice") ||
      searchParams.get("minPrice") ||
      searchParams.get("minRating") ||
      searchParams.get("brand");
    if (hasFilterQuery) {
      navigate(`/shop?${searchParams.toString()}`, { replace: true });
    }
  }, [searchParams, navigate]);

  // Fetch categories & initial popular products (single request feeds both deals rail & trending grid)
  useEffect(() => {
    categoryService
      .getCategories()
      .then((res) => setCategories(res?.data || []))
      .catch(() => {});
  }, []);

  const fetchProducts = useCallback(async () => {
    setIsLoading(true);
    loadingMoreRef.current = false;
    try {
      const res = await productService.getProducts({
        sort: "popular",
        page: 1,
        limit: 24,
      });
      const list = res?.data || [];
      setDealsPool(list);
      setProducts(list.slice(0, 12));
      setMeta({
        page: 1,
        limit: 12,
        total: res?.meta?.total || list.length,
        totalPages: Math.ceil((res?.meta?.total || list.length) / 12) || 1,
      });
    } catch {
      setDealsPool([]);
      setProducts([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchProducts();
  }, [fetchProducts]);

  const loadMoreProducts = useCallback(async () => {
    if (loadingMoreRef.current || meta.page >= meta.totalPages) return;
    loadingMoreRef.current = true;
    setIsLoadingMore(true);
    try {
      const res = await productService.getProducts({
        sort: "popular",
        page: meta.page + 1,
        limit: 12,
      });
      setProducts((curr) => [...curr, ...(res.data || [])]);
      setMeta(res.meta || { ...meta, page: meta.page + 1 });
    } finally {
      loadingMoreRef.current = false;
      setIsLoadingMore(false);
    }
  }, [meta]);

  useEffect(() => {
    const sentinel = loadMoreRef.current;
    if (!sentinel || isLoading || meta.page >= meta.totalPages) return undefined;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) loadMoreProducts();
      },
      { rootMargin: "320px 0px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [isLoading, loadMoreProducts, meta.page, meta.totalPages]);

  // Top Deals of the Day sorted by highest discount %
  const dealProducts = useMemo(() => {
    const pool = dealsPool.length > 0 ? dealsPool : products;
    return [...pool]
      .sort((a, b) => {
        const dA = a.discountPrice > 0 && a.price > 0 ? (a.price - a.discountPrice) / a.price : 0;
        const dB = b.discountPrice > 0 && b.price > 0 ? (b.price - b.discountPrice) / b.price : 0;
        return dB - dA;
      })
      .slice(0, 10);
  }, [dealsPool, products]);

  // Build 4 "Shop by Category" cards dynamically from real DB categories & product thumbnails
  const shopByCategories = useMemo(() => {
    const pool = dealsPool.length > 0 ? dealsPool : products;

    const findCat = (keywords) =>
      categories.find((c) => {
        const text = `${c.slug || ""} ${c.name || ""}`.toLowerCase();
        return keywords.some((kw) => text.includes(kw));
      });

    const findThumbs = (keywords, catDoc) => {
      const matchedUrls = pool
        .filter((p) => {
          if (
            catDoc &&
            (String(p.category?._id || p.category) === String(catDoc._id) ||
              p.category?.slug === catDoc.slug)
          ) {
            return Boolean(p.images?.[0]?.url);
          }
          const hay = `${p.title || ""} ${p.category?.name || ""} ${p.category?.slug || ""}`.toLowerCase();
          return keywords.some((kw) => hay.includes(kw)) && Boolean(p.images?.[0]?.url);
        })
        .map((p) => p.images[0].url);

      const unique = [...new Set(matchedUrls)].slice(0, 4);
      if (unique.length > 0) return unique;
      const fallback = pool.find((p) => p.images?.[0]?.url)?.images?.[0]?.url;
      return fallback ? [fallback] : [];
    };

    const specs = [
      {
        key: "idols",
        fallbackName: "God Idols & Puja",
        sub: "Up to 50% Off",
        icon: Sparkles,
        keywords: ["idol", "god", "puja", "temple", "spiritual"],
      },
      {
        key: "fitness",
        fallbackName: "Fitness & Gym",
        sub: "Direct Pricing",
        icon: Dumbbell,
        keywords: ["fitness", "gym", "gripper", "sport"],
      },
      {
        key: "decor",
        fallbackName: "Home & Decor",
        sub: "Daily Essentials",
        icon: ShoppingBag,
        keywords: ["showpiece", "figurine", "decor", "diya", "battery", "car"],
      },
      {
        key: "electronics",
        fallbackName: "Smart Home & Electronics",
        sub: "Top Offers",
        icon: Cpu,
        keywords: ["electronic", "appliance", "mobile", "scale", "gadget"],
      },
    ];

    return specs.map((spec, idx) => {
      const catDoc = findCat(spec.keywords) || categories[idx];
      return {
        key: spec.key,
        name: catDoc?.name || spec.fallbackName,
        sub: spec.sub,
        icon: spec.icon,
        to: catDoc
          ? `/category/${encodeURIComponent(catDoc.slug || catDoc._id)}`
          : `/shop?search=${encodeURIComponent(spec.keywords[0])}`,
        images: findThumbs(spec.keywords, catDoc),
      };
    });
  }, [categories, dealsPool, products]);

  const scrollDeals = (dir) => {
    if (!dealsRailRef.current) return;
    dealsRailRef.current.scrollBy({ left: dir * 380, behavior: "smooth" });
  };

  const homeSchema = useMemo(() => {
    if (typeof window === "undefined") return null;
    const origin = window.location.origin;
    const faqSchema = buildFaqJsonLd(STORE_FAQS);
    return {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "CollectionPage",
          "@id": `${origin}/#storefront`,
          name: "LyZov — India's Trusted Online Shopping Platform",
          description:
            "Discover curated, quality-checked products on LyZov across Spiritual God Idols, Fitness Gear, Electronics, Car & Home Accessories with Pan-India delivery.",
          url: origin,
          mainEntity: {
            "@type": "ItemList",
            numberOfItems: products.length,
            itemListElement: products.slice(0, 12).map((prod, idx) => ({
              "@type": "ListItem",
              position: idx + 1,
              url: `${origin}/product/${encodeURIComponent(prod.slug || prod._id)}`,
              name: prod.title || prod.name,
            })),
          },
        },
        ...(faqSchema ? [faqSchema] : []),
      ],
    };
  }, [products]);

  return (
    <div className="min-h-screen bg-[#FFFFFF] dark:bg-[#0D0B14] text-slate-900 dark:text-slate-100 pb-8">
      <SEO
        title="LyZov — India's Trusted Online Shopping Platform"
        description="Shop curated God idols, fitness gear, electronics & home essentials on LyZov. Enjoy direct pricing, verified quality & fast Pan-India delivery."
        canonicalUrl={typeof window !== "undefined" ? window.location.origin : "https://www.lyzov.com"}
        schema={homeSchema}
      />

      {/* ── 1. Full-Width Clean Hero Banner Carousel ── */}
      <CollectionHero />

      <div className="max-w-7xl mx-auto px-3 sm:px-6 space-y-6 sm:space-y-8 mt-3 sm:mt-5">
        {/* ── 2. Purple Secure Checkout & COD Trust Strip ── */}
        <Link
          to="/shop"
          className="flex items-center justify-between md:justify-center gap-3 px-4 py-2.5 sm:py-3 rounded-lg bg-[#5B2D90] hover:bg-[#4A2376] text-white no-underline shadow-xs transition-colors"
        >
          <span className="text-xs sm:text-sm font-bold tracking-tight md:tracking-normal">
            <span className="md:hidden">100% Secure Payments · COD &amp; Pan-India</span>
            <span className="hidden md:inline">
              100% Secure Payments · Cash on Delivery &amp; Pan-India Shipping
            </span>
          </span>
          <div className="hidden md:flex items-center gap-1.5">
            {["COD", "UPI", "CARDS"].map((badge) => (
              <span
                key={badge}
                className="px-2 py-0.5 rounded bg-white text-[#5B2D90] text-[10px] font-black tracking-wide"
              >
                {badge}
              </span>
            ))}
          </div>
          <ChevronRight size={16} className="md:hidden shrink-0" />
        </Link>

        {/* ── 3. Mobile-Only 2x2 Quick Category Cards (Matches Mobile Screenshot) ── */}
        <div className="grid grid-cols-2 gap-2.5 md:hidden">
          {shopByCategories.slice(0, 3).map((cat) => {
            const Icon = cat.icon;
            return (
              <Link
                key={cat.key}
                to={cat.to}
                className="flex items-center gap-2.5 p-3 rounded-xl bg-white dark:bg-[#161224] border border-slate-200/90 dark:border-purple-900/40 shadow-xs no-underline"
              >
                <span className="w-8 h-8 rounded-lg bg-[#F3EEFA] dark:bg-purple-950/60 text-[#5B2D90] dark:text-purple-300 flex items-center justify-center shrink-0">
                  <Icon size={16} />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900 dark:text-white truncate m-0 leading-tight">
                    {cat.name}
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate m-0 mt-0.5">
                    {cat.sub}
                  </p>
                </div>
              </Link>
            );
          })}
          <Link
            to="/shop?maxPrice=299"
            className="flex items-center gap-2.5 p-3 rounded-xl bg-white dark:bg-[#161224] border border-slate-200/90 dark:border-purple-900/40 shadow-xs no-underline"
          >
            <span className="w-8 h-8 rounded-lg bg-[#F3EEFA] dark:bg-purple-950/60 text-[#5B2D90] dark:text-purple-300 flex items-center justify-center shrink-0">
              <Percent size={16} />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 dark:text-white truncate m-0 leading-tight">
                Top Offers
              </p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate m-0 mt-0.5">
                Under ₹299
              </p>
            </div>
          </Link>
        </div>

        {/* ── 4. Deals of the Day Horizontal Rail ── */}
        <section aria-label="Deals of the Day">
          <div className="flex items-center justify-between gap-2 mb-3.5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white m-0">
                Deals of the Day
              </h2>
              <DealsCountdownBadge
                prefix="Ends in "
                className="hidden sm:inline-flex items-center px-2.5 py-0.5 rounded-md bg-[#FDE8EC] dark:bg-rose-950/60 text-[#B91C1C] dark:text-rose-300 text-[11px] font-bold font-mono tabular-nums"
              />
            </div>
            <Link
              to="/shop?sort=popular"
              className="text-xs font-bold text-[#5B2D90] dark:text-purple-300 hover:underline no-underline shrink-0"
            >
              See All
            </Link>
          </div>

          <div className="relative group">
            <button
              type="button"
              onClick={() => scrollDeals(-1)}
              aria-label="Scroll deals left"
              className="hidden lg:flex absolute -left-3 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full bg-white dark:bg-[#1E1930] border border-slate-200 dark:border-purple-900/50 text-slate-700 dark:text-slate-200 shadow-md items-center justify-center cursor-pointer opacity-90 hover:opacity-100"
            >
              <ChevronLeft size={16} />
            </button>

            <div
              ref={dealsRailRef}
              className="flex gap-3 overflow-x-auto no-scrollbar pb-1 scroll-smooth"
            >
              {isLoading && dealProducts.length === 0
                ? Array.from({ length: 6 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="w-[152px] sm:w-[192px] shrink-0 rounded-xl border border-slate-200/80 dark:border-purple-900/40 bg-white dark:bg-[#161224] p-3 space-y-2.5"
                    >
                      <div className="skeleton aspect-square w-full rounded-lg" />
                      <div className="skeleton h-3 w-4/5 rounded" />
                      <div className="skeleton h-3.5 w-1/2 rounded" />
                    </div>
                  ))
                : dealProducts.map((prod) => (
                    <DealRailCard
                      key={prod._id}
                      prod={prod}
                      timerSlot={
                        <DealsCountdownBadge className="inline-block px-1.5 py-0.5 rounded bg-[#FDE8EC] dark:bg-rose-950/60 text-[#B91C1C] dark:text-rose-300 text-[9px] font-bold font-mono tabular-nums" />
                      }
                    />
                  ))}
            </div>

            <button
              type="button"
              onClick={() => scrollDeals(1)}
              aria-label="Scroll deals right"
              className="hidden lg:flex absolute -right-3 top-1/2 -translate-y-1/2 z-10 w-8 h-8 rounded-full bg-white dark:bg-[#1E1930] border border-slate-200 dark:border-purple-900/50 text-slate-700 dark:text-slate-200 shadow-md items-center justify-center cursor-pointer opacity-90 hover:opacity-100"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </section>

        {/* ── 5. Shop by Category 4-Column Horizontal Cards (Desktop & Tablet) ── */}
        <section aria-label="Shop by Category" className="hidden md:block">
          <div className="flex items-center justify-between mb-3.5">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white m-0">
              Shop by Category
            </h2>
            <Link
              to="/shop"
              className="text-xs font-bold text-[#5B2D90] dark:text-purple-300 hover:underline no-underline"
            >
              View All
            </Link>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            {shopByCategories.map((cat) => (
              <CategoryHighlightCard key={cat.key} cat={cat} />
            ))}
          </div>
        </section>

        {/* ── 6. Mobile-Only Soft Yellow Super Saver Promo Bar ── */}
        <Link
          to="/shop?maxPrice=299"
          className="md:hidden flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[#FFF8D6] dark:bg-amber-950/40 border border-[#F5E6A3] dark:border-amber-800/40 text-slate-900 dark:text-amber-200 no-underline"
        >
          <span className="inline-flex items-center gap-2 text-xs font-extrabold">
            <ShoppingBag size={15} className="text-[#B45309] dark:text-amber-400" />
            <span>SUPER SAVER DAYS - Live Now!</span>
          </span>
          <ChevronRight size={15} className="text-slate-600 dark:text-amber-300" />
        </Link>

        {/* ── 7. Trending Deals / Full Curated Catalog ── */}
        <section id="store-products" aria-label="Trending Deals">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div>
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white m-0">
                Trending Deals
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 m-0">
                {meta.total > 0
                  ? `${meta.total} curated products with Pan-India delivery & COD`
                  : "Fresh arrivals and customer favorites"}
              </p>
            </div>
            <Link
              to="/shop"
              className="text-xs font-bold text-[#5B2D90] dark:text-purple-300 hover:underline no-underline shrink-0"
            >
              See All
            </Link>
          </div>

          <ProductGrid
            products={products}
            isLoading={isLoading}
            emptyMessage="No products available right now"
            columns={4}
          />

          <div ref={loadMoreRef} style={{ minHeight: "1px", marginTop: "1.5rem" }} aria-hidden="true" />
          {isLoadingMore && (
            <p className="text-center text-slate-500 dark:text-slate-400 text-xs py-2">
              Loading more products...
            </p>
          )}
        </section>
      </div>

      {/* ── 8. Storefront FAQ Section (AEO & GEO) ── */}
      <div className="mt-10">
        <FaqSection
          eyebrow="Shopping Help & Answers"
          title="Frequently Asked Questions about LyZov"
          subtitle="Direct answers on Pan-India delivery, Cash on Delivery, 7-day replacement, and quality checks."
          faqs={STORE_FAQS}
        />
      </div>
    </div>
  );
};

export default LandingPage;
