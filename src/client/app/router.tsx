import { createBrowserRouter, Navigate } from 'react-router-dom';
import { lazy, Suspense } from 'react';
import { ProtectedRoute } from '../shared/components/ProtectedRoute';
import { SessionEndRedirect } from '../shared/components/SessionEndRedirect';
import { AppLayout } from './layouts/AppLayout';
import { AdminDashboard } from '../features/admin/components/AdminDashboard';
import { UploadDashboard } from '../features/upload/components/UploadDashboard';
import { EpiDashboard } from '../features/vaccine-1yr/components/EpiDashboard';
import { EpiDashboard2Yr } from '../features/vaccine-2yr/components/EpiDashboard2Yr';
import { EpiDashboard3Yr } from '../features/vaccine-3yr/components/EpiDashboard3Yr';
import { EpiDashboard5Yr } from '../features/vaccine-5yr/components/EpiDashboard5Yr';
import { Dashboard } from '../pages/Dashboard';
import { RouteErrorBoundary } from '../shared/components/GlobalErrorBoundary';
import { YearComparison } from '../pages/YearComparison';

// Lazy loading components
const AppRoot = lazy(() => import('../App'));
const LoginScreen = lazy(() =>
  import('../features/auth/components/LoginScreen').then((m) => ({ default: m.LoginScreen })),
);
const PendingScreen = lazy(() =>
  import('../features/auth/components/PendingScreen').then((m) => ({ default: m.PendingScreen })),
);
const FirstTimeSetup = lazy(() =>
  import('../features/auth/components/FirstTimeSetup').then((m) => ({ default: m.FirstTimeSetup })),
);

const SuspenseWrapper = ({ children }: { children: React.ReactNode }) => (
  <Suspense
    fallback={
      <div className="flex h-screen items-center justify-center text-primary">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    }
  >
    {children}
  </Suspense>
);

export const router = createBrowserRouter([
  {
    // Issue #159: wraps every route so a Session End reaches the LoginScreen from anywhere
    element: <SessionEndRedirect />,
    children: [
      {
        path: '/login',
        element: (
          <SuspenseWrapper>
            <LoginScreen />
          </SuspenseWrapper>
        ),
      },
      {
        path: '/pending',
        element: (
          <SuspenseWrapper>
            <PendingScreen />
          </SuspenseWrapper>
        ),
      },
      {
        path: '/setup',
        element: (
          <SuspenseWrapper>
            <FirstTimeSetup />
          </SuspenseWrapper>
        ),
      },
      {
        path: '/',
        element: (
          <SuspenseWrapper>
            <AppRoot />
          </SuspenseWrapper>
        ),
        errorElement: <RouteErrorBoundary />,
        children: [
          {
            path: '',
            element: <Navigate to="/dashboard" replace />,
          },
          {
            element: <AppLayout />,
            children: [
              {
                path: 'dashboard',
                element: <Dashboard />,
              },
              {
                element: <ProtectedRoute />,
                children: [
                  {
                    element: <ProtectedRoute allowedRoles={['superadmin', 'admin', 'user']} />,
                    children: [
                      {
                        path: 'dashboard/epi-1yr',
                        element: <EpiDashboard />,
                      },
                      {
                        path: 'dashboard/epi-2yr',
                        element: <EpiDashboard2Yr />,
                      },
                      {
                        path: 'dashboard/epi-3yr',
                        element: <EpiDashboard3Yr />,
                      },
                      {
                        path: 'dashboard/epi-5yr',
                        element: <EpiDashboard5Yr />,
                      },
                      {
                        path: 'dashboard/comparison',
                        element: <YearComparison />,
                      },
                    ],
                  },
                  {
                    element: <ProtectedRoute allowedRoles={['admin', 'superadmin']} />,
                    children: [
                      {
                        path: 'admin',
                        element: <AdminDashboard />,
                      },
                    ],
                  },
                  {
                    element: <ProtectedRoute allowedHoscodes={['00588']} />,
                    children: [
                      {
                        path: 'upload',
                        element: <UploadDashboard />,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
]);
