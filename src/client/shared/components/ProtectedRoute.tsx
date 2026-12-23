import { Navigate, Outlet, useLocation } from 'react-router';
import { useAuth } from '../contexts/AuthContext';
import { LOST_RESPONSE_MESSAGE } from '../lib/api';
import type { UserRole } from '../types';

interface ProtectedRouteProps {
  allowedRoles?: UserRole[];
  allowedHoscodes?: string[];
}

export function ProtectedRoute({ allowedRoles, allowedHoscodes }: ProtectedRouteProps) {
  const { user, isLoading, sessionUnknown, retrySession } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    );
  }

  // A Lost Response is never a Session End (CONTEXT.md §50), so this does not lead to the LoginScreen
  if (sessionUnknown) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-gray-50 p-4 text-center">
        <p role="alert" className="text-ink-muted-80 text-sm">
          {LOST_RESPONSE_MESSAGE}
        </p>
        <button
          onClick={retrySession}
          className="bg-primary text-white py-3 px-6 rounded-full transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          ลองใหม่
        </button>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }

  if (allowedRoles && !(user.role && allowedRoles.includes(user.role))) {
    return <Navigate to="/dashboard" replace />;
  }

  if (allowedHoscodes && !allowedHoscodes.includes(user.hoscode)) {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
}
