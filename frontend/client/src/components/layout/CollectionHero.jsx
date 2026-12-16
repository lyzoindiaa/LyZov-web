import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import heroBannerAppliances from "../../assets/hero-banner-appliances.webp";
import heroBannerCouple from "../../assets/hero-banner-couple.webp";
import heroBannerLifestyle from "../../assets/hero-banner-lifestyle.webp";

const AUTO_ADVANCE_MS = 5000;

const carouselSlides = [
  {
    id: "kitchen-home-appliances",
    title: "Everything You Love, Now on LyZov — Kitchen, Home, Cooling & Small Appliances",
    image: heroBannerAppliances,
    to: "/shop",
    backdrop: "#f6efe8",
    fit: "object-contain",
  },
  {
    id: "everyday-essentials",
    title: "Everything You Love, Now on LyZov — Upto 35% OFF on first order — Furniture, Fashion, Electronics, Grocery, Beauty & Fitness",
    image: heroBannerCouple,
    to: "/shop",
    backdrop: "linear-gradient(90deg, #ead7eb 0%, #f5ece8 50%, #fbdcc4 100%)",
    fit: "object-contain",
  },
  {
    id: "toys-idols-electronics",
    title: "Everything You Love, Now on LyZov — Kids Toys, Idols & Gifts, Electronics",
    image: heroBannerLifestyle,
    to: "/shop",
    backdrop: "#fdf1e7",
    fit: "object-cover object-[center_26%]",
  },
];

function CollectionHero() {
  const [activeSlide, setActiveSlide] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const slideCount = carouselSlides.length;

  useEffect(() => {
    if (slideCount <= 1 || isPaused) return undefined;

    const interval = setInterval(() => {
      setActiveSlide((current) => (current + 1) % slideCount);
    }, AUTO_ADVANCE_MS);

    return () => clearInterval(interval);
  }, [slideCount, isPaused]);

  const goPrev = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setActiveSlide((current) => (current - 1 + slideCount) % slideCount);
  };

  const goNext = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setActiveSlide((current) => (current + 1) % slideCount);
  };

  const currentSlide = carouselSlides[activeSlide] || carouselSlides[0];

  return (
    <section
      aria-roledescription="carousel"
      aria-label="LyZov collection banner"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      className="relative overflow-hidden mx-3 md:mx-0 mt-2 md:mt-0 rounded-xl md:rounded-none shadow-xs md:shadow-none"
      style={{ background: currentSlide.backdrop }}
    >
      <div className="overflow-hidden w-full">
        <div
          className="flex w-full transition-transform duration-500 ease-out"
          style={{ transform: `translateX(-${activeSlide * 100}%)` }}
        >
          {carouselSlides.map((slide, index) => (
            <Link
              key={slide.id}
              to={slide.to}
              className="w-full shrink-0 block select-none aspect-[2.85/1] max-h-[380px] overflow-hidden"
              style={{ background: slide.backdrop }}
              aria-label={slide.title}
              tabIndex={index === activeSlide ? 0 : -1}
            >
              <img
                src={slide.image}
                alt={slide.title}
                loading={index === 0 ? "eager" : "lazy"}
                decoding="async"
                fetchPriority={index === 0 ? "high" : "auto"}
                className={`w-full h-full mx-auto block ${slide.fit || "object-contain"}`}
              />
            </Link>
          ))}
        </div>
      </div>

      {/* Circular White Edge Arrows (Matches Desktop Screenshot) */}
      {slideCount > 1 && (
        <>
          <button
            type="button"
            onClick={goPrev}
            aria-label="Previous slide"
            className="hidden sm:flex absolute left-3 lg:left-5 top-1/2 -translate-y-1/2 z-10 w-9 h-9 rounded-full bg-white/95 hover:bg-white text-slate-700 shadow-md items-center justify-center border border-slate-200/70 cursor-pointer transition-transform hover:scale-105"
          >
            <ChevronLeft size={18} />
          </button>

          <button
            type="button"
            onClick={goNext}
            aria-label="Next slide"
            className="hidden sm:flex absolute right-3 lg:right-5 top-1/2 -translate-y-1/2 z-10 w-9 h-9 rounded-full bg-white/95 hover:bg-white text-slate-700 shadow-md items-center justify-center border border-slate-200/70 cursor-pointer transition-transform hover:scale-105"
          >
            <ChevronRight size={18} />
          </button>

          <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 z-10 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/25 backdrop-blur-xs">
            {carouselSlides.map((slide, idx) => (
              <button
                key={slide.id}
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  setActiveSlide(idx);
                }}
                aria-label={`Go to slide ${idx + 1}`}
                className={`h-1.5 rounded-full border-none cursor-pointer transition-all ${
                  activeSlide === idx ? "w-5 bg-white" : "w-1.5 bg-white/60"
                }`}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

export default CollectionHero;
