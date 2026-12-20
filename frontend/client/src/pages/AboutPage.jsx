import { Link } from "react-router-dom";
import {
  ShieldCheck,
  Truck,
  RotateCcw,
  Sparkles,
  CheckCircle2,
  MapPin,
  CreditCard,
  ArrowRight,
  PackageCheck,
} from "lucide-react";
import SEO from "../components/common/SEO";
import FaqSection from "../components/common/FaqSection";
import { STORE_FAQS, buildFaqJsonLd } from "../data/faqData";

const PILLARS = [
  {
    icon: PackageCheck,
    title: "Hand-Inspected Before Dispatch",
    desc: "Every god idol, fitness accessory, car showpiece, and home essential is manually checked for finish, durability, and accuracy before it leaves our packing desk.",
  },
  {
    icon: Truck,
    title: "Tracked Pan-India Delivery",
    desc: "We deliver across 19,000+ Indian pincodes through reliable courier partners including Shiprocket, Blue Dart, DTDC, and Xpressbees, with live order tracking from dispatch to doorstep.",
  },
  {
    icon: CreditCard,
    title: "Flexible & Secure Payments",
    desc: "Shop with confidence using Cash on Delivery (COD), UPI, Credit/Debit Cards, or Net Banking via 256-bit SSL secured Razorpay checkout.",
  },
  {
    icon: RotateCcw,
    title: "7-Day Easy Replacement",
    desc: "If an item arrives damaged, defective, or mismatched, our support team arranges a straightforward replacement within 7 days of delivery.",
  },
];

const CATEGORIES_HIGHLIGHT = [
  { label: "God Idols & Murtis", to: "/category/accessories-showpiece-and-figurine-god-idol" },
  { label: "Fitness & Gym Accessories", to: "/category/accessories-fitness-accessories" },
  { label: "Car Dashboard Decor", to: "/category/accessories-car-accessories" },
  { label: "Electronics & Tech", to: "/category/electronics" },
  { label: "Showpieces & Figurines", to: "/category/accessories-showpiece-and-figurine" },
];

