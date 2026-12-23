import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from 'react';
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { SessionUser } from '@shared/auth';
import { fetchSession, signOut } from '../lib/api';

interface AuthContextType {
  user: SessionUser | null;
  /** The Worker has not said yet who is signed in. */
  isLoading: boolean;
  /** The Worker did not answer who is signed in, so nobody knows. Not a sign-out (CONTEXT.md §50). */
  sessionUnknown: boolean;
  retrySession: () => void;
  /** Issue #159: the server ended this Session without a Sign-out (a Session End, CONTEXT.md §51). Held in memory only. */
  sessionEnded: boolean;
  /** Rejects when the Worker did not confirm the Sign-out: the User is then still shown as signed in. */
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

const isSameUser = (a: SessionUser | null, b: SessionUser | null) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Who is signed in, as the Worker says (Issue #239). The Session itself is in a cookie that this code
 * cannot read, so it is asked for on load and whenever the User comes back to this tab or window.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [sessionUnknown, setSessionUnknown] = useState(false);
  const [sessionEnded, setSessionEnded] = useState(false);
  // The last known answer, updated synchronously; `undefined` until there is one
  const known = useRef<SessionUser | null | undefined>(undefined);
  // Counts questions and changes, so an answer that something newer has overtaken is ignored
  const latest = useRef(0);
  // Issue #200 (ADR-0014): every cached API read is dropped when the signed-in state changes, so a
  // Facility Breakdown fetched while signed in never stays on the public dashboard after it ends
  const queryClient = useQueryClient();

  const setKnown = useCallback(
    (next: SessionUser | null) => {
      const previous = known.current;
      known.current = next;
      latest.current += 1;
      if (previous !== undefined && !isSameUser(previous, next)) queryClient.clear();
      setUser(next);
      setIsLoading(false);
      setSessionUnknown(false);
    },
    [queryClient],
  );

  const askWhoIsSignedIn = useCallback(async () => {
    const question = ++latest.current;
    try {
      const answer = await fetchSession();
      if (question !== latest.current) return;
      // Another tab signed out, which also removed the cookie from this one
      if (known.current && !answer) setSessionEnded(true);
      if (answer) setSessionEnded(false);
      setKnown(answer);
    } catch (error) {
      // A 401 is already handled by the listener below, and a known User stays signed in
      if (question !== latest.current || known.current !== undefined) return;
      console.error('Could not read the Session:', error);
      setSessionUnknown(true);
      setIsLoading(false);
    }
  }, [setKnown]);

  useEffect(() => {
    const handleUnauthorized = () => {
      // Not after a Sign-out. Before the first answer, it means the browser held a Session that ended.
      if (known.current !== null) {
        setSessionEnded(true);
        queryClient.clear(); // setKnown does not when this is the first answer
      }
      setKnown(null);
    };
    // Two windows side by side are both visible all the time, so only `focus` tells that the User came back
    const handleReturn = () => {
      if (document.visibilityState === 'visible') askWhoIsSignedIn();
    };

    window.addEventListener('auth:unauthorized', handleUnauthorized);
    document.addEventListener('visibilitychange', handleReturn);
    window.addEventListener('focus', handleReturn);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set only when the answer arrives
    askWhoIsSignedIn();
    return () => {
      window.removeEventListener('auth:unauthorized', handleUnauthorized);
      document.removeEventListener('visibilitychange', handleReturn);
      window.removeEventListener('focus', handleReturn);
    };
  }, [askWhoIsSignedIn, setKnown, queryClient]);

  const retrySession = useCallback(() => {
    setIsLoading(true);
    askWhoIsSignedIn();
  }, [askWhoIsSignedIn]);

  const logout = useCallback(async () => {
    await signOut();
    setSessionEnded(false); // a request that met the Sign-out half-way may have said otherwise
    setKnown(null);
  }, [setKnown]);

  const value = useMemo(
    () => ({ user, isLoading, sessionUnknown, retrySession, sessionEnded, logout }),
    [user, isLoading, sessionUnknown, retrySession, sessionEnded, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
