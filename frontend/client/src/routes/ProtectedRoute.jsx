import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { AuthBootstrapFallback, OutletContentSkeleton } from "../components/skeletons/Skeletons";

const getRoleHomePath = (user) => {
  if (user?.role === "admin") return "/admin";
  if (user?.role === "seller") return "/seller";
  if (user && !user.profileComplete) return "/complete-profile";
  return "/dashboard";
};

const ProtectedRoute = ({ children, standalone = false, allowedRoles = null }) => {
  const { isAuthenticated, user, bootstrapped } = useAuth();
  const location = useLocation();

  if (!bootstrapped) {
    return standalone ? (
      <AuthBootstrapFallback message="Loading your account..." />
    ) : (
      <OutletContentSkeleton variant="storefront" />
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (Array.isArray(allowedRoles) && allowedRoles.length > 0 && !allowedRoles.includes(user?.role)) {
    return <Navigate to={getRoleHomePath(user)} replace />;
  }

  return children;
};

export const GuestRoute = ({ children }) => {
  const { isAuthenticated, user, bootstrapped } = useAuth();

  if (!bootstrapped) {
    return <AuthBootstrapFallback message="Loading..." />;
  }

  if (isAuthenticated && user) {
    return <Navigate to={getRoleHomePath(user)} replace />;
  }

  return children;
};

export default ProtectedRoute;
