import { useState } from "react";
import { ChevronDown, HelpCircle } from "lucide-react";

const FaqSection = ({
  eyebrow = "Quick Answers",
  title = "Frequently Asked Questions",
  subtitle = "",
  faqs = [],
  compact = false,
}) => {
  const [openIndex, setOpenIndex] = useState(0);

  if (!Array.isArray(faqs) || faqs.length === 0) return null;

  return (
    <section
      aria-label={title}
      style={{
        padding: compact ? "1.5rem 0" : "3rem 0",
        borderTop: "1px solid var(--border)",
      }}
    >
      <div className={compact ? "" : "container-page"}>
        <div style={{ marginBottom: compact ? "1rem" : "1.75rem" }}>
          <span
            className="eyebrow"
            style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}
          >
            <HelpCircle size={12} /> {eyebrow}
          </span>
          <h2
            style={{
              color: "var(--ink)",
              fontSize: compact ? "1.125rem" : "clamp(1.35rem, 2.5vw, 1.85rem)",
              fontWeight: 800,
              letterSpacing: "-0.02em",
              marginTop: "0.25rem",
            }}
          >
            {title}
          </h2>
          {subtitle && (
            <p
              style={{
                color: "var(--ink-muted)",
                fontSize: "0.875rem",
                marginTop: "0.35rem",
                lineHeight: 1.6,
                maxWidth: "42rem",
              }}
            >
              {subtitle}
            </p>
          )}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "0.625rem" }}>
          {faqs.map((item, idx) => {
            const isOpen = openIndex === idx;
            return (
              <div
                key={item.question}
                style={{
                  backgroundColor: "var(--surface)",
                  border: `1px solid ${isOpen ? "var(--accent)" : "var(--border)"}`,
                  borderRadius: "0.875rem",
                  overflow: "hidden",
                  transition: "border-color 0.2s ease",
                }}
              >
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenIndex(isOpen ? -1 : idx)}
                  style={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "1rem",
                    padding: compact ? "0.85rem 1rem" : "1rem 1.25rem",
                    background: "none",
                    border: "none",
                    textAlign: "left",
                    cursor: "pointer",
                    color: "var(--ink)",
                    fontWeight: 700,
                    fontSize: compact ? "0.875rem" : "0.9375rem",
                    lineHeight: 1.4,
                  }}
                >
                  <span>{item.question}</span>
                  <ChevronDown
                    size={16}
                    style={{
                      flexShrink: 0,
                      color: isOpen ? "var(--accent)" : "var(--ink-muted)",
                      transform: isOpen ? "rotate(180deg)" : "rotate(0deg)",
                      transition: "transform 0.2s ease",
                    }}
                  />
                </button>
                {isOpen && (
                  <div
                    style={{
                      padding: compact ? "0 1rem 0.9rem" : "0 1.25rem 1.1rem",
                      color: "var(--ink-muted)",
                      fontSize: "0.875rem",
                      lineHeight: 1.7,
                    }}
                  >
                    {item.answer}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};

export default FaqSection;
