# LyZov Website — Complete QA & Security Issues List (Simple Language)

This document lists all bugs, security gaps, configuration mismatches, and UI/UX issues found during our end-to-end audit of the LyZov e-commerce application. Everything is written in **plain, simple language** and ordered by priority.

> **Audit Baseline:**
> - **Backend Automated Tests:** 69 / 69 passing (`npm test --prefix backend/server`)
> - **Frontend Syntax Lint:** 125 / 125 files clean (`npm run lint --prefix frontend/client`)
> - **Frontend Production Build:** Passed (`vite build`)
> - **Live Storefront Browser Check (`http://localhost:5173`):** 16 routes checked across Desktop, Tablet, and Mobile with 0 console errors, 0 broken images, and 0 horizontal overflow.

---

## 1. Critical Issues (Fix Immediately — Blocks Core Features)

### 1. Login, Sign Up & Token Refresh Break Due to Wrong Secret Name
- **Where:** `backend/server/utils/generateTokens.js` vs `backend/server/.env.example` (and `.env`)
- **What is wrong:** The code looks for `JWT_ACCESS_SECRET` to sign and verify login tokens, but `.env.example` and `.env` define `JWT_SECRET` instead.
- **Why it matters:** If `JWT_ACCESS_SECRET` is missing, every login, signup, and session refresh crashes with a `500` server error.
- **Simple Fix:** Update `generateTokens.js` to accept `process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET` and document it clearly in `.env.example`.

---

## 2. High-Priority Security & Access-Control Issues

### 2. Any Website Hosted on `.vercel.app` Can Make Logged-In Requests to Your API
- **Where:** `backend/server/app.js` (CORS) & `backend/server/utils/generateTokens.js` (Cookies)
- **What is wrong:** Your backend allows **any** domain ending in `.vercel.app` (`origin.endsWith(".vercel.app")`) to send cookies (`credentials: true`), and auth cookies use `SameSite=None` without any CSRF token check.
- **Why it matters:** Someone else could host a fake site on `anything.vercel.app` and make API requests using a logged-in LyZov customer's or admin's browser session.
- **Simple Fix:** Remove the wildcard `.vercel.app` check and allow only your exact frontend domain(s), plus add CSRF protection for cookie-authenticated requests.

### 3. Address Update API Allows Overwriting Ownership (`PUT /api/addresses/:id`)
- **Where:** `backend/server/controllers/addressController.js` & `backend/server/routes/addressRoutes.js`
- **What is wrong:** Updating an address copies every field from `req.body` directly onto the database record (`Object.keys(req.body).forEach(...)`) with no field whitelist or validation rules.
- **Why it matters:** A malicious user could send `{ "user": "<another_user_id>" }` in the request body and transfer or corrupt address ownership.
- **Simple Fix:** Only allow safe fields (`fullName`, `phone`, `addressLine1`, `addressLine2`, `city`, `state`, `postalCode`, `country`, `isDefault`) and add `express-validator` checks on `PUT /api/addresses/:id`.

### 4. Sellers and Admins Can Open Customer Pages by Typing the URL
- **Where:** `frontend/client/src/App.jsx`, `frontend/client/src/routes/ProtectedRoute.jsx`, `frontend/client/src/pages/CartPage.jsx`
- **What is wrong:**
  - `/cart` has no login or role guard at all.
  - `/checkout`, `/dashboard/*` (orders, wishlist, profile, addresses, emails, support), and `/complete-profile` only check "is the user logged in?" (`ProtectedRoute`), not "is the user a customer?".
  - `/register` and `/forgot-password` do not redirect already-logged-in users away (and `RegisterPage.jsx` redirects logged-in customers to `/complete-profile` even if their profile is already complete).
- **Why it matters:** Sellers and admins can open customer-only pages directly via the URL bar.
- **Simple Fix:** Add role checking to `ProtectedRoute` (redirect `seller` → `/seller`, `admin` → `/admin` on customer-only pages) and add a `GuestRoute` wrapper for `/login`, `/register`, and `/forgot-password`.

