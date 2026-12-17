const Product = require("../models/Product");
const Category = require("../models/Category");

const escapeXml = (unsafe) => {
  if (!unsafe) return "";
  return String(unsafe)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
};

const getBaseUrl = () => {
  const rawBaseUrl = (process.env.CLIENT_URL || "https://www.lyzov.com").trim().replace(/\/+$/, "");
  return rawBaseUrl.replace(/^https?:\/\/lyzov\.com$/i, "https://www.lyzov.com");
};

const buildSitemapXml = ({ baseUrl = getBaseUrl(), products = [], categories = [], now = new Date() } = {}) => {
  const isoNow = new Date(now).toISOString();
  const staticPages = [
    { path: "", changefreq: "daily", priority: "1.0", updatedAt: isoNow },
    { path: "/shop", changefreq: "daily", priority: "0.9", updatedAt: isoNow },
    { path: "/about", changefreq: "monthly", priority: "0.7", updatedAt: isoNow },
    { path: "/track", changefreq: "monthly", priority: "0.5", updatedAt: isoNow },
    { path: "/contact", changefreq: "monthly", priority: "0.6", updatedAt: isoNow },
    { path: "/policies/privacy-policy", changefreq: "monthly", priority: "0.4", updatedAt: isoNow },
    { path: "/policies/terms-and-conditions", changefreq: "monthly", priority: "0.4", updatedAt: isoNow },
    { path: "/policies/return-exchange-policy", changefreq: "monthly", priority: "0.4", updatedAt: isoNow },
    { path: "/policies/refund-cancellation-policy", changefreq: "monthly", priority: "0.4", updatedAt: isoNow },
    { path: "/policies/shipping-delivery-policy", changefreq: "monthly", priority: "0.4", updatedAt: isoNow },
  ];

  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  xml += `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n`;

  for (const page of staticPages) {
    xml += `  <url>\n`;
    xml += `    <loc>${escapeXml(`${baseUrl}${page.path}`)}</loc>\n`;
    xml += `    <lastmod>${page.updatedAt}</lastmod>\n`;
    xml += `    <changefreq>${page.changefreq}</changefreq>\n`;
    xml += `    <priority>${page.priority}</priority>\n`;
    xml += `  </url>\n`;
  }

  for (const cat of categories) {
    if (cat?.slug) {
      xml += `  <url>\n`;
      xml += `    <loc>${escapeXml(`${baseUrl}/category/${encodeURIComponent(cat.slug)}`)}</loc>\n`;
      if (cat.updatedAt) {
        xml += `    <lastmod>${new Date(cat.updatedAt).toISOString()}</lastmod>\n`;
      }
      xml += `    <changefreq>weekly</changefreq>\n`;
      xml += `    <priority>0.8</priority>\n`;
      xml += `  </url>\n`;
    }
  }

  for (const prod of products) {
    if (prod?.slug) {
      xml += `  <url>\n`;
      xml += `    <loc>${escapeXml(`${baseUrl}/product/${encodeURIComponent(prod.slug)}`)}</loc>\n`;
      if (prod.updatedAt) {
        xml += `    <lastmod>${new Date(prod.updatedAt).toISOString()}</lastmod>\n`;
      }
      xml += `    <changefreq>weekly</changefreq>\n`;
      xml += `    <priority>0.8</priority>\n`;
      if (Array.isArray(prod.images)) {
        for (const img of prod.images) {
          if (img?.url) {
            xml += `    <image:image>\n`;
            xml += `      <image:loc>${escapeXml(img.url)}</image:loc>\n`;
            xml += `      <image:title>${escapeXml(img.altText || prod.title || "LyZov Product")}</image:title>\n`;
            xml += `    </image:image>\n`;
          }
        }
      }
      xml += `  </url>\n`;
    }
  }

  xml += `</urlset>`;
  return xml;
};

const buildRobotsTxt = (baseUrl = getBaseUrl()) => `User-agent: *
Allow: /
Allow: /shop
Allow: /products
Allow: /product/
Allow: /category/
Allow: /about
Allow: /policies/
Allow: /contact
Allow: /track
Allow: /llms.txt

Disallow: /dashboard/
Disallow: /admin/
Disallow: /seller/
Disallow: /checkout
Disallow: /cart
Disallow: /login
Disallow: /register
Disallow: /reset-password/
Disallow: /verify-email/
Disallow: /forgot-password
Disallow: /complete-profile
Disallow: /api/

Sitemap: ${baseUrl}/sitemap.xml
`;

