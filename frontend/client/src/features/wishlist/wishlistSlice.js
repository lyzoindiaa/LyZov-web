import { createSlice, createAsyncThunk } from "@reduxjs/toolkit";
import { wishlistService } from "../../services/cartService";
import { showActionToast } from "../../utils/toastHelper";

const pendingWishlistIds = new Set();

export const fetchWishlist = createAsyncThunk("wishlist/fetch", async (_, { rejectWithValue }) => {
  try {
    const res = await wishlistService.getWishlist();
    return res.data;
  } catch (err) {
    return rejectWithValue(err.response?.data?.message);
  }
});

export const toggleWishlistItem = createAsyncThunk(
  "wishlist/toggle",
  async (payload, { getState, rejectWithValue }) => {
    const productId = payload.productId || payload;
    const key = String(productId);
    const productData = payload.product || null;
    const { wishlist } = getState();
    const exists = wishlist.products.some((p) => p._id === productId);
    pendingWishlistIds.add(key);
    try {
      if (exists) {
        await wishlistService.removeFromWishlist(productId);
        showActionToast({ id: "wishlist-action", message: "Removed from wishlist", type: "info" });
        return { productId, action: "remove" };
      } else {
        await wishlistService.addToWishlist(productId);
        showActionToast({
          id: "wishlist-action",
          message: "Added to wishlist",
          type: "success",
          actionLabel: "View Wishlist",
          actionTo: "/dashboard/wishlist",
        });
        return { productId, action: "add", product: productData };
      }
    } catch (err) {
      showActionToast({
        id: "wishlist-action",
        message: err.response?.data?.message || "Could not update wishlist",
        type: "error",
      });
      return rejectWithValue(err.response?.data?.message);
    } finally {
      pendingWishlistIds.delete(key);
    }
  },
  {
    condition: (payload) => {
      const productId = payload?.productId || payload;
      return Boolean(productId) && !pendingWishlistIds.has(String(productId));
    },
  }
);

const wishlistSlice = createSlice({
  name: "wishlist",
  initialState: {
    products: [],
    status: "idle",
  },
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(fetchWishlist.fulfilled, (state, action) => {
        state.products = action.payload.products || [];
        state.status = "succeeded";
      })
      .addCase(toggleWishlistItem.fulfilled, (state, action) => {
        if (action.payload.action === "remove") {
          state.products = state.products.filter((p) => p._id !== action.payload.productId);
        } else if (action.payload.action === "add") {
          // Fetch the product details to add to wishlist
          state.products.push(action.payload.product || { _id: action.payload.productId });
        }
      });
  },
});

export default wishlistSlice.reducer;
