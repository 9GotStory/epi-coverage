import { useState } from 'react';
import { useLocation, useNavigate, Navigate } from 'react-router-dom';
import { fetchApi } from '../../../shared/lib/api';
import { errorMessage } from '../../../shared/utils/errorMessage';
import { clearRegistrationToken, heldRegistrationToken } from '../registrationToken';

import { useAuth } from '../../../shared/contexts/AuthContext';

/** Facility identifiers are strings — never numerically normalized (leading zeroes). */
interface RegistrationFacility {
  hoscode: string;
  hosname: string;
}

export function FirstTimeSetup() {
  const { user, isLoading: authLoading } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  // Both come from the sign-in that found no account: an unregistered account has no Session to
  // read Facilities with, and the server reads the identity from Google with this token.
  // Read once: releasing the token after a successful registration must not send this page to sign-in.
  const [accessToken] = useState(heldRegistrationToken);
  const facilities: RegistrationFacility[] = Array.isArray(location.state?.facilities)
    ? location.state.facilities
    : [];

  const [selectedHoscode, setSelectedHoscode] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(
    facilities.length > 0 ? '' : 'Failed to load facilities list. Please contact admin.',
  );

  // Redirect if already logged in and not in setup phase
  if (!authLoading && user) {
    if (user.status === 'pending') return <Navigate to="/pending" replace />;
    if (user.status === 'approved') return <Navigate to="/dashboard" replace />;
  }
  // Opened directly or reloaded: there is no token to register with, so sign in again
  if (!accessToken) return <Navigate to="/login" replace />;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedHoscode) {
      setError('Please select your facility.');
      return;
    }

    setIsLoading(true);
    setError('');

    try {
      // Only the chosen Facility is the browser's to say; identity, id, role and status are the server's
      const res = await fetchApi('createUser', { accessToken, hoscode: selectedHoscode });
      if (res.data && res.data.success) {
        clearRegistrationToken();
        navigate('/pending', { replace: true });
      } else {
        throw new Error(res.data?.error || 'Failed to create account');
      }
    } catch (err) {
      setError(errorMessage(err, 'An error occurred.'));
    } finally {
      setIsLoading(false);
    }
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

        {error && (
          <div className="mb-6 p-4 bg-red-50 text-red-600 rounded-xl text-sm font-medium text-center">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="space-y-2">
            <label className="block text-sm font-medium text-slate-700">Facility (รพ.สต.)</label>
            <select
              value={selectedHoscode}
              onChange={(e) => setSelectedHoscode(e.target.value)}
              className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-white text-slate-900 focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all"
              disabled={isLoading}
            >
              <option value="">-- Select Facility --</option>
              {facilities.map((f) => (
                <option key={f.hoscode} value={f.hoscode}>
                  [{f.hoscode}] {f.hosname}
                </option>
              ))}
            </select>
          </div>

          <button
            type="submit"
            disabled={isLoading || !selectedHoscode}
            className="w-full bg-primary text-white py-3 rounded-full font-medium hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex justify-center items-center"
          >
            {isLoading ? (
              <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
            ) : (
              'Submit Request'
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
