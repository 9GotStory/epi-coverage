import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, Navigate, useNavigate } from 'react-router';
import { useAuth } from '../../../shared/contexts/AuthContext';
import { fetchRegistration, LostResponseError, register } from '../../../shared/lib/api';

/** A person who signed in with Google and has no account yet chooses their Facility (Issue #240). */
export function FirstTimeSetup() {
  const { user, isLoading } = useAuth();
  const navigate = useNavigate();
  const [selectedHoscode, setSelectedHoscode] = useState('');
  const registration = useQuery({
    queryKey: ['registration'],
    queryFn: fetchRegistration,
    gcTime: 0, // it ends when it is used, so coming back to this page must ask again
  });
  const submission = useMutation({
    mutationFn: register,
    onSuccess: () => navigate('/pending', { replace: true }),
  });

  if (isLoading || registration.isPending)
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    );
  if (user) return <Navigate to="/dashboard" replace />;
  // Opened without a sign-in with Google, or too long after it
  if (registration.data === null) return <Navigate to="/login" replace />;

  const facilities = registration.data?.facilities ?? [];
  const problem =
    registration.error?.message ??
    (facilities.length === 0
      ? 'Failed to load facilities list. Please contact admin.'
      : submission.error?.message);
  // The account may exist already, so the outcome comes before another request (ADR-0018)
  const outcomeUnknown = submission.error instanceof LostResponseError;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    submission.mutate(selectedHoscode);
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
      <div className="max-w-md w-full bg-white rounded-3xl p-8 shadow-[0_8px_30px_rgb(0,0,0,0.04)]">
        <div className="mb-8 text-center">
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight mb-2">
            Complete Profile
          </h1>
          <p className="text-slate-500 text-[15px]">
            Select your facility to finish setting up your account.
          </p>
        </div>

        {problem && (
          <div
            role="alert"
            className="mb-6 p-4 bg-red-50 text-red-600 rounded-xl text-sm font-medium text-center"
          >
            {problem}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="space-y-2">
            <label htmlFor="facility" className="block text-sm font-medium text-slate-700">
              Facility (รพ.สต.)
            </label>
            <select
              id="facility"
              value={selectedHoscode}
              onChange={(e) => setSelectedHoscode(e.target.value)}
              className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-white text-slate-900 focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all"
              disabled={submission.isPending}
            >
              <option value="">-- Select Facility --</option>
              {facilities.map((facility) => (
                <option key={facility.hoscode} value={facility.hoscode}>
                  [{facility.hoscode}] {facility.hosname}
                </option>
              ))}
            </select>
          </div>

          <button
            type="submit"
            disabled={submission.isPending || outcomeUnknown || !selectedHoscode}
            className="w-full bg-primary text-white py-3 rounded-full font-medium hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex justify-center items-center"
          >
            {submission.isPending ? (
              <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
            ) : (
              'Submit Request'
            )}
          </button>
        </form>

        {/* Signing in again shows whether the account exists, also after a Lost Response (CONTEXT.md §50) */}
        {problem && (
          <Link
            to="/login"
            replace
            className="mt-4 block w-full bg-slate-100 text-slate-700 py-3 rounded-full font-medium text-center hover:bg-slate-200 transition-colors"
          >
            Return to Login
          </Link>
        )}
      </div>
    </div>
  );
}
