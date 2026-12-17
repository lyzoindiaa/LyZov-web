import { useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Heart, ShoppingBag, Pause, Minus, Plus } from "lucide-react";
import { useDispatch, useSelector } from "react-redux";
import { toggleWishlistItem } from "../../features/wishlist/wishlistSlice";
import { addToCart, updateCartItem, removeCartItem } from "../../features/cart/cartSlice";
import { formatCurrency } from "../../utils/formatters";
import { toast } from "react-toastify";
import LazyImage from "../common/LazyImage";
import { useHoverImageCycle } from "../../hooks/useHoverImageCycle";

const ProductCard = ({ product }) => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const wishlistProducts = useSelector((state) => state.wishlist.products);
  const cartItems = useSelector((state) => state.cart.items);
  const isAuthenticated = useSelector((state) => state.auth.isAuthenticated);

  const isWished = Boolean(wishlistProducts?.some?.((p) => (p?._id || p) === product._id));
  const cartItem = useMemo(
    () =>
      cartItems?.find?.((item) => {
        const pid = typeof item.product === "object" && item.product !== null ? item.product._id : item.product;
        return String(pid) === String(product._id);
      }) || null,
    [cartItems, product._id]
  );
  const productImages = useMemo(
    () => (product.images || []).map((img) => img?.url).filter(Boolean),
    [product.images]
  );

  const {
    currentIndex,
    currentImage,
    isHovered,
    isPaused,
    hasMultiple,
    onMouseEnter,
    onMouseLeave,
    selectIndex,
    togglePause,
  } = useHoverImageCycle(productImages, 2000);

  const finalPrice = product.discountPrice > 0 ? product.discountPrice : product.price;
  const discountPercent =
    product.discountPrice > 0
      ? Math.round(((product.price - product.discountPrice) / product.price) * 100)
      : 0;
  const rating = Number(product.ratingsAverage ?? product.rating ?? 0);
  const reviewCount = Number(product.ratingsCount ?? product.ratingsQuantity ?? product.reviewCount ?? 0);
  const isOutOfStock = product.stock === 0;

  const handleWishlistClick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isAuthenticated) {
      toast.info("Please sign in to save items to your wishlist");
      navigate("/login", { state: { from: { pathname: `/product/${product.slug || product._id}` } } });
      return;
    }
    dispatch(toggleWishlistItem({ productId: product._id, product }));
  };

  const handleQuickAdd = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isAuthenticated) {
      toast.info("Please sign in to add items to your shopping cart");
      navigate("/login", { state: { from: { pathname: `/product/${product.slug || product._id}` } } });
      return;
    }
    if (isOutOfStock) return;
    dispatch(addToCart({ productId: product._id, quantity: 1 }));
  };

  const handleIncreaseQty = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!cartItem) return;
    dispatch(updateCartItem({ itemId: cartItem._id, quantity: cartItem.quantity + 1 }));
  };

  const handleDecreaseQty = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!cartItem) return;
    if (cartItem.quantity <= 1) {
      dispatch(removeCartItem(cartItem._id));
    } else {
      dispatch(updateCartItem({ itemId: cartItem._id, quantity: cartItem.quantity - 1 }));
    }
  };

  return (
    <Link
      to={`/product/${product.slug || product._id}`}
      className="group w-full rounded-xl border border-slate-200/90 bg-white dark:border-purple-900/40 dark:bg-[#161224] p-2.5 sm:p-3 flex flex-col justify-between no-underline hover:border-[#5B2D90]/50 hover:shadow-md transition-all"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <div>
        <div className="relative aspect-square w-full overflow-hidden rounded-lg mb-2.5 bg-slate-50 dark:bg-[#0D0B14]">
          <LazyImage
            src={currentImage}
            alt={product.images?.[currentIndex]?.altText || product.title || product.name}
            aspectRatio="1/1"
            objectFit="cover"
            fallbackComponent={
              <div className="flex flex-col items-center justify-center gap-2 p-4 text-center">
                <ShoppingBag size={28} className="text-[#5B2D90] opacity-55" />
                <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
                  {product.brand?.name || "LyZov"}
                </span>
              </div>
            }
          />

          {hasMultiple && isHovered && (
            <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex gap-1.5 z-10">
              {productImages.map((_, index) => (
                <button
                  key={index}
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    selectIndex(index);
                  }}
                  aria-label={`View image ${index + 1}`}
                  className={`w-1.5 h-1.5 rounded-full border-none cursor-pointer ${
                    index === currentIndex ? "bg-[#5B2D90]" : "bg-white/70"
                  }`}
                />
              ))}
            </div>
          )}

          {hasMultiple && isHovered && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                togglePause();
              }}
              aria-label={isPaused ? "Play slideshow" : "Pause slideshow"}
              className="absolute bottom-2 left-2 z-10 w-6 h-6 rounded-full bg-slate-900/65 text-white flex items-center justify-center text-[9px] border-none cursor-pointer"
            >
              {isPaused ? "▶" : <Pause size={10} />}
            </button>
          )}

          {isOutOfStock && (
            <span className="absolute left-2 top-2 z-10 rounded-md bg-rose-500/90 text-white px-2 py-0.5 text-[10px] font-bold">
              Sold Out
            </span>
          )}

          <button
            type="button"
            onClick={handleWishlistClick}
            className={`wishlist-btn-hover${isWished ? " wished" : ""} absolute right-2 top-2 z-10 w-8 h-8 rounded-full bg-white/90 dark:bg-black/75 border border-slate-200 dark:border-purple-900/50 flex items-center justify-center cursor-pointer shadow-xs`}
            style={{ color: isWished ? "#EF4444" : "#64748B" }}
            aria-label={isWished ? "Remove from wishlist" : "Add to wishlist"}
          >
            <Heart size={13} fill={isWished ? "#EF4444" : "none"} strokeWidth={2.2} />
          </button>
        </div>

        <h3
          className="text-xs sm:text-[13px] font-semibold text-slate-900 dark:text-slate-100 line-clamp-2 min-h-[2.6em] leading-snug group-hover:text-[#5B2D90] dark:group-hover:text-purple-300 transition-colors"
          title={product.title || product.name}
        >
          {product.title || product.name}
        </h3>

        <div className="flex items-center gap-1.5 mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
          {rating > 0 ? (
            <>
              <span className="text-amber-500">★</span>
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                {rating.toFixed(1)}
              </span>
              {reviewCount > 0 && <span>({reviewCount})</span>}
            </>
          ) : (
            <span className="text-slate-400 dark:text-slate-500">No reviews yet</span>
          )}
        </div>
      </div>

      <div className="mt-2.5 pt-2.5 border-t border-slate-100 dark:border-purple-900/40 flex items-center justify-between gap-2">
        <div className="min-w-0 flex items-baseline gap-1.5 flex-wrap">
          <span className="text-sm font-extrabold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
            {formatCurrency(finalPrice)}
          </span>
          {discountPercent > 0 && (
            <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
              {discountPercent}% OFF
            </span>
          )}
        </div>

        {isOutOfStock ? (
          <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-purple-950/50 text-slate-500 text-[11px] font-semibold shrink-0">
            Out
          </span>
        ) : cartItem ? (
          <div
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            className="inline-flex items-center rounded-lg bg-[#5B2D90] text-white shrink-0 overflow-hidden"
          >
            <button
              type="button"
              onClick={handleDecreaseQty}
              aria-label="Decrease quantity"
              className="px-2 py-1.5 hover:bg-[#4A2376] bg-transparent text-white border-none cursor-pointer flex items-center justify-center transition-colors"
            >
              <Minus size={12} strokeWidth={2.5} />
            </button>
            <span className="px-1.5 text-[11px] sm:text-xs font-bold tabular-nums min-w-[1.25rem] text-center">
              {cartItem.quantity}
            </span>
            <button
              type="button"
              onClick={handleIncreaseQty}
              aria-label="Increase quantity"
              className="px-2 py-1.5 hover:bg-[#4A2376] bg-transparent text-white border-none cursor-pointer flex items-center justify-center transition-colors"
            >
              <Plus size={12} strokeWidth={2.5} />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={handleQuickAdd}
            className="px-2.5 sm:px-3 py-1.5 rounded-lg bg-[#5B2D90] hover:bg-[#4A2376] text-white text-[11px] sm:text-xs font-semibold shrink-0 border-none cursor-pointer transition-colors"
          >
            + Add
          </button>
        )}
      </div>
    </Link>
  );
};

export default ProductCard;
