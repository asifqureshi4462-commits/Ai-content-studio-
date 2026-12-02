import React, { useState } from 'react';
import { KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api.ts';
import type { AuthStatus, AuthUser } from '../types.ts';
import { BrandMark } from './BrandMark.tsx';

interface AuthGateProps {
  status: AuthStatus;
  onAuthenticated: (user: AuthUser) => void;
  onShowOnboarding: () => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({ status, onAuthenticated, onShowOnboarding }) => {
  const [mode, setMode] = useState<'setup' | 'login' | 'reset'>(status.ownerClaimed ? 'login' : 'setup');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('Studio Owner');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [needs2FA, setNeeds2FA] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [issuedRecovery, setIssuedRecovery] = useState<string | null>(null);
  const [pendingUser, setPendingUser] = useState<AuthUser | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ token: string; recoveryCode: string; user: AuthUser }>('/auth/setup', {
        method: 'POST',
        body: JSON.stringify({ email, name, password }),
      });
      setAuthToken(res.token);
      setIssuedRecovery(res.recoveryCode);
      setPendingUser(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed');
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ token?: string; user?: AuthUser; requiresTwoFactor?: boolean }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password, totpCode: needs2FA ? totpCode : undefined }),
      });
      if (res.requiresTwoFactor) {
        setNeeds2FA(true);
        setInfo('Enter the 6-digit code from your authenticator app.');
      } else if (res.token && res.user) {
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; newRecoveryCode: string }>('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ email, recoveryCode, newPassword: password }),
      });
      setInfo(`Password updated. New recovery code: ${res.newRecoveryCode}. You can sign in now.`);
      setMode('login');
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password reset failed');
    } finally {
      setBusy(false);
    }
  };

  if (issuedRecovery && pendingUser) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#090D16] flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 sm:p-8 shadow-xl">
          <div className="flex flex-col items-center text-center">
            <BrandMark size="lg" />
            <h2 className="mt-5 text-xl font-bold text-slate-900 dark:text-white">Save Your Owner Recovery Code</h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              Store this one-time code safely. You will need it if you ever reset your studio password.
            </p>
            <div className="mt-5 w-full rounded-xl bg-slate-100 dark:bg-[#090D16] border border-slate-200 dark:border-slate-800 p-4 font-mono text-lg font-semibold tracking-widest text-cyan-600 dark:text-cyan-400 select-all">
              {issuedRecovery}
            </div>
            <button
              type="button"
              onClick={() => onAuthenticated(pendingUser)}
              className="mt-6 w-full rounded-lg bg-cyan-600 py-3 text-sm font-medium text-white hover:bg-cyan-500 transition-colors min-h-[44px]"
            >
              Continue to Studio
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#090D16] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 sm:p-8 shadow-xl">
        <div className="flex flex-col items-center text-center mb-6">
          <BrandMark size="lg" />
          <h1 className="mt-4 text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            {mode === 'setup' ? 'Claim Studio Owner Account' : mode === 'reset' ? 'Reset Owner Password' : 'NEXORA AI — Owner Sign In'}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            AI Creator Growth Studio · Private Owner Access
          </p>
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-600 dark:text-red-300">
            {error}
          </div>
        )}
        {info && (
          <div className="mb-4 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3.5 py-2.5 text-xs text-cyan-700 dark:text-cyan-300">
            {info}
          </div>
        )}

        {mode === 'setup' && (
          <form onSubmit={handleSetup} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Owner Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Owner Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="owner@yourdomain.com"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Password (min 8 chars)</label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-600 py-3 text-sm font-medium text-white hover:bg-cyan-500 disabled:opacity-50 transition-colors min-h-[44px]"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{busy ? 'Creating Owner Account...' : 'Create Owner Account'}</span>
            </button>
          </form>
        )}

        {mode === 'login' && (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Owner Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
            </div>
            {needs2FA && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">6-Digit 2FA Code</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3.5 py-2.5 text-sm font-mono tracking-widest text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
                />
              </div>
            )}
            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-600 py-3 text-sm font-medium text-white hover:bg-cyan-500 disabled:opacity-50 transition-colors min-h-[44px]"
            >
              <Lock className="w-4 h-4" />
              <span>{busy ? 'Signing In...' : 'Sign In'}</span>
            </button>
          </form>
        )}

        {mode === 'reset' && (
          <form onSubmit={handleReset} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Owner Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Recovery Code</label>
              <input
                type="text"
                required
                value={recoveryCode}
                onChange={(e) => setRecoveryCode(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3.5 py-2.5 text-sm font-mono uppercase text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">New Password (min 8 chars)</label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-600 py-3 text-sm font-medium text-white hover:bg-cyan-500 disabled:opacity-50 transition-colors min-h-[44px]"
            >
              <KeyRound className="w-4 h-4" />
              <span>{busy ? 'Resetting...' : 'Reset Password'}</span>
            </button>
          </form>
        )}

        <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          {mode === 'login' && (
            <button type="button" onClick={() => setMode('reset')} className="hover:text-cyan-500 min-h-[36px]">
              Forgot password?
            </button>
          )}
          {mode === 'reset' && (
            <button type="button" onClick={() => setMode('login')} className="hover:text-cyan-500 min-h-[36px]">
              Back to Sign In
            </button>
          )}
          {mode === 'setup' && status.envPasscodeConfigured && (
            <button type="button" onClick={() => setMode('login')} className="hover:text-cyan-500 min-h-[36px]">
              Use Env Passcode
            </button>
          )}
          <button type="button" onClick={onShowOnboarding} className="hover:text-cyan-500 min-h-[36px]">
            Platform Tour
          </button>
        </div>
      </div>
    </div>
  );
};
