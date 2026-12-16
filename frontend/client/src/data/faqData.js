export const STORE_FAQS = [
  {
    question: "What products can I buy on LyZov?",
    answer:
      "LyZov offers curated, hand-inspected products across Spiritual God Idols & Murtis, Fitness & Gym Accessories, Car Dashboard Decor, Electronics, and Home Essentials at direct pricing across India.",
  },
  {
    question: "Does LyZov offer Cash on Delivery (COD) and UPI payments?",
    answer:
      "Yes. You can pay via Cash on Delivery (COD) or securely online using UPI, Credit/Debit Cards, and Net Banking through Razorpay with 256-bit SSL encryption.",
  },
  {
    question: "How long does LyZov take to deliver orders in India?",
    answer:
      "Orders are quality-checked and dispatched within 24–48 business hours. Delivery typically takes 3–7 business days across 19,000+ serviceable Indian pincodes via Shiprocket, Blue Dart, DTDC, Xpressbees, and partner couriers.",
  },
  {
    question: "What is LyZov's return and replacement policy?",
    answer:
      "LyZov provides a 7-day replacement window from the date of delivery for damaged, defective, or incorrect items. Simply request support from your order dashboard or contact our support team.",
  },
  {
    question: "How can I track my LyZov order?",
    answer:
      "Once your order is shipped, you receive an AWB tracking ID via email and in your account dashboard. You can check live order progress anytime on the LyZov Track Order page.",
  },
];

export const buildProductFaqs = (product, finalPrice, stock) => {
  if (!product) return [];
  const name = product.title || product.name || "this product";
  const categoryName =
    typeof product.category === "object"
      ? product.category?.name
      : product.categoryName || "curated collection";
  const priceText = Number(finalPrice) > 0 ? `₹${Number(finalPrice).toLocaleString("en-IN")}` : "our listed price";

  return [
    {
      question: `Is ${name} currently in stock on LyZov?`,
      answer:
        stock > 0
          ? `Yes, ${name} is currently in stock and available to order on LyZov for ${priceText} with Pan-India delivery.`
          : `${name} is currently out of stock. Please check back soon or browse similar items in our ${categoryName} collection.`,
    },
    {
      question: `Can I order ${name} with Cash on Delivery (COD)?`,
      answer:
        `Yes, Cash on Delivery (COD) as well as instant UPI, Credit/Debit Cards, and Net Banking via Razorpay are available for ${name} across serviceable Indian pincodes.`,
    },
    {
      question: `How fast is delivery for ${name} across India?`,
      answer:
        `${name} is hand-inspected and packed in protective multi-layer packaging within 24–48 hours. Standard tracked delivery across India takes 3–7 business days depending on your pincode.`,
    },
    {
      question: `What if ${name} arrives damaged or defective?`,
      answer:
        `LyZov covers ${name} under our 7-day easy replacement policy. If your item arrives damaged, defective, or different from what you ordered, contact LyZov Support within 7 days of delivery for quick resolution.`,
    },
  ];
};

export const buildFaqJsonLd = (faqs = []) => {
  if (!Array.isArray(faqs) || faqs.length === 0) return null;
  return {
    "@type": "FAQPage",
    mainEntity: faqs.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer,
      },
    })),
  };
};
