import { useEffect, useRef } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../contexts/AuthContext';

/**
 * Issue #159: a Session End (CONTEXT.md §51) takes the User to the LoginScreen from any route, including
 * the public dashboard. It wraps every route so it stays mounted on /login: the redirect fires once per
 * Session End and the User may still leave the LoginScreen afterwards.
 */
export function SessionEndRedirect() {
  const { sessionEnded } = useAuth();
  const navigate = useNavigate();
  // A ref, because moving between pages must not fire the redirect again
  const location = useLocation();
  const page = useRef(location);
  useEffect(() => {
    page.current = location;
  }, [location]);

  useEffect(() => {
    if (!sessionEnded) return;
    const { pathname, search } = page.current;
    const from = pathname === '/login' ? undefined : pathname + search;
    navigate('/login', { replace: true, state: { from } });
  }, [sessionEnded, navigate]);

  return <Outlet />;
}
