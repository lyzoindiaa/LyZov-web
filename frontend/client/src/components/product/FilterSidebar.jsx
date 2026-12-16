import { useState, useEffect, useMemo } from "react";
import { Star, RotateCcw, SlidersHorizontal, ChevronDown, ChevronRight } from "lucide-react";
import { categoryService } from "../../services/categoryService";

const QUICK_PRICE_CAPS = [199, 299, 399, 499];

const FilterSidebar = ({ filters, onChange, onClear }) => {
  const [categories, setCategories] = useState([]);
  const [expandedCats, setExpandedCats] = useState(new Set());
  const [priceRange, setPriceRange] = useState({
    min: filters.minPrice || "",
    max: filters.maxPrice || "",
  });

  // Keep price inputs synced whenever URL query params change (e.g. Under ₹199 link or Clear Filters)
  useEffect(() => {
    setPriceRange({
      min: filters.minPrice || "",
      max: filters.maxPrice || "",
    });
  }, [filters.minPrice, filters.maxPrice]);

  useEffect(() => {
    categoryService
      ?.getCategories?.()
      .then((res) => {
        const data = res.data || [];
        setCategories(data);

        if (filters.category) {
          const activeCat = data.find(
            (c) => c._id === filters.category || c.slug === filters.category
          );
          if (activeCat) {
            const toExpand = new Set();
            if (activeCat.parent) {
              const pId = activeCat.parent?._id || activeCat.parent;
              toExpand.add(pId.toString());
            }
            (activeCat.ancestors || []).forEach((a) => toExpand.add(a._id.toString()));
            setExpandedCats((prev) => new Set([...prev, ...toExpand]));
          }
        }
      })
      .catch(() => {});
  }, [filters.category]);

  const toggleExpand = (e, id) => {
    e.preventDefault();
    e.stopPropagation();
    setExpandedCats((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const applyPrice = (e) => {
    if (e?.preventDefault) e.preventDefault();
    onChange({
      minPrice: priceRange.min !== "" ? String(priceRange.min) : undefined,
      maxPrice: priceRange.max !== "" ? String(priceRange.max) : undefined,
    });
  };

  const sectionLabel = (text) => (
    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-2.5">
      {text}
    </p>
  );

  const treeData = useMemo(() => {
    const l1 = categories.filter((c) => (c.level || 1) === 1);
    const getChildren = (parentId) =>
      categories.filter((c) => {
        const p = c.parent?._id ? c.parent._id.toString() : c.parent ? c.parent.toString() : "";
        return p === parentId.toString();
      });

    return l1.map((root) => {
      const subcats = getChildren(root._id);
      return {
        ...root,
        children: subcats.map((sub) => ({
          ...sub,
          children: getChildren(sub._id),
        })),
      };
    });
  }, [categories]);

  const isSelected = (cat) =>
    String(filters.category || "").toLowerCase() === String(cat._id).toLowerCase() ||
    String(filters.category || "").toLowerCase() === String(cat.slug || "").toLowerCase();

  return (
    <aside className="rounded-2xl border border-slate-200/70 dark:border-neutral-800 bg-white dark:bg-[#15171C] p-4 shadow-xs">
      {/* Header */}
      <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-neutral-800 mb-4">
        <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5 m-0">
          <SlidersHorizontal size={14} className="text-amber-500" /> Filters
        </h3>
        <button
          type="button"
          onClick={onClear}
          className="text-[11px] font-semibold text-slate-500 hover:text-amber-600 bg-transparent border-none cursor-pointer flex items-center gap-1"
        >
          <RotateCcw size={11} /> Clear All
        </button>
      </div>

      {/* Quick Price Point Pills */}
      <div className="mb-4">
        {sectionLabel("Quick Price Point")}
        <div className="grid grid-cols-2 gap-1.5">
          {QUICK_PRICE_CAPS.map((cap) => {
            const active = !filters.minPrice && String(filters.maxPrice) === String(cap);
            return (
              <button
                key={cap}
                type="button"
                onClick={() =>
                  onChange({
                    minPrice: undefined,
                    maxPrice: active ? undefined : String(cap),
                  })
                }
                className={`py-1.5 px-2 rounded-lg border text-xs font-semibold cursor-pointer transition-all ${
                  active
                    ? "bg-amber-500 text-slate-950 border-amber-500 font-bold"
                    : "bg-slate-50 dark:bg-neutral-900 border-slate-200 dark:border-neutral-800 text-slate-700 dark:text-slate-300 hover:border-amber-500/60"
                }`}
              >
                Under ₹{cap}
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom Price Range */}
      <div className="border-t border-slate-100 dark:border-neutral-800 pt-3.5 mb-4">
        {sectionLabel("Price Range (₹)")}
        <form onSubmit={applyPrice} className="flex items-center gap-1.5">
          <input
            type="number"
            min="0"
            placeholder="Min"
            value={priceRange.min}
            onChange={(e) => setPriceRange((p) => ({ ...p, min: e.target.value }))}
            className="w-full rounded-lg border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-amber-500"
          />
          <span className="text-slate-400">–</span>
          <input
            type="number"
            min="0"
            placeholder="Max"
            value={priceRange.max}
            onChange={(e) => setPriceRange((p) => ({ ...p, max: e.target.value }))}
            className="w-full rounded-lg border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-amber-500"
          />
          <button
            type="submit"
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950 text-xs font-bold border-none cursor-pointer shrink-0"
          >
            Go
          </button>
        </form>
      </div>

      {/* Category Hierarchy Accordion */}
      <div className="border-t border-slate-100 dark:border-neutral-800 pt-3.5 mb-4">
        {sectionLabel("Categories")}

        <label
          className={`flex items-center gap-2 cursor-pointer py-1 text-xs ${
            !filters.category
              ? "font-bold text-slate-900 dark:text-slate-100"
              : "font-normal text-slate-500 dark:text-slate-400"
          }`}
        >
          <input
            type="radio"
            name="cat-filter"
            checked={!filters.category}
            onChange={() => onChange({ category: undefined })}
            style={{ accentColor: "var(--accent)" }}
          />
          All Categories
        </label>

        <div className="flex flex-col gap-1 mt-1">
          {treeData.map((root) => {
            const hasSubcats = root.children && root.children.length > 0;
            const isExpanded = expandedCats.has(root._id);
            const checked = isSelected(root);

            return (
              <div key={root._id} className="flex flex-col">
                <div className="flex items-center justify-between py-1">
                  <label
                    className={`flex items-center gap-2 cursor-pointer text-xs flex-1 ${
                      checked
                        ? "font-bold text-amber-600 dark:text-amber-400"
                        : "font-medium text-slate-700 dark:text-slate-200"
                    }`}
                  >
                    <input
                      type="radio"
                      name="cat-filter"
                      checked={checked}
                      onChange={() => onChange({ category: root.slug || root._id })}
                      style={{ accentColor: "var(--accent)" }}
                    />
                    <span>{root.name}</span>
                  </label>

                  {hasSubcats && (
                    <button
                      type="button"
                      onClick={(e) => toggleExpand(e, root._id)}
                      className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded bg-transparent border-none cursor-pointer"
                    >
                      {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </button>
                  )}
                </div>

                {hasSubcats && isExpanded && (
                  <div className="pl-4 border-l border-slate-200 dark:border-neutral-800 ml-2 my-1 flex flex-col gap-1">
                    {root.children.map((sub) => {
                      const hasItems = sub.children && sub.children.length > 0;
                      const isSubExpanded = expandedCats.has(sub._id);
                      const subChecked = isSelected(sub);

                      return (
                        <div key={sub._id} className="flex flex-col">
                          <div className="flex items-center justify-between py-0.5">
                            <label
                              className={`flex items-center gap-1.5 cursor-pointer text-xs flex-1 ${
                                subChecked
                                  ? "font-bold text-amber-600 dark:text-amber-400"
                                  : "text-slate-500 dark:text-slate-400"
                              }`}
                            >
                              <input
                                type="radio"
                                name="cat-filter"
                                checked={subChecked}
                                onChange={() => onChange({ category: sub.slug || sub._id })}
                                style={{ accentColor: "var(--accent)" }}
                              />
                              <span>{sub.name}</span>
                            </label>

                            {hasItems && (
                              <button
                                type="button"
                                onClick={(e) => toggleExpand(e, sub._id)}
                                className="p-0.5 text-slate-400 bg-transparent border-none cursor-pointer"
                              >
                                {isSubExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                              </button>
                            )}
                          </div>

                          {hasItems && isSubExpanded && (
                            <div className="pl-3 border-l border-dashed border-slate-200 dark:border-neutral-800 ml-1.5 my-0.5 flex flex-col gap-0.5">
                              {sub.children.map((item) => {
                                const itemChecked = isSelected(item);
                                return (
                                  <label
                                    key={item._id}
                                    className={`flex items-center gap-1.5 cursor-pointer text-[11px] py-0.5 ${
                                      itemChecked
                                        ? "font-semibold text-amber-600 dark:text-amber-400"
                                        : "text-slate-500 dark:text-slate-400"
                                    }`}
                                  >
                                    <input
                                      type="radio"
                                      name="cat-filter"
                                      checked={itemChecked}
                                      onChange={() => onChange({ category: item.slug || item._id })}
                                      style={{ accentColor: "var(--accent)" }}
                                    />
                                    <span>{item.name}</span>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Rating */}
      <div className="border-t border-slate-100 dark:border-neutral-800 pt-3.5">
        {sectionLabel("Customer Rating")}
        {[4, 3, 2].map((r) => {
          const active = String(filters.minRating) === String(r);
          return (
            <label
              key={r}
              className={`flex items-center gap-2 cursor-pointer py-1 text-xs ${
                active
                  ? "font-semibold text-slate-900 dark:text-slate-100"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              <input
                type="radio"
                name="rating-filter"
                checked={active}
                onChange={() => onChange({ minRating: active ? undefined : r })}
                style={{ accentColor: "var(--accent)" }}
              />
              <span className="flex gap-0.5 text-amber-500">
                {Array.from({ length: r }).map((_, i) => (
                  <Star key={i} size={11} fill="currentColor" />
                ))}
              </span>
              <span>{r}+ Stars</span>
            </label>
          );
        })}
      </div>
    </aside>
  );
};

export default FilterSidebar;
