import { Suspense } from "react";
import { Outlet } from "react-router-dom";
import Navbar from "./Navbar";
import Footer from "./Footer";
import MiniCart from "./MiniCart";
import AboutLyZov from "./About";
import DevelopmentBanner from "./DevelopmentBanner";
import MobileBottomNav from "./MobileBottomNav";
import { OutletContentSkeleton } from "../skeletons/Skeletons";

const PublicLayout = () => {
  return (
    <div className="page-shell flex min-h-screen flex-col pb-14 md:pb-0">
      <DevelopmentBanner />
      <Navbar />
      <MiniCart />
      <main className="flex-1 min-w-0">
        <Suspense fallback={<OutletContentSkeleton variant="storefront" />}>
          <Outlet />
        </Suspense>
      </main>
      <AboutLyZov />
      <Footer />
      <MobileBottomNav />
    </div>
  );
};

export default PublicLayout;