### 5. Sellers and Admins Can Call Customer Cart, Wishlist & Address APIs
- **Where:** `backend/server/routes/cartRoutes.js`, `wishlistRoutes.js`, `addressRoutes.js`, `reviewRoutes.js`
- **What is wrong:** Order creation and Razorpay payment routes block sellers and admins using `disallowRoles("admin", "seller")`, but `/api/cart`, `/api/wishlist`, `/api/addresses`, and `/api/reviews/:id/helpful` do not.
- **Why it matters:** Even though sellers/admins cannot place orders, they can still create carts, wishlists, and customer addresses directly via the API.
- **Simple Fix:** Add `disallowRoles("admin", "seller")` to customer-only cart, wishlist, and address routes.

---

## 3. Medium-Priority Bugs & Security Gaps

### 6. "Free Shipping Above ₹999" Is Advertised but Never Applied at Checkout
- **Where:** `backend/server/services/checkoutService.js` (`calculateTotals`) vs `backend/server/services/prerenderService.js` & `.env.example`
- **What is wrong:** `.env.example` and SEO metadata state `FREE_SHIPPING_THRESHOLD=999`, but `calculateTotals` in `checkoutService.js` never checks this threshold and always charges flat ₹99 (or Shiprocket's rate).
- **Why it matters:** Customers see "Free shipping over ₹999" in search/SEO snippets but still get charged shipping at checkout.
- **Simple Fix:** Either apply `shippingPrice = 0` when the discounted subtotal is `>= FREE_SHIPPING_THRESHOLD`, or remove the threshold from `.env.example` and `prerenderService.js`.

### 7. Rate Limiting Behind Vercel/Render Needs `trust proxy`
- **Where:** `backend/server/app.js`
- **What is wrong:** `express-rate-limit` is enabled on `/api`, `/api/auth`, `/api/shipping`, and `/api/support/contact`, but `app.set("trust proxy", 1)` is missing.
- **Why it matters:** Behind a cloud proxy (Vercel/Render), all visitors can look like the same IP address, causing rate limits to block everyone together or throw proxy header warnings.
- **Simple Fix:** Add `app.set("trust proxy", 1)` in `app.js`.

### 8. Unescaped Regex in Brand/Category Search & Unused `xss-clean`
- **Where:** `backend/server/controllers/brandController.js`, `categoryController.js`, `backend/server/package.json`
- **What is wrong:** Brand and category duplicate-name checks pass user input straight into `new RegExp(...)` without escaping special regex characters. Also, `xss-clean` is listed in `package.json` but never used in `app.js`.
- **Why it matters:** Special characters in names can cause regex errors or slowdowns (ReDoS).
- **Simple Fix:** Escape regex special characters (the same way `productController.js` already does) and remove the unused `xss-clean` dependency.

### 9. Hardcoded Fallback Encryption Key & Unchecked `COOKIE_SECRET`
- **Where:** `backend/server/utils/encryption.js` & `backend/server/controllers/authController.js`
- **What is wrong:** `encryption.js` uses a hardcoded string (`"lyzov_kyc_secure_encryption_key_32"`) if no secret env var is set. In `authController.js`, Google OAuth state signing crashes if `COOKIE_SECRET` is missing.
- **Why it matters:** In production, sensitive KYC/Shiprocket data should never be encrypted with a public default key.
- **Simple Fix:** Require `ENCRYPTION_KEY` and `COOKIE_SECRET` on server startup in production instead of falling back to a hardcoded string.

### 10. Unlimited Helpful Votes & Missing Input Validation on Review Edit
- **Where:** `backend/server/controllers/reviewController.js` & `backend/server/routes/reviewRoutes.js`
- **What is wrong:**
  - Any logged-in user can click/call `PUT /api/reviews/:id/helpful` unlimited times to inflate a review's helpful count.
  - `PUT /api/reviews/:id` (edit review) has no `express-validator` rules, and `if (rating)` ignores `0` while allowing invalid edits.
- **Simple Fix:** Store user IDs who already voted helpful (one vote per user) and add validation rules to `PUT /api/reviews/:id`.

### 11. No Maximum Page Size (`limit`) on Several List APIs
- **Where:** `orderController.js` (`getMyOrders`), `reviewController.js` (`getProductReviews`), `notificationController.js` (`getNotifications`), `userController.js` (`getUsers`)
- **What is wrong:** Clients can pass `?limit=1000000` and force the database to return huge payloads in one request.
- **Simple Fix:** Cap `limit` to a safe maximum (e.g., `Math.min(100, Math.max(1, Number(req.query.limit) || 10))`).

### 12. Admin User Management Edge Cases (`updateUser` / `deleteUser`)
- **Where:** `backend/server/controllers/userController.js` & `userRoutes.js`
- **What is wrong:** `PUT /api/users/:id` accepts any `role` string without validation (`validateBeforeSave: false`), and `DELETE /api/users/:id` does not stop an admin from deleting their own account.
- **Simple Fix:** Validate `role` against `["customer", "seller", "admin"]` and block self-deletion in `deleteUser`.

---

## 4. Low-Priority Bugs & UI/UX Polish Items

### 13. Placeholder Google Analytics ID (`G-LYZOVSTORE`) Causes Failed Requests
- **Where:** `frontend/client/vite.config.js`
- **What is wrong:** When `VITE_GA_ID` is not set, it falls back to `"G-LYZOVSTORE"`, causing `net::ERR_ABORTED` on page loads.
- **Simple Fix:** Only load the Google Analytics script if a real `VITE_GA_ID` is provided.

### 14. Cart Allows More Than 20 Units, Then Checkout Blocks It
- **Where:** `backend/server/controllers/cartController.js` vs `checkoutService.js`
- **What is wrong:** `checkoutService.js` enforces `MAX_ITEM_QUANTITY = 20`, but `cartController.js` does not, so shoppers only find out at checkout.
- **Simple Fix:** Enforce `MAX_ITEM_QUANTITY` when adding/updating cart items too.

### 15. Local `.env` Port Mismatch (`5175` vs `5173`)
- **Where:** Local `backend/server/.env`
- **What is wrong:** `CLIENT_URL` is set to `http://localhost:5175`, while Vite runs on `http://localhost:5173`.

### 16. UI/UX & Accessibility Polish (Found in Live Browser Check)
- **Mobile (`375×812`) Home Page:** The category strip cuts off `"Showpieces"` as `"Showpie..."`, hero carousel dots slightly overlap the bottom of the banner image, and the mobile header Wishlist link uses a bell icon.
- **Placeholder Phone / WhatsApp Numbers:** `/contact` shows `+919999999999` and `/track` `"Need help?"` links to `https://wa.me/919999999999`.
- **Policy Pages (`/policies/privacy-policy` & `/policies/terms-and-conditions`):** `<main>` is nested inside another `<main>`, the `"Legal & Policies"` breadcrumb / `"Back to Policies Directory"` button links back to `/policies/privacy-policy`, and Terms & Conditions uses the generic fallback page `<title>`.
- **Register vs Login Parity:** `/register` only shows Google sign-up on screen, while `/login` offers both Google and Email tabs.
- **Contact Form Step 1:** Clicking `"Continue to Step 2"` with empty fields only shows a toast warning instead of highlighting the empty inputs, and `"Subject *"` truncates its placeholder in a narrow column.
- **Category Heading:** `/category/accessories-showpiece-and-figurine-god-idol` displays the raw slug-formatted title `"Accessories Showpiece And Figurine God Idol"`.

---

## 5. What Could Not Be Tested Live (Blocked)

1. **Live Razorpay UPI Sandbox Checkout & Refunds:** `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` are not set in local `.env` (covered by mocked backend tests `PAY-01`, `PAY-02`).
2. **Live Shiprocket Courier Rates, AWB, Label, Pickup & Webhook:** `SHIPROCKET_ENABLED=false` and Shiprocket API credentials are not set in local `.env` (covered by mocked backend tests `SR-01`–`SR-19`).
3. **Live Authenticated Dashboard, Checkout, Seller & SuperAdmin UI Flows:** Blocked locally because local MongoDB currently has `0` products/users and `JWT_ACCESS_SECRET` is not set in local `.env` (`Issue #1`).

---

## 6. Performance Issues (Backend, Database & Frontend)

### 17. Home Page Re-Renders Completely Every 1 Second + Makes a Duplicate API Call
- **Where:** `frontend/client/src/pages/LandingPage.jsx`
- **What is wrong:**
  1. The "Deals of the Day" countdown timer (`timerSec`) updates state on the main `LandingPage` component every 1 second, causing the entire home page (hero, product grids, FAQs, and cards) to re-render 60 times a minute.
  2. On page load, `LandingPage` calls `GET /api/products?sort=popular&limit=24` for the deals rail **and** `GET /api/products?sort=popular&limit=12` for the main grid at the same time — fetching the exact same data twice.
- **Simple Fix:** Move the countdown timer into its own small `<DealsCountdown />` component, and reuse the first 12 items from the `dealsPool` fetch (or combine into one API call).

### 18. Product Search Loads All Matching Products Into Server Memory
- **Where:** `backend/server/controllers/productController.js` (`getProducts`)
- **What is wrong:**
  - When searching (`?search=...`), the server fetches **every** matching product from MongoDB into Node.js memory, runs multiple regex checks on titles/descriptions in JavaScript, and sorts them in memory before paginating.
  - Every `GET /api/products` call also runs an extra `User.find(...isVacationMode: true).distinct("_id")` query (and `User` has no index on `sellerProfile.isVacationMode`), and doesn't use `.lean()` on the main product query.
- **Why it matters:** As your product catalog grows, search will become slow and use high server RAM/CPU.
- **Simple Fix:** Use MongoDB text/aggregation scoring with `$skip` and `$limit` instead of sorting all documents in JS, add `.lean()` to read-only product queries, and cache or index the vacation-mode seller lookup.

### 19. Public Catalog APIs Disable All Browser & CDN Caching
- **Where:** `backend/server/app.js`
- **What is wrong:** `app.set("etag", false)` and `Cache-Control: no-store, no-cache` are applied to **all** `/api/*` routes, including public catalog endpoints like `/api/products`, `/api/categories`, and `/api/brands`.
- **Why it matters:** Every time a user clicks back or switches pages, the browser has to wait for a full database query instead of using a short-lived cache (e.g., 30–60 seconds).
- **Simple Fix:** Keep `no-store` for private/auth/cart/order routes, but allow short `Cache-Control` (e.g. `public, max-age=30, stale-while-revalidate=60`) on public catalog `GET` routes.

### 20. Large Main JavaScript Bundle & Aggressive Background Prefetching
- **Where:** `frontend/client/vite.config.js` (`vite build` output) & `frontend/client/src/routes/routeLoaders.js`
- **What is wrong:** The main entry bundle (`index.js`) is `403.56 kB` (`122.30 kB` gzipped), and on idle, `routeLoaders.js` immediately prefetches 6 public pages (plus 13 portal pages when logged in as seller/admin).
- **Why it matters:** Slower initial download/parse time on mobile devices and extra background network usage on slow connections.
- **Simple Fix:** Lazy-load `LandingPage` / `ShopPage` or split heavy UI libraries (`lucide-react`, `react-toastify`), and prefetch routes on link hover/focus instead of downloading all pages upfront.

### 21. SuperAdmin Dashboard Runs 7 Database Queries One-by-One
- **Where:** `backend/server/controllers/adminAnalytics.controller.js` (`getDashboardStats`)
- **What is wrong:** While the seller dashboard uses `Promise.all` to run queries in parallel, the SuperAdmin branch awaits 7 separate `aggregate` and `countDocuments` calls sequentially.
- **Simple Fix:** Wrap the SuperAdmin queries in `Promise.all([...])` and add `.lean()` to `recentOrders`.

### 22. Missing MongoDB Pool Size Limits & Serverless SSE Limitations
- **Where:** `backend/server/config/db.js` & `backend/server/utils/reviewStreamManager.js`
- **What is wrong:**
  - `mongoose.connect()` does not configure `maxPoolSize`, which can open too many DB connections under concurrent serverless invocations.
  - `reviewStreamManager.js` keeps live SSE connections in an in-memory `Map` with a 25s heartbeat timer, which times out or fails to broadcast across multiple serverless instances on Vercel.
- **Simple Fix:** Set `maxPoolSize: 10` (or env-configurable) in `db.js`, and either disable SSE on serverless (fall back to polling) or use a pub/sub service if real-time reviews are needed at scale.

---

## 7. Additional Findings from Live Local MongoDB & Seeded Browser Testing

> **Live Verification Results:** Local MongoDB (`127.0.0.1`) was seeded with 8 products, 3-tier categories, brands, and test accounts (`admin@lyzov.com`, `seller@lyzov.com`, `customer@lyzov.com`). Live E2E API flows (login, search, category filter, cart, address, COD order `NC-MXUPEOBD-6441`, public tracking, cancel order, RBAC) and seeded browser flows (`/`, `/shop`, `/product/<slug>`, `/login`, `/dashboard`, `/cart`, `/checkout`) were executed.

### 23. Live Confirmation of `BUG-01`, `BUG-04`, and Seller Cart API Access
- **Confirmed Live:**
  - `POST /api/auth/login` failed with **HTTP 500** using the default `.env` because `JWT_ACCESS_SECRET` was missing (`Issue #1`).
  - `POST /api/cart/items` accepted `quantity: 25` (exceeding `MAX_ITEM_QUANTITY=20`), which then failed at `POST /api/orders` with HTTP 400 (`Issue #14`).
  - `GET /api/cart` returned **HTTP 200** for `seller@lyzov.com` (`Issue #5`).

### 24. Product Cards Show Fake/Fallback Rating (`★ 4.8 (18)`) When Product Has 0 Reviews
- **Where:** Product card component on `/` and `/shop` vs `ProductDetailsPage.jsx`
- **What is wrong:** Product cards on `/` and `/shop` display `"★ 4.8 (18)"` for seeded products that have 0 reviews, while the product detail page accurately shows `"(No reviews yet)"` and `"Customer Reviews (0)"`.
- **Simple Fix:** Remove the hardcoded fallback rating/review count on product cards and only show ratings when `ratingsCount > 0`.

### 25. Header Category Bar Flashes Hardcoded Fallback Categories Before Loading Real Categories
- **Where:** Storefront header/navbar
- **What is wrong:** Before `GET /api/categories` finishes on initial paint, the category bar briefly shows hardcoded fallback categories (`"God Idols"`, `"Fitness & Gym"`, `"LED & Diyas"`) and then jumps to the real database categories (`"Chronographs"`, `"Dresses"`, `"Shirts"`, etc.).
- **Simple Fix:** Show a clean loading skeleton (or empty placeholder) instead of unrelated fallback category names while categories load.

### 26. Inconsistent Policy Links on Product Detail & Checkout Pages
- **Where:** `ProductDetailsPage.jsx` & `CheckoutPage.jsx`
- **What is wrong:** Trust badges on `/product/<slug>` and legal links on `/checkout` point to `/shipping-delivery-policy`, `/terms-and-conditions`, etc. (triggering client-side redirects) instead of `/policies/...` used in the footer.
- **Simple Fix:** Update those links to `/policies/shipping-delivery-policy`, `/policies/terms-and-conditions`, `/policies/privacy-policy`, `/policies/return-exchange-policy`, and `/policies/refund-cancellation-policy`.

### 27. Oversized Page Titles (`<h1>`) on Product Detail & Other Storefront Pages
- **Where:**
  - `frontend/client/src/pages/ProductDetailsPage.jsx` (line 898: `clamp(1.5rem, 2.5vw, 2rem)` → `24px–32px`)
  - `frontend/client/src/pages/CartPage.jsx` & `CheckoutPage.jsx` (`clamp(1.75rem, 3vw, 2.25rem)` → `28px–36px`)
  - `frontend/client/src/pages/AboutPage.jsx`, `PolicyPage.jsx`, `ContactPage.jsx`, `TrackOrderPage.jsx` (up to `2.75rem` → `44px`)
  - `frontend/client/src/pages/admin/AdminOrdersPage.jsx`, `AdminProductsPage.jsx`, `AdminAnalyticsPage.jsx`, `AdminOrderDetailsPage.jsx` (`text-3xl` → `30px`)
- **What is wrong:** The product title on the Product Details page (`24px–32px`) and headings on Cart, Checkout, Track, Contact, Policy, and several Seller/Admin pages are much larger than the rest of the storefront (`LandingPage` uses `16px–18px` and `ShopPage` uses `16px–20px`), making long product titles and utility headers look bulky—especially on mobile/tablet.
- **Simple Fix:** Scale down `ProductDetailsPage.jsx` `<h1>` to a cleaner `18px–22px` (`clamp(1.125rem, 1.8vw, 1.375rem)`), and standardize utility/storefront `<h1>` headings (`Cart`, `Checkout`, `Track`, `Contact`, `Policy`, `About`, and Seller/Admin pages) to a consistent `20px–24px` (`1.25rem–1.5rem`).
