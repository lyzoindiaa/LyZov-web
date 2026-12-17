import { Link } from "react-router-dom";
import {
  Facebook,
  Instagram,
  Twitter,
  Youtube,
  Truck,
  Award,
  Headphones,
} from "lucide-react";
import darkLogoWebp from "../../assets/lyzov-logo-dark.webp";
import darkLogoPng from "../../assets/lyzov-logo-dark.png";

const footerColumns = [
  {
    title: "Explore",
    links: [
      { label: "All Products", to: "/shop" },
      { label: "Deals of the Day", to: "/shop?sort=popular" },
      { label: "New Arrivals", to: "/shop?sort=newest" },
      { label: "Top Rated", to: "/shop?sort=rating-desc" },
    ],
  },
  {
    title: "Help & Support",
    links: [
      { label: "About LyZov", to: "/about" },
      { label: "Track Your Order", to: "/track" },
      { label: "Shipping Policy", to: "/policies/shipping-delivery-policy" },
      { label: "7-Day Replacement", to: "/policies/return-exchange-policy" },
      { label: "Customer Care", to: "/contact" },
    ],
  },
  {
    title: "Policies & Legal",
    links: [
      { label: "Privacy Policy", to: "/policies/privacy-policy" },
      { label: "Terms & Conditions", to: "/policies/terms-and-conditions" },
      { label: "Return & Exchange", to: "/policies/return-exchange-policy" },
      { label: "Refund & Cancellation", to: "/policies/refund-cancellation-policy" },
      { label: "Shipping & Delivery", to: "/policies/shipping-delivery-policy" },
    ],
  },
  {
    title: "My Account",
    links: [
      { label: "My Orders", to: "/dashboard/orders" },
      { label: "Wishlist", to: "/dashboard/wishlist" },
      { label: "Saved Addresses", to: "/dashboard/addresses" },
      { label: "Track Order", to: "/track" },
    ],
  },
];

const Footer = () => {
  return (
    <footer className="w-full relative">
      {/* ── Warm Pale-Yellow Trust Strip (Matches Desktop Screenshot) ── */}
      <div className="bg-[#FFF8D6] dark:bg-[#1E1930] border-y border-[#F3E5A6] dark:border-purple-900/50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5">
          <div className="flex flex-wrap items-center justify-center gap-6 sm:gap-12 text-xs sm:text-sm font-bold text-slate-800 dark:text-amber-100">
            <Link
              to="/policies/shipping-delivery-policy"
              className="inline-flex items-center gap-2 text-inherit no-underline hover:text-[#5B2D90] dark:hover:text-amber-300 transition-colors"
            >
              <Truck size={16} className="text-[#5B2D90] dark:text-amber-400" />
              <span>Fast &amp; Reliable Delivery</span>
            </Link>
            <div className="inline-flex items-center gap-2">
              <Award size={16} className="text-[#5B2D90] dark:text-amber-400" />
              <span>Top Quality Products</span>
            </div>
            <Link
              to="/contact"
              className="inline-flex items-center gap-2 text-inherit no-underline hover:text-[#5B2D90] dark:hover:text-amber-300 transition-colors"
            >
              <Headphones size={16} className="text-[#5B2D90] dark:text-amber-400" />
              <span>24/7 Support</span>
            </Link>
          </div>
        </div>
      </div>

      {/* ── Deep Royal Purple Footer (Matches Desktop Screenshot) ── */}
      <div className="bg-[#5B2D90] dark:bg-[#231438] text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 sm:py-12">
          <div className="grid grid-cols-1 gap-8 sm:grid-cols-2 md:grid-cols-6 lg:gap-10">
            {/* Brand Column */}
            <div className="sm:col-span-2 flex flex-col gap-3.5">
              <Link to="/" aria-label="LyZov Home" className="inline-flex items-center no-underline w-fit">
                <picture>
                  <source srcSet={darkLogoWebp} type="image/webp" />
                  <img
                    src={darkLogoPng}
                    alt="LyZov — Trust · Quality · Value"
                    className="h-11 w-auto object-contain block"
                  />
                </picture>
              </Link>

              <p className="max-w-sm text-xs sm:text-sm text-purple-100/85 leading-relaxed m-0">
                Everything you love, now on LyZov. Discover curated, quality-checked products at direct pricing with safe Pan-India delivery and Cash on Delivery.
              </p>

              <div className="flex gap-2.5 pt-1">
                {[
                  { Icon: Facebook, url: "https://www.facebook.com/LyZov/", label: "Facebook" },
                  { Icon: Instagram, url: "https://www.instagram.com/lyzovindia/", label: "Instagram" },
                  { Icon: Youtube, url: "https://www.youtube.com/@lyzovindia", label: "YouTube" },
                  { Icon: Twitter, url: "https://x.com/LyZovIndia", label: "X" },
                ].map(({ Icon, url, label }) => (
                  <a
                    key={label}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={label}
                    className="w-8 h-8 rounded-full border border-white/25 bg-white/10 hover:bg-[#FACC15] hover:text-[#5B2D90] hover:border-[#FACC15] text-white flex items-center justify-center transition-colors"
                  >
                    <Icon size={14} />
                  </a>
                ))}
              </div>
            </div>

            {/* Link Columns */}
            {footerColumns.map((col) => (
              <div key={col.title}>
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#FDE047] mb-4">
                  {col.title}
                </h3>
                <ul className="flex flex-col gap-2.5 list-none p-0 m-0">
                  {col.links.map((link) => (
                    <li key={link.label}>
                      <Link
                        to={link.to}
                        className="text-xs text-purple-100/85 hover:text-white no-underline transition-colors"
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        {/* ── Bottom Copyright Bar ── */}
        <div className="border-t border-white/15 bg-[#4A2376] dark:bg-[#1A0E2B]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-purple-200/80">
            <p className="m-0">© {new Date().getFullYear()} LyZov. All rights reserved.</p>
            <div className="flex flex-wrap gap-4">
              <Link to="/policies/privacy-policy" className="text-purple-200/85 hover:text-white no-underline">
                Privacy Policy
              </Link>
              <Link to="/policies/terms-and-conditions" className="text-purple-200/85 hover:text-white no-underline">
                Terms &amp; Conditions
              </Link>
              <Link to="/policies/return-exchange-policy" className="text-purple-200/85 hover:text-white no-underline">
                Return &amp; Exchange
              </Link>
              <Link to="/policies/shipping-delivery-policy" className="text-purple-200/85 hover:text-white no-underline">
                Shipping
              </Link>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
