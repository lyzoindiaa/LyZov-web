import { useState, useEffect, useRef, useMemo } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";
import {
  Search,
  Heart,
  User,
  Menu,
  X,
  ChevronDown,
  LogOut,
  LayoutDashboard,
  Settings,
  Tag,
  FolderPlus,
  PackagePlus,
  ShoppingCart,
  Mail,
  Crown,
  MapPin,
  Bell,
  Coins,
  Sparkles,
  Dumbbell,
  Flame,
  Car,
  Gem,
  Cpu,
  Shirt,
  Percent,
  ShoppingBag,
} from "lucide-react";
import {
  toggleMobileMenu,
  closeMobileMenu,
  setSearchDraft,
} from "../../features/ui/uiSlice";
import { openMiniCart } from "../../features/cart/cartSlice";
import { logoutUser } from "../../features/auth/authSlice";
import { categoryService } from "../../services/categoryService";
import ThemeToggle from "../ui/ThemeToggle";
import Logo from "../ui/Logo";
import { markCollectionHeroSeen } from "../../utils/collectionHero";

const getCategoryIcon = (text = "") => {
  const norm = String(text).toLowerCase();
  if (norm.includes("god") || norm.includes("idol") || norm.includes("puja") || norm.includes("temple")) return Sparkles;
  if (norm.includes("fitness") || norm.includes("gym") || norm.includes("gripper") || norm.includes("sport")) return Dumbbell;
  if (norm.includes("battery") || norm.includes("diya") || norm.includes("led") || norm.includes("light") || norm.includes("sensor")) return Flame;
  if (norm.includes("car") || norm.includes("auto") || norm.includes("bike")) return Car;
  if (norm.includes("showpiece") || norm.includes("figurine") || norm.includes("decor")) return Gem;
  if (norm.includes("electronic") || norm.includes("appliance") || norm.includes("mobile") || norm.includes("gadget")) return Cpu;
  if (norm.includes("men") || norm.includes("fashion") || norm.includes("apparel")) return Shirt;
  return ShoppingBag;
};

const MOBILE_BUBBLE_STYLES = [
  "bg-[#EFE8FA] text-[#5B2D90]",
  "bg-[#E3F2FD] text-[#1D4ED8]",
  "bg-[#FFF3E0] text-[#C2410C]",
  "bg-[#FCE7F3] text-[#BE185D]",
  "bg-[#DCFCE7] text-[#15803D]",
  "bg-[#FEF9C3] text-[#A16207]",
];

const fallbackCategories = [
  { id: "accessories-showpiece-and-figurine-god-idol", name: "God Idols" },
  { id: "accessories-fitness-accessories", name: "Fitness & Gym" },
  { id: "electronics-battery-oprated", name: "LED & Diyas" },
  { id: "accessories-car-accessories", name: "Car Decor" },
  { id: "accessories-showpiece-and-figurine", name: "Showpieces" },
  { id: "electronics", name: "Electronics" },
];

const LyZovBrandMark = ({ compact = false }) => (
  <Logo
    size="xs"
    style={{ height: compact ? "34px" : "44px", width: "auto" }}
    className="shrink-0"
  />
);