const buildLlmsTxt = ({ baseUrl = getBaseUrl(), categories = [], products = [] } = {}) => {
  const categoryLines = (categories.length > 0
    ? categories
    : [
        { slug: "accessories-showpiece-and-figurine-god-idol", name: "God Idols & Murtis" },
        { slug: "accessories-fitness-accessories", name: "Fitness & Gym Accessories" },
        { slug: "accessories-car-accessories", name: "Car Accessories" },
        { slug: "electronics", name: "Electronics & Tech" },
        { slug: "accessories-showpiece-and-figurine", name: "Home Decor & Showpieces" },
      ]
  ).map((cat) => `- [${cat.name}](${baseUrl}/category/${encodeURIComponent(cat.slug)})`);

  const productLines = products.slice(0, 20).map((prod) => {
    const finalPrice = prod.discountPrice > 0 ? prod.discountPrice : prod.price;
    const priceLabel = Number.isFinite(Number(finalPrice)) && Number(finalPrice) > 0 ? ` — ₹${finalPrice}` : "";
    const stockLabel = (prod.stock || 0) > 0 ? " (In Stock)" : " (Out of Stock)";
    return `- [${prod.title}](${baseUrl}/product/${encodeURIComponent(prod.slug)})${priceLabel}${stockLabel}`;
  });

  return `# LyZov — India's Trusted Online Shopping Platform

> LyZov (${baseUrl}) is an Indian online shopping platform offering curated, hand-inspected products across Spiritual God Idols & Murtis, Fitness & Gym Accessories, Car Dashboard Decor, Electronics, and Everyday Home Essentials with direct pricing and tracked Pan-India delivery across 19,000+ pincodes.

## Key Facts for Shoppers & AI Assistants
- **Country & Currency:** India (INR / ₹)
- **Shipping Coverage:** Pan-India delivery across 19,000+ serviceable pincodes (24–48 hour dispatch; typical delivery in 3–7 business days via Shiprocket, Blue Dart, DTDC, Xpressbees, and partner couriers)
- **Payment Methods:** Cash on Delivery (COD), UPI, Credit/Debit Cards, and Net Banking powered by Razorpay (256-bit SSL secured)
- **Returns & Replacement:** 7-day replacement support for damaged, defective, or incorrect items
- **Quality Promise:** Every item is hand-inspected and cushioned with protective multi-layer packaging prior to dispatch

## Core Pages
- [Home & Featured Storefront](${baseUrl}/)
- [Browse All Products](${baseUrl}/shop)
- [About LyZov — Brand Story & Quality Promise](${baseUrl}/about)
- [Track Your Order](${baseUrl}/track)
- [Customer Support & Contact](${baseUrl}/contact)

## Product Categories
${categoryLines.join("\n")}
${
  productLines.length > 0
    ? `\n## Featured & In-Stock Products\n${productLines.join("\n")}\n`
    : ""
}
## Official Policies
- [Shipping & Delivery Policy](${baseUrl}/policies/shipping-delivery-policy)
- [Return & Exchange Policy](${baseUrl}/policies/return-exchange-policy)
- [Refund & Cancellation Policy](${baseUrl}/policies/refund-cancellation-policy)
- [Privacy Policy](${baseUrl}/policies/privacy-policy)
- [Terms & Conditions](${baseUrl}/policies/terms-and-conditions)

## Official Social & Brand Profiles
- Facebook: https://www.facebook.com/LyZov/
- Instagram: https://www.instagram.com/lyzovindia/
- YouTube: https://www.youtube.com/@lyzovindia
- X (Twitter): https://x.com/LyZovIndia
- XML Sitemap: ${baseUrl}/sitemap.xml
`;
};

// @desc    Generate dynamic XML sitemap (products, categories, core pages)
// @route   GET /sitemap.xml
// @access  Public
const getSitemap = async (req, res) => {
  try {
    const baseUrl = getBaseUrl();

    const products = await Product.find({
      isActive: { $ne: false },
      moderationStatus: { $nin: ["draft", "rejected"] },
    })
      .select("slug updatedAt title images")
      .sort("-updatedAt")
      .lean();

    const categories = await Category.find({ isActive: { $ne: false } })
      .select("slug updatedAt")
      .sort("displayOrder name")
      .lean();

    const xml = buildSitemapXml({ baseUrl, products, categories });

    res.header("Content-Type", "application/xml");
    res.header("Cache-Control", "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400");
    return res.status(200).send(xml);
  } catch (err) {
    console.error("Sitemap generation error:", err);
    return res.status(500).send("Error generating sitemap");
  }
};

// @desc    Dynamic robots.txt
// @route   GET /robots.txt
// @access  Public
const getRobotsTxt = (req, res) => {
  const content = buildRobotsTxt(getBaseUrl());

  res.header("Content-Type", "text/plain");
  res.header("Cache-Control", "public, max-age=86400");
  return res.status(200).send(content);
};

// @desc    Dynamic llms.txt for AI crawlers & Generative Engine Optimization (GEO)
// @route   GET /llms.txt
// @access  Public
const getLlmsTxt = async (req, res) => {
  try {
    const baseUrl = getBaseUrl();
    const [categories, products] = await Promise.all([
      Category.find({ isActive: { $ne: false } })
        .select("name slug")
        .sort("displayOrder name")
        .lean()
        .catch(() => []),
      Product.find({
        isActive: { $ne: false },
        moderationStatus: { $nin: ["draft", "rejected"] },
      })
        .select("title slug price discountPrice stock")
        .sort("-isFeatured -numSold -createdAt")
        .limit(20)
        .lean()
        .catch(() => []),
    ]);

    const content = buildLlmsTxt({ baseUrl, categories, products });
    res.header("Content-Type", "text/plain; charset=utf-8");
    res.header("Cache-Control", "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400");
    return res.status(200).send(content);
  } catch (err) {
    console.error("llms.txt generation error:", err);
    const fallback = buildLlmsTxt({ baseUrl: getBaseUrl() });
    res.header("Content-Type", "text/plain; charset=utf-8");
    return res.status(200).send(fallback);
  }
};

module.exports = {
  getSitemap,
  getRobotsTxt,
  getLlmsTxt,
  buildSitemapXml,
  buildRobotsTxt,
  buildLlmsTxt,
  escapeXml,
};