const AboutPage = () => {
  const origin = typeof window !== "undefined" ? window.location.origin : "https://www.lyzov.com";
  const canonicalUrl = `${origin}/about`;
  const faqSchema = buildFaqJsonLd(STORE_FAQS);

  const aboutSchema = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "AboutPage",
        "@id": `${canonicalUrl}#about`,
        url: canonicalUrl,
        name: "About LyZov — Our Story, Quality Promise & Pan-India Shopping",
        description:
          "Learn about LyZov, an Indian online shopping platform offering curated, hand-inspected God idols, fitness gear, car accessories, and home essentials with tracked Pan-India delivery.",
        mainEntity: {
          "@id": "https://www.lyzov.com/#organization",
        },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: origin },
          { "@type": "ListItem", position: 2, name: "About LyZov", item: canonicalUrl },
        ],
      },
      ...(faqSchema ? [faqSchema] : []),
    ],
  };

  return (
    <div style={{ minHeight: "100vh", backgroundColor: "var(--bg)" }}>
      <SEO
        title="About LyZov — Curated Online Shopping Platform in India"
        description="Discover LyZov's story, hand-inspected quality promise, Cash on Delivery & Razorpay security, and tracked Pan-India delivery across 19,000+ pincodes."
        canonicalUrl={canonicalUrl}
        schema={aboutSchema}
      />

      {/* Hero Section */}
      <section
        style={{
          borderBottom: "1px solid var(--border)",
          backgroundColor: "var(--bg-subtle)",
          padding: "3.5rem 0",
        }}
      >
        <div className="container-page">
          <span
            className="eyebrow"
            style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}
          >
            <Sparkles size={12} /> About LyZov
          </span>
          <h1
            style={{
              color: "var(--ink)",
              fontSize: "clamp(1.375rem, 2.5vw, 1.75rem)",
              fontWeight: 800,
              letterSpacing: "-0.025em",
              marginTop: "0.4rem",
              maxWidth: "46rem",
              lineHeight: 1.18,
            }}
          >
            Curated, Quality-Checked Everyday Essentials — Delivered Across India
          </h1>
          <p
            style={{
              color: "var(--ink-muted)",
              fontSize: "1rem",
              lineHeight: 1.75,
              marginTop: "1rem",
              maxWidth: "48rem",
            }}
          >
            LyZov is an Indian online shopping storefront built around a simple promise: instead of
            overwhelming shoppers with thousands of unverified listings, we curate practical,
            thoughtfully crafted products — from devotional God idols and car dashboard decor to
            fitness accessories, electronics, and home essentials — inspect every piece before
            dispatch, and deliver safely to your doorstep.
          </p>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "0.75rem",
              marginTop: "1.75rem",
            }}
          >
            <Link to="/shop" className="btn-accent" style={{ textDecoration: "none" }}>
              Explore All Products <ArrowRight size={15} />
            </Link>
            <Link
              to="/contact"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.4rem",
                padding: "0.65rem 1.25rem",
                borderRadius: "0.75rem",
                border: "1.5px solid var(--border)",
                backgroundColor: "var(--surface)",
                color: "var(--ink)",
                fontSize: "0.875rem",
                fontWeight: 700,
                textDecoration: "none",
              }}
            >
              Contact Support
            </Link>
          </div>
        </div>
      </section>

      {/* Why Shop With LyZov */}
      <section className="container-page" style={{ padding: "3.25rem 0" }}>
        <div style={{ marginBottom: "1.75rem" }}>
          <span className="eyebrow">Our Standards</span>
          <h2
            style={{
              color: "var(--ink)",
              fontSize: "clamp(1.35rem, 2.5vw, 1.9rem)",
              fontWeight: 800,
              marginTop: "0.25rem",
            }}
          >
            Why Shoppers Choose LyZov
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {PILLARS.map(({ icon: Icon, title, desc }) => (
            <div
              key={title}
              className="card-surface"
              style={{
                padding: "1.5rem",
                borderRadius: "1rem",
                border: "1px solid var(--border)",
                display: "flex",
                gap: "1rem",
                alignItems: "flex-start",
              }}
            >
              <div
                style={{
                  width: "2.75rem",
                  height: "2.75rem",
                  borderRadius: "0.75rem",
                  backgroundColor: "var(--accent-bg)",
                  color: "var(--accent)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <Icon size={20} />
              </div>
              <div>
                <h3 style={{ color: "var(--ink)", fontWeight: 700, fontSize: "1rem" }}>{title}</h3>
                <p
                  style={{
                    color: "var(--ink-muted)",
                    fontSize: "0.875rem",
                    lineHeight: 1.65,
                    marginTop: "0.35rem",
                  }}
                >
                  {desc}
                </p>
              </div>
            </div>
          ))}
        </div>

        {/* Store Facts & Categories */}
        <div
          className="card-surface"
          style={{
            marginTop: "2rem",
            padding: "1.75rem",
            borderRadius: "1rem",
            border: "1px solid var(--border)",
          }}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <h3
                style={{
                  color: "var(--ink)",
                  fontWeight: 800,
                  fontSize: "1.05rem",
                  display: "flex",
                  alignItems: "center",
                  gap: "0.45rem",
                }}
              >
                <ShieldCheck size={18} style={{ color: "var(--accent)" }} /> At a Glance
              </h3>
              <ul
                style={{
                  listStyle: "none",
                  padding: 0,
                  margin: "0.9rem 0 0",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.6rem",
                  color: "var(--ink-muted)",
                  fontSize: "0.875rem",
                }}
              >
                <li style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <CheckCircle2 size={15} style={{ color: "var(--accent)", flexShrink: 0 }} />
                  Operated in India with direct INR pricing and transparent checkout
                </li>
                <li style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <MapPin size={15} style={{ color: "var(--accent)", flexShrink: 0 }} />
                  Pan-India delivery covering 19,000+ metro, tier-2, and regional pincodes
                </li>
                <li style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <CheckCircle2 size={15} style={{ color: "var(--accent)", flexShrink: 0 }} />
                  Multi-layer protective packaging for fragile murtis & electronics
                </li>
                <li style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <CheckCircle2 size={15} style={{ color: "var(--accent)", flexShrink: 0 }} />
                  Dedicated customer support Monday through Saturday
                </li>
              </ul>
            </div>

            <div>
              <h3 style={{ color: "var(--ink)", fontWeight: 800, fontSize: "1.05rem" }}>
                Popular Collections
              </h3>
              <p style={{ color: "var(--ink-muted)", fontSize: "0.85rem", marginTop: "0.4rem" }}>
                Browse our most requested categories across India:
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.9rem" }}>
                {CATEGORIES_HIGHLIGHT.map((cat) => (
                  <Link
                    key={cat.to}
                    to={cat.to}
                    style={{
                      padding: "0.45rem 0.9rem",
                      borderRadius: "9999px",
                      border: "1px solid var(--border)",
                      backgroundColor: "var(--bg-subtle)",
                      color: "var(--ink)",
                      fontSize: "0.8125rem",
                      fontWeight: 600,
                      textDecoration: "none",
                    }}
                  >
                    {cat.label}
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Storefront FAQ */}
      <FaqSection
        eyebrow="Frequently Asked Questions"
        title="Everything You Need to Know About Ordering on LyZov"
        faqs={STORE_FAQS}
      />
    </div>
  );
};

export default AboutPage;