const DropItem = ({ to, icon: Icon, children, accent }) => (
  <Link
    to={to}
    className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs no-underline transition-colors hover:bg-slate-100 dark:hover:bg-purple-950/60 ${
      accent
        ? "font-bold text-[#5B2D90] dark:text-purple-300"
        : "font-medium text-slate-600 dark:text-slate-300"
    }`}
  >
    {Icon && <Icon size={13} />}
    {children}
  </Link>
);

const isMobileLinkActive = (to, location) => {
  const [targetPath, targetQuery] = String(to || "").split("?");
  if (targetQuery) {
    if (location.pathname !== targetPath) return false;
    const currentParams = new URLSearchParams(location.search);
    const targetParams = new URLSearchParams(targetQuery);
    for (const [k, v] of targetParams.entries()) {
      if (currentParams.get(k) !== v) return false;
    }
    return true;
  }
  if (targetPath === "/shop") {
    return location.pathname === "/shop" && !new URLSearchParams(location.search).has("maxPrice");
  }
  if (targetPath === "/dashboard/orders") {
    return location.pathname === "/dashboard/orders" || location.pathname.startsWith("/dashboard/orders/");
  }
  return location.pathname === targetPath;
};

const MobileNavLink = ({ to, children, onClick }) => {
  const location = useLocation();
  const active = isMobileLinkActive(to, location);

  return (
    <Link
      to={to}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`px-3 py-2.5 rounded-xl text-sm no-underline transition-colors ${
        active
          ? "bg-purple-50 dark:bg-purple-950/60 text-[#5B2D90] dark:text-purple-300 font-bold"
          : "text-slate-800 dark:text-slate-100 font-semibold hover:bg-slate-100 dark:hover:bg-purple-950/50"
      }`}
    >
      {children}
    </Link>
  );
};

const Navbar = () => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();

  const [categories, setCategories] = useState([]);
  const [categoriesLoaded, setCategoriesLoaded] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  const userRef = useRef(null);

  const { isMobileMenuOpen, theme } = useSelector((s) => s.ui);
  const { totalItems } = useSelector((s) => s.cart);
  const { isAuthenticated, user } = useSelector((s) => s.auth);

  const isAdmin = isAuthenticated && user?.role === "admin";
  const isSeller = isAuthenticated && user?.role === "seller";

  const categoryTree = useMemo(() => {
    const l1 = categories.filter((c) => (c.level || 1) === 1);
    const getChildren = (parentId) =>
      categories.filter((c) => {
        const p = c.parent?._id ? c.parent._id.toString() : c.parent ? c.parent.toString() : "";
        return p === parentId.toString();
      });

    return l1.map((root) => ({
      ...root,
      children: getChildren(root._id),
    }));
  }, [categories]);

  const navCategories = useMemo(() => {
    if (!categories || categories.length === 0) {
      return categoriesLoaded ? fallbackCategories : [];
    }
    const mapped = categories.map((c) => ({
      id: c.slug || c._id,
      name: c.name,
      level: c.level || 1,
    }));
    mapped.sort((a, b) => (b.level || 1) - (a.level || 1));
    return mapped.slice(0, 6);
  }, [categories]);

  const urlParams = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const activeCategorySlug = useMemo(() => {
    if (location.pathname.startsWith("/category/")) {
      const raw = location.pathname.replace("/category/", "").split("/")[0] || "";
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
    return urlParams.get("category") || "";
  }, [location.pathname, urlParams]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isAuthenticated && theme === "dark");
  }, [theme, isAuthenticated]);

  useEffect(() => {
    categoryService
      .getCategories()
      .then((res) => {
        if (res?.data?.length > 0) setCategories(res.data);
      })
      .catch(() => {})
      .finally(() => setCategoriesLoaded(true));
  }, []);

  useEffect(() => {
    const h = () => setScrolled(window.scrollY > 8);
    window.addEventListener("scroll", h);
    return () => window.removeEventListener("scroll", h);
  }, []);

  useEffect(() => {
    const q = new URLSearchParams(location.search).get("search") || "";
    setSearchTerm(q);
  }, [location.search]);

  useEffect(() => {
    setUserMenuOpen(false);
    dispatch(closeMobileMenu());
  }, [location.pathname, dispatch]);

  useEffect(() => {
    if (!isMobileMenuOpen) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isMobileMenuOpen]);

  useEffect(() => {
    const h = (e) => {
      if (userRef.current && !userRef.current.contains(e.target)) setUserMenuOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  const isSearchReady = searchTerm.trim().length >= 3;

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    const q = searchTerm.trim();
    if (q.length >= 3) {
      markCollectionHeroSeen();
      dispatch(setSearchDraft(""));
      navigate(`/shop?search=${encodeURIComponent(q)}`);
      dispatch(closeMobileMenu());
    } else if (!q && location.search.includes("search=")) {
      clearSearch();
    }
  };

  const clearSearch = () => {
    setSearchTerm("");
    dispatch(setSearchDraft(""));
    if (location.search.includes("search=")) {
      const next = new URLSearchParams(location.search);
      next.delete("search");
      const qs = next.toString();
      navigate(location.pathname + (qs ? `?${qs}` : ""), { replace: true });
    }
  };

  const handleCartClick = () => {
    if (isAuthenticated) dispatch(openMiniCart());
    navigate("/cart");
  };

  return (
    <header
      className={`sticky top-0 z-50 w-full bg-white dark:bg-[#161224] transition-shadow ${
        scrolled ? "shadow-md" : "border-b border-slate-200/80 dark:border-purple-900/40"
      }`}
    >
      {/* ── DESKTOP TOP PURPLE UTILITY BAR ── */}
      <div className="hidden md:block bg-[#5B2D90] text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-8 flex items-center justify-between text-[11px] font-medium">
          <span>Welcome to LyZov!</span>
          <div className="flex items-center gap-5">
            <Link to="/track" className="inline-flex items-center gap-1 text-white/90 hover:text-white no-underline">
              <MapPin size={12} />
              <span>Delivery across Pan-India</span>
            </Link>
            <Link to="/track" className="text-white/90 hover:text-white no-underline">
              Track Order
            </Link>
            <Link to="/contact" className="text-white/90 hover:text-white no-underline">
              Customer Care
            </Link>
          </div>
        </div>
      </div>

      {/* ── DESKTOP MAIN HEADER BAR ── */}
      <div className="hidden md:block bg-white dark:bg-[#161224] border-b border-slate-100 dark:border-purple-900/30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-6">
          {/* Left: LyZov Brand Mark + Admin/Seller Links */}
          <div className="flex items-center gap-5 shrink-0">
            <LyZovBrandMark />

            {isAdmin && (
              <nav className="flex items-center gap-4 pl-4 border-l border-slate-200 dark:border-purple-900/50 text-xs font-semibold">
                <Link to="/admin" className="flex items-center gap-1.5 text-[#5B2D90] dark:text-purple-300 no-underline">
                  <Crown size={14} className="text-amber-500" /> Admin Console
                </Link>
                <Link to="/admin/customers" className="text-slate-600 dark:text-slate-300 no-underline hover:text-[#5B2D90]">
                  Customers
                </Link>
              </nav>
            )}

            {isSeller && (
              <nav className="flex items-center gap-4 pl-4 border-l border-slate-200 dark:border-purple-900/50 text-xs font-semibold">
                <Link to="/seller/categories" className="flex items-center gap-1 text-[#5B2D90] dark:text-purple-300 no-underline">
                  <FolderPlus size={14} /> Categories
                </Link>
                <Link to="/seller/products" className="flex items-center gap-1 text-slate-600 dark:text-slate-300 no-underline">
                  <PackagePlus size={14} /> Products
                </Link>
                <Link to="/seller/orders" className="flex items-center gap-1 text-slate-600 dark:text-slate-300 no-underline">
                  <ShoppingCart size={14} /> Orders
                </Link>
                <Link to="/seller" className="text-slate-600 dark:text-slate-300 no-underline">
                  Dashboard
                </Link>
              </nav>
            )}
          </div>

          {/* Center: Clean Search Bar with Purple Search Button */}
          {!isAdmin && !isSeller && (
            <form
              onSubmit={handleSearchSubmit}
              role="search"
              className="flex-1 max-w-xl flex items-center rounded-lg overflow-hidden border border-slate-300 dark:border-purple-800/70 bg-white dark:bg-[#0D0B14] focus-within:border-[#5B2D90] transition-colors"
            >
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search for products, brands, appliances and more..."
                aria-label="Search for products, brands, appliances and more"
                className="w-full px-3.5 py-2 text-xs sm:text-[13px] bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none border-none"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={clearSearch}
                  aria-label="Clear search"
                  className="px-1.5 text-slate-400 hover:text-slate-600 bg-transparent border-none cursor-pointer"
                >
                  <X size={14} />
                </button>
              )}
              <button
                type="submit"
                disabled={!isSearchReady}
                aria-label="Search"
                title={isSearchReady ? "Search" : "Type at least 3 characters to search"}
                className={`px-4 py-2.5 bg-[#5B2D90] text-white border-none flex items-center justify-center transition-colors shrink-0 ${
                  isSearchReady ? "hover:bg-[#4A2376] cursor-pointer" : "opacity-50 cursor-not-allowed"
                }`}
              >
                <Search size={15} />
              </button>
            </form>
          )}

          {/* Right: Sign In, Cart, SuperCoins, ThemeToggle */}
          <div className="flex items-center gap-4 text-xs font-semibold text-slate-800 dark:text-slate-100 shrink-0">
            <div className="relative" ref={userRef}>
              {isAuthenticated ? (
                <>
                  <button
                    type="button"
                    onClick={() => setUserMenuOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 bg-transparent border-none cursor-pointer text-xs font-semibold text-slate-800 dark:text-slate-100 hover:text-[#5B2D90]"
                  >
                    <span className="w-6 h-6 rounded-full bg-[#5B2D90] text-white text-[10px] font-bold flex items-center justify-center">
                      {user?.name?.[0]?.toUpperCase() || "U"}
                    </span>
                    <span className="max-w-[78px] truncate">{user?.name?.split(" ")[0]}</span>
                    <ChevronDown size={12} className={`transition-transform ${userMenuOpen ? "rotate-180" : ""}`} />
                  </button>

                  {userMenuOpen && (
                    <div className="absolute right-0 top-[calc(100%+0.6rem)] w-56 rounded-xl bg-white dark:bg-[#1B162C] border border-slate-200 dark:border-purple-900/50 p-1.5 shadow-xl z-60">
                      <div className="px-3 py-2 border-b border-slate-100 dark:border-purple-900/40 mb-1">
                        <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{user?.name}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{user?.email}</p>
                      </div>
                      {isAdmin && (
                        <>
                          <DropItem to="/admin" icon={Crown} accent>Super Admin Console</DropItem>
                          <DropItem to="/admin/customers" icon={LayoutDashboard}>Manage Customers</DropItem>
                        </>
                      )}
                      {isSeller && (
                        <>
                          <DropItem to="/seller/categories" icon={FolderPlus} accent>Manage Categories</DropItem>
                          <DropItem to="/seller/products" icon={PackagePlus}>Manage Products</DropItem>
                          <DropItem to="/seller" icon={Settings}>Seller Overview</DropItem>
                        </>
                      )}
                      {!isAdmin && !isSeller && (
                        <>
                          <DropItem to="/dashboard" icon={LayoutDashboard}>My Dashboard</DropItem>
                          <DropItem to="/dashboard/orders" icon={Tag}>My Orders</DropItem>
                          <DropItem to="/dashboard/wishlist" icon={Heart}>Wishlist</DropItem>
                          <DropItem to="/dashboard/emails" icon={Mail}>Email History</DropItem>
                        </>
                      )}
                      <div className="border-t border-slate-100 dark:border-purple-900/40 pt-1 mt-1">
                        <button
                          type="button"
                          onClick={() => dispatch(logoutUser())}
                          className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 bg-transparent border-none cursor-pointer text-left"
                        >
                          <LogOut size={13} /> Log Out
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <Link
                  to="/login"
                  id="navbar-signin-btn"
                  className="inline-flex items-center gap-1.5 text-slate-800 dark:text-slate-100 hover:text-[#5B2D90] dark:hover:text-purple-300 no-underline"
                >
                  <User size={15} />
                  <span>Sign In</span>
                </Link>
              )}
            </div>

            {!isAdmin && (
              <button
                type="button"
                onClick={handleCartClick}
                className="inline-flex items-center gap-1.5 text-slate-800 dark:text-slate-100 hover:text-[#5B2D90] dark:hover:text-purple-300 bg-transparent border-none cursor-pointer text-xs font-semibold"
              >
                <ShoppingCart size={15} />
                <span>Cart ({totalItems || 0})</span>
              </button>
            )}

            {!isAdmin && !isSeller && (
              <Link
                to="/shop?maxPrice=299"
                className="hidden xl:inline-flex items-center gap-1.5 text-slate-800 dark:text-slate-100 hover:text-[#5B2D90] dark:hover:text-purple-300 no-underline"
              >
                <span className="w-5 h-5 rounded-full bg-[#FACC15] text-[#5B2D90] flex items-center justify-center">
                  <Coins size={11} strokeWidth={2.5} />
                </span>
                <span>SuperDeals</span>
              </Link>
            )}

            <ThemeToggle size={15} />

            {isAuthenticated && (
              <button
                type="button"
                onClick={() => dispatch(logoutUser())}
                aria-label="Log out"
                title="Log out"
                className="inline-flex items-center justify-center p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 bg-transparent border-none cursor-pointer transition-colors"
              >
                <LogOut size={15} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── DESKTOP CATEGORY STRIP ROW ── */}
      {!isAdmin && !isSeller && (
        <div className="hidden md:block bg-white dark:bg-[#161224]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex items-center justify-start xl:justify-center gap-4 lg:gap-7 overflow-x-auto no-scrollbar">
            {navCategories.map((cat) => {
              const Icon = getCategoryIcon(`${cat.id} ${cat.name}`);
              const active = String(activeCategorySlug).toLowerCase() === String(cat.id).toLowerCase();
              return (
                <Link
                  key={cat.id}
                  to={`/category/${encodeURIComponent(cat.id)}`}
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap no-underline py-0.5 transition-colors ${
                    active
                      ? "text-[#5B2D90] dark:text-purple-300 font-bold"
                      : "text-slate-700 dark:text-slate-300 hover:text-[#5B2D90] dark:hover:text-purple-300"
                  }`}
                >
                  <Icon size={14} className={active ? "text-[#5B2D90] dark:text-purple-300" : "text-slate-500 dark:text-slate-400"} />
                  <span>{cat.name}</span>
                </Link>
              );
            })}

            <Link
              to="/shop?sort=popular"
              className="inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap no-underline py-0.5 text-[#5B2D90] dark:text-purple-300 hover:opacity-80"
            >
              <Percent size={14} />
              <span>Deals of the Day</span>
            </Link>
          </div>
        </div>
      )}

      {/* ── MOBILE HEADER (Matches Mobile View Screenshot) ── */}
      <div className="md:hidden bg-white dark:bg-[#161224] px-3 pt-2.5 pb-2 space-y-2.5">
        {/* Mobile Row 1: Menu + Logo + Deliver To + Bell/Wishlist + Cart */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => dispatch(toggleMobileMenu())}
              aria-label="Open menu"
              className="p-1 text-slate-800 dark:text-slate-100 bg-transparent border-none cursor-pointer"
            >
              {isMobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
            <LyZovBrandMark compact />
          </div>

          {!isAdmin && !isSeller && (
            <Link
              to="/track"
              className="flex items-center gap-1 text-[10px] leading-tight text-slate-600 dark:text-slate-300 no-underline"
            >
              <MapPin size={13} className="text-slate-500 shrink-0" />
              <span>
                <span className="block text-[9px] text-slate-400">Deliver to</span>
                <strong className="font-bold text-slate-800 dark:text-slate-100">Pan-India</strong>
              </span>
            </Link>
          )}

          <div className="flex items-center gap-2">
            <ThemeToggle size={15} />
            {!isAdmin && (
              <>
                <Link
                  to={isAuthenticated ? "/dashboard/wishlist" : "/login"}
                  aria-label="Wishlist"
                  className="p-1 text-slate-700 dark:text-slate-200"
                >
                  <Bell size={18} />
                </Link>
                <button
                  type="button"
                  onClick={handleCartClick}
                  aria-label="Cart"
                  className="relative p-1 text-slate-700 dark:text-slate-200 bg-transparent border-none cursor-pointer"
                >
                  <ShoppingCart size={18} />
                  {totalItems > 0 && (
                    <span className="absolute -top-0.5 -right-1 min-w-[15px] h-[15px] px-1 rounded-full bg-[#5B2D90] text-white text-[9px] font-bold flex items-center justify-center">
                      {totalItems > 9 ? "9+" : totalItems}
                    </span>
                  )}
                </button>
              </>
            )}
            {isAuthenticated && (
              <button
                type="button"
                onClick={() => dispatch(logoutUser())}
                aria-label="Log out"
                title="Log out"
                className="p-1 text-rose-600 dark:text-rose-400 bg-transparent border-none cursor-pointer"
              >
                <LogOut size={17} />
              </button>
            )}
          </div>
        </div>

        {/* Mobile Row 2: Soft Rounded Search Bar */}
        {!isAdmin && !isSeller && (
          <form
            onSubmit={handleSearchSubmit}
            role="search"
            className="flex items-center rounded-xl bg-slate-100 dark:bg-[#0D0B14] border border-slate-200/80 dark:border-purple-900/40 pl-3 pr-1.5 py-1.5 gap-1.5"
          >
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search products, appliances..."
              aria-label="Search products"
              className="w-full text-xs bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none border-none"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={clearSearch}
                aria-label="Clear search"
                className="text-slate-400 bg-transparent border-none cursor-pointer p-1"
              >
                <X size={13} />
              </button>
            )}
            <button
              type="submit"
              disabled={!isSearchReady}
              aria-label="Search"
              title={isSearchReady ? "Search" : "Type at least 3 characters to search"}
              className={`p-1.5 rounded-lg bg-[#5B2D90] text-white border-none flex items-center justify-center shrink-0 transition-colors ${
                isSearchReady ? "hover:bg-[#4A2376] cursor-pointer" : "opacity-50 cursor-not-allowed"
              }`}
            >
              <Search size={14} />
            </button>
          </form>
        )}

        {/* Mobile Row 3: Pastel Circular Category Bubbles (Shown on Home) */}
        {!isAdmin && !isSeller && location.pathname === "/" && (
          <div className="flex items-center gap-3 overflow-x-auto no-scrollbar pt-0.5 pb-1">
            {navCategories.slice(0, 5).map((cat, idx) => {
              const Icon = getCategoryIcon(`${cat.id} ${cat.name}`);
              const styleClass = MOBILE_BUBBLE_STYLES[idx % MOBILE_BUBBLE_STYLES.length];
              return (
                <Link
                  key={cat.id}
                  to={`/category/${encodeURIComponent(cat.id)}`}
                  className="flex flex-col items-center gap-1 shrink-0 w-14 no-underline"
                >
                  <span className={`w-11 h-11 rounded-full flex items-center justify-center ${styleClass}`}>
                    <Icon size={18} strokeWidth={1.8} />
                  </span>
                  <span className="text-[10px] font-semibold text-slate-700 dark:text-slate-300 text-center truncate w-full">
                    {cat.name.split(" ")[0]}
                  </span>
                </Link>
              );
            })}
            <Link
              to="/shop?maxPrice=299"
              className="flex flex-col items-center gap-1 shrink-0 w-14 no-underline"
            >
              <span className={`w-11 h-11 rounded-full flex items-center justify-center ${MOBILE_BUBBLE_STYLES[5]}`}>
                <Percent size={18} strokeWidth={1.8} />
              </span>
              <span className="text-[10px] font-semibold text-slate-700 dark:text-slate-300 text-center truncate w-full">
                Offers
              </span>
            </Link>
          </div>
        )}
      </div>

      {/* ── Mobile Full-Screen Overlay Drawer ── */}
      {isMobileMenuOpen && (
        <div className="md:hidden fixed inset-0 z-[100] bg-white dark:bg-[#161224] flex flex-col overflow-hidden">
          <div className="flex items-center justify-between px-4 h-14 border-b border-slate-200 dark:border-purple-900/40 shrink-0">
            <span className="text-sm font-bold text-slate-900 dark:text-white">Menu</span>
            <button
              type="button"
              onClick={() => dispatch(closeMobileMenu())}
              aria-label="Close menu"
              className="p-2 -mr-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-purple-950/50 bg-transparent border-none cursor-pointer flex items-center justify-center"
            >
              <X size={20} />
            </button>
          </div>
          <nav className="flex-1 overflow-y-auto px-4 py-4 flex flex-col gap-1">
            {!isAuthenticated && (
              <div className="mb-3 p-3 rounded-xl bg-purple-50 dark:bg-purple-950/40 border border-purple-200/70 dark:border-purple-800/40 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white m-0">Welcome to LyZov</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 m-0">Sign in for orders & wishlist</p>
                </div>
                <Link
                  to="/login"
                  id="mobile-drawer-top-signin-btn"
                  onClick={() => dispatch(closeMobileMenu())}
                  className="px-3.5 py-1.5 rounded-lg bg-[#5B2D90] text-white text-xs font-bold no-underline shrink-0"
                >
                  Sign In
                </Link>
              </div>
            )}

            {isAdmin ? (
              <>
                <MobileNavLink to="/admin" onClick={() => dispatch(closeMobileMenu())}>Admin Console</MobileNavLink>
                <MobileNavLink to="/admin/customers" onClick={() => dispatch(closeMobileMenu())}>Manage Customers</MobileNavLink>
              </>
            ) : isSeller ? (
              <>
                <MobileNavLink to="/seller/categories" onClick={() => dispatch(closeMobileMenu())}>Manage Categories</MobileNavLink>
                <MobileNavLink to="/seller/products" onClick={() => dispatch(closeMobileMenu())}>Manage Products</MobileNavLink>
                <MobileNavLink to="/seller/orders" onClick={() => dispatch(closeMobileMenu())}>Manage Orders</MobileNavLink>
                <MobileNavLink to="/seller" onClick={() => dispatch(closeMobileMenu())}>Seller Dashboard</MobileNavLink>
              </>
            ) : (
              <>
                <MobileNavLink to="/" onClick={() => dispatch(closeMobileMenu())}>Home</MobileNavLink>
                <MobileNavLink to="/shop" onClick={() => dispatch(closeMobileMenu())}>All Products Catalog</MobileNavLink>
                <MobileNavLink to="/shop?maxPrice=199" onClick={() => dispatch(closeMobileMenu())}>Under ₹199 Deals</MobileNavLink>
                <MobileNavLink to="/shop?maxPrice=299" onClick={() => dispatch(closeMobileMenu())}>Under ₹299 Deals</MobileNavLink>

                {categoryTree.length > 0 && (
                  <div className="my-2 p-3 rounded-xl bg-slate-50 dark:bg-[#0D0B14] border border-slate-200/70 dark:border-purple-900/40">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2 px-2">Categories</p>
                    <div className="flex flex-col gap-1">
                      {categoryTree.map((root) => {
                        const catPath = `/category/${encodeURIComponent(root.slug || root._id)}`;
                        const catActive = location.pathname === catPath;
                        return (
                          <Link
                            key={root._id}
                            to={catPath}
                            onClick={() => dispatch(closeMobileMenu())}
                            aria-current={catActive ? "page" : undefined}
                            className={`text-xs font-bold no-underline px-2.5 py-1.5 rounded-lg transition-colors ${
                              catActive
                                ? "bg-purple-100/80 dark:bg-purple-950/70 text-[#5B2D90] dark:text-purple-300"
                                : "text-slate-900 dark:text-white hover:bg-slate-200/50 dark:hover:bg-purple-950/40"
                            }`}
                          >
                            {root.name}
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                )}

                <MobileNavLink to={isAuthenticated ? "/dashboard/wishlist" : "/login"} onClick={() => dispatch(closeMobileMenu())}>
                  Saved Wishlist
                </MobileNavLink>
                {isAuthenticated && (
                  <MobileNavLink to="/dashboard/orders" onClick={() => dispatch(closeMobileMenu())}>
                    My Orders
                  </MobileNavLink>
                )}
                <MobileNavLink to="/track" onClick={() => dispatch(closeMobileMenu())}>Track Order</MobileNavLink>
                <MobileNavLink to="/contact" onClick={() => dispatch(closeMobileMenu())}>Customer Care</MobileNavLink>
              </>
            )}
          </nav>
        </div>
      )}
    </header>
  );
};

export default Navbar;
