import { Link, useLocation } from "react-router-dom";
import { useSelector } from "react-redux";
import { Home, LayoutGrid, Tag, User, ShoppingCart } from "lucide-react";

const MobileBottomNav = () => {
  const location = useLocation();
  const { totalItems } = useSelector((s) => s.cart);
  const { isAuthenticated, user } = useSelector((s) => s.auth);

  if (isAuthenticated && (user?.role === "admin" || user?.role === "seller")) {
    return null;
  }

  const pathname = location.pathname;
  const search = location.search;

  const tabs = [
    {
      label: "Home",
      to: "/",
      icon: Home,
      active: pathname === "/",
    },
    {
      label: "Categories",
      to: "/shop",
      icon: LayoutGrid,
      active: (pathname === "/shop" && !search.includes("maxPrice")) || pathname.startsWith("/category/"),
    },
    {
      label: "Deals",
      to: "/shop?maxPrice=299",
      icon: Tag,
      active: pathname === "/shop" && search.includes("maxPrice"),
    },
    {
      label: "Account",
      to: isAuthenticated ? "/dashboard" : "/login",
      icon: User,
      active: pathname.startsWith("/dashboard"),
    },
    {
      label: "Cart",
      to: "/cart",
      icon: ShoppingCart,
      active: pathname === "/cart",
      badge: totalItems > 0 ? totalItems : 0,
    },
  ];

  return (
    <nav
      aria-label="Mobile bottom navigation"
      className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white dark:bg-[#161224] border-t border-slate-200 dark:border-purple-900/40 shadow-[0_-4px_16px_rgba(15,23,42,0.06)]"
    >
      <div className="grid grid-cols-5 h-14 max-w-md mx-auto">
        {tabs.map(({ label, to, icon: Icon, active, badge }) => (
          <Link
            key={label}
            to={to}
            className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold no-underline transition-colors ${
              active
                ? "text-[#5B2D90] dark:text-purple-300"
                : "text-slate-500 dark:text-slate-400"
            }`}
          >
            <div className="relative">
              <Icon size={19} strokeWidth={active ? 2.4 : 1.9} />
              {badge > 0 && (
                <span className="absolute -top-1.5 -right-2 min-w-[15px] h-[15px] px-1 rounded-full bg-[#5B2D90] text-white text-[9px] font-bold flex items-center justify-center">
                  {badge > 9 ? "9+" : badge}
                </span>
              )}
            </div>
            <span>{label}</span>
          </Link>
        ))}
      </div>
    </nav>
  );
};

export default MobileBottomNav;
