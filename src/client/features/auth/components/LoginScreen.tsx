import { Navigate, useLocation, useSearchParams } from 'react-router';
import { signInProblemSchema, type SignInProblem } from '@shared/auth';
import { useAuth } from '../../../shared/contexts/AuthContext';

// Issue #159: one message for every Session End, whatever its cause (CONTEXT.md §51)
const SESSION_END_NOTICE = 'เซสชันสิ้นสุดแล้ว กรุณาเข้าสู่ระบบอีกครั้ง';

/** Why the Worker sent the browser back here without a Session (docs/features.md §1). */
const SIGN_IN_PROBLEMS: Record<SignInProblem, string> = {
  rejected: 'บัญชีนี้ถูกระงับสิทธิ์การเข้าใช้งาน กรุณาติดต่อผู้ดูแลระบบ',
  // Issue #175: names no Approval Status, because the stored value is not one
  invalid_status: 'ไม่สามารถเข้าสู่ระบบได้ เนื่องจากสถานะบัญชีไม่ถูกต้อง กรุณาติดต่อผู้ดูแลระบบ',
  unregistered: 'บัญชี Google นี้ยังไม่ได้ลงทะเบียนในระบบ กรุณาติดต่อผู้ดูแลระบบ',
  too_many: 'มีการเข้าสู่ระบบถี่เกินไป กรุณารอสักครู่แล้วลองใหม่',
  failed: 'Google Sign-In was unsuccessful.',
};

export function LoginScreen() {
  const { user, isLoading, sessionEnded } = useAuth();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  if (!isLoading && user) return <Navigate to="/dashboard" replace />;

  const problem = signInProblemSchema.safeParse(searchParams.get('signin')).data;
  // The Worker brings the page back in the address when a sign-in failed
  const from: unknown = location.state?.from ?? searchParams.get('returnTo');
  const signInUrl =
    typeof from === 'string'
      ? `/api/auth/google?${new URLSearchParams({ returnTo: from })}`
      : '/api/auth/google';

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
      <div className="max-w-md w-full bg-white rounded-3xl p-8 shadow-[0_8px_30px_rgb(0,0,0,0.04)] text-center">
        <div className="mb-8">
          <div className="w-16 h-16 bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center mx-auto mb-4 text-2xl font-bold">
            EPI
          </div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight mb-2">
            Welcome Back
          </h1>
          <p className="text-slate-500 text-[15px]">Sign in to manage EPI coverage data</p>
        </div>

        {sessionEnded && (
          <div className="mb-6 p-4 bg-muted text-ink-muted-80 rounded-xl text-sm font-medium">
            {SESSION_END_NOTICE}
          </div>
        )}

        {problem && (
          <div className="mb-6 p-4 bg-red-50 text-red-600 rounded-xl text-sm font-medium">
            {SIGN_IN_PROBLEMS[problem]}
          </div>
        )}

        <div className="flex justify-center">
          {/* A link, not a request: the Worker redirects the whole page to Google and back */}
          <a
            href={signInUrl}
            className="w-full max-w-[280px] bg-white border border-slate-200 text-slate-700 font-medium py-3 px-4 rounded-full flex items-center justify-center gap-3 hover:bg-slate-50 transition-colors shadow-sm"
          >
            <svg className="w-5 h-5" viewBox="0 0 24 24">
              <path
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                fill="#4285F4"
              />
              <path
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                fill="#34A853"
              />
              <path
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                fill="#FBBC05"
              />
              <path
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                fill="#EA4335"
              />
            </svg>
            Continue with Google
          </a>
        </div>
      </div>
    </div>
  );
}
