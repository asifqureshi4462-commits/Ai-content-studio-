import React, { useEffect, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Database,
  ExternalLink,
  KeyRound,
  Link2,
  Lock,
  RefreshCw,
  Shield,
  Unlink,
} from 'lucide-react';
import { apiDownloadBlob, apiFetch } from '../lib/api.ts';
import type { AuthUser, SocialPlatformEntry, StudioLanguage } from '../types.ts';

interface SettingsViewProps {
  user: AuthUser;
  onUserUpdated: (user: AuthUser) => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ user, onUserUpdated, onNotify }) => {
  const [platforms, setPlatforms] = useState<SocialPlatformEntry[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Account Preferences
  const [ownerName, setOwnerName] = useState(user.name);
  const [preferredLanguage, setPreferredLanguage] = useState<StudioLanguage>(user.preferredLanguage);
  const [savingPrefs, setSavingPrefs] = useState(false);

  // Password Change
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [changingPw, setChangingPw] = useState(false);

  // 2FA TOTP Setup
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(user.twoFactorEnabled);
  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [totpUri, setTotpUri] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [busy2fa, setBusy2fa] = useState(false);

  const [actionBusy, setActionBusy] = useState<string | null>(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [socialRes, setRes] = await Promise.all([
        apiFetch<{ platforms: SocialPlatformEntry[] }>('/social-accounts'),
        apiFetch<{ settings: Record<string, string>; auditLogs: any[]; user: any }>('/settings'),
      ]);
      setPlatforms(socialRes.platforms || []);
      setSettings(setRes.settings || {});
      setAuditLogs(setRes.auditLogs || []);
      if (setRes.user) {
        setTwoFactorEnabled(Boolean(setRes.user.two_factor_enabled));
        setOwnerName(setRes.user.name || user.name);
        setPreferredLanguage((setRes.user.preferred_language as StudioLanguage) || 'English');
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleOAuthConnect = async (platform: string) => {
    setActionBusy(`connect:${platform}`);
    try {
      const res = await apiFetch<{ authUrl: string }>(`/social-accounts/${platform}/connect-url`, {
        method: 'POST',
      });
      window.location.assign(res.authUrl);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Cannot start OAuth flow');
      setActionBusy(null);
    }
  };

  const handleSocialAction = async (platform: string, action: 'health' | 'refresh' | 'sync' | 'disconnect') => {
    setActionBusy(`${action}:${platform}`);
    try {
      if (action === 'disconnect') {
        await apiFetch(`/social-accounts/${platform}`, { method: 'DELETE' });
        onNotify('info', `Disconnected ${platform}.`);
      } else {
        const res = await apiFetch<any>(`/social-accounts/${platform}/${action}`, { method: 'POST' });
        onNotify('success', res.message || `${platform} ${action} completed.`);
      }
      await loadAll();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : `${platform} ${action} failed`);
    } finally {
      setActionBusy(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPrefs(true);
    try {
      await apiFetch('/settings', {
        method: 'PUT',
        body: JSON.stringify({
          name: ownerName,
          preferredLanguage,
          settings,
        }),
      });
      onUserUpdated({ ...user, name: ownerName, preferredLanguage });
      onNotify('success', 'Studio settings & IST schedule preferences updated.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setChangingPw(true);
    try {
      await apiFetch('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      onNotify('success', 'Owner password updated.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Password change failed');
    } finally {
      setChangingPw(false);
    }
  };

  const handleSetup2FA = async () => {
    setBusy2fa(true);
    try {
      const res = await apiFetch<{ secret: string; otpauthUri: string }>('/auth/2fa/setup', { method: 'POST' });
      setTotpSecret(res.secret);
      setTotpUri(res.otpauthUri);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to initialize 2FA');
    } finally {
      setBusy2fa(false);
    }
  };

  const handleEnable2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy2fa(true);
    try {
      await apiFetch('/auth/2fa/enable', {
        method: 'POST',
        body: JSON.stringify({ code: totpCode }),
      });
      setTwoFactorEnabled(true);
      setTotpSecret(null);
      setTotpUri(null);
      setTotpCode('');
      onUserUpdated({ ...user, twoFactorEnabled: true });
      onNotify('success', 'Two-factor authentication enabled.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to verify 2FA code');
    } finally {
      setBusy2fa(false);
    }
  };

  const handleDisable2FA = async () => {
    setBusy2fa(true);
    try {
      await apiFetch('/auth/2fa/disable', { method: 'POST' });
      setTwoFactorEnabled(false);
      onUserUpdated({ ...user, twoFactorEnabled: false });
      onNotify('info', 'Two-factor authentication disabled.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to disable 2FA');
    } finally {
      setBusy2fa(false);
    }
  };

  const handleDownloadBackup = async () => {
    try {
      await apiDownloadBlob('/settings/backup', `creator-studio-backup-${new Date().toISOString().slice(0, 10)}.json`);
      onNotify('success', 'Database JSON backup downloaded.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Backup download failed');
    }
  };

  const handleDownloadZip = async () => {
    try {
      await apiDownloadBlob('/settings/export-zip', 'ai-creator-growth-studio.zip');
      onNotify('success', 'Sanitized full source & deployment ZIP downloaded.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'ZIP export failed');
    }
  };

  if (loading) {
    return (
      <div className="space-y-4 animate-pulse">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-36 rounded-xl bg-slate-200 dark:bg-slate-800/60" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Social Account Manager */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Link2 className="w-4 h-4 text-cyan-500" />
              <span>Official Social Account Connections</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Connect YouTube, Instagram Business, and Facebook Pages via official OAuth 2.0. Tokens are encrypted at rest.
            </p>
          </div>
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>

        <div className="grid md:grid-cols-3 gap-4">
          {platforms.map((entry) => {
            const acc = entry.account;
            return (
              <div
                key={entry.platform}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold uppercase tracking-wide text-slate-900 dark:text-white">
                      {entry.platform}
                    </span>
                    <span
                      className={`font-mono text-xs ${
                        acc?.status === 'connected'
                          ? 'text-emerald-500'
                          : acc?.status === 'expired'
                            ? 'text-amber-500'
                            : 'text-slate-500'
                      }`}
                    >
                      {acc ? acc.status : 'disconnected'}
                    </span>
                  </div>

                  {acc ? (
                    <div className="text-xs space-y-1">
                      <div className="font-medium text-slate-800 dark:text-slate-200">{acc.account_name}</div>
                      {acc.handle && <div className="text-slate-500">{acc.handle}</div>}
                      <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {Number(acc.follower_count || 0).toLocaleString()} followers
                      </div>
                      {acc.health_message && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{acc.health_message}</div>
                      )}
                    </div>
                  ) : (
                    <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
                      <p>
                        {entry.credentialsConfigured
                          ? 'OAuth credentials detected. Ready to authorize.'
                          : `Missing env credentials: ${entry.missingEnvVars.join(', ')}`}
                      </p>
                      <div className="text-[11px] font-mono break-all text-slate-400">
                        Redirect URI: {entry.redirectUri}
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  {!acc || acc.status === 'expired' ? (
                    <button
                      type="button"
                      disabled={actionBusy === `connect:${entry.platform}`}
                      onClick={() => handleOAuthConnect(entry.platform)}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-cyan-600 py-2.5 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-50 min-h-[40px]"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{acc?.status === 'expired' ? 'Reconnect OAuth' : 'Connect Official OAuth'}</span>
                    </button>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={Boolean(actionBusy)}
                        onClick={() => handleSocialAction(entry.platform, 'sync')}
                        className="rounded-lg bg-cyan-600 py-2 text-xs font-medium text-white hover:bg-cyan-500 min-h-[38px]"
                      >
                        Sync Analytics
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(actionBusy)}
                        onClick={() => handleSocialAction(entry.platform, 'health')}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[38px]"
                      >
                        Health Check
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(actionBusy)}
                        onClick={() => handleSocialAction(entry.platform, 'refresh')}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[38px]"
                      >
                        Refresh Token
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(actionBusy)}
                        onClick={() => handleSocialAction(entry.platform, 'disconnect')}
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-red-500/30 text-red-500 py-2 text-xs font-medium hover:bg-red-500/10 min-h-[38px]"
                      >
                        <Unlink className="w-3 h-3" />
                        <span>Disconnect</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Studio Preferences & Schedules + Security */}
      <div className="grid lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleSaveSettings}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Owner & Schedule Preferences</h2>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">Owner Name</label>
              <input
                type="text"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2 text-sm min-h-[44px]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Default Studio Language
              </label>
              <select
                value={preferredLanguage}
                onChange={(e) => setPreferredLanguage(e.target.value as StudioLanguage)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2 text-sm min-h-[44px]"
              >
                <option value="English">English</option>
                <option value="Hindi">Hindi</option>
                <option value="Hinglish">Hinglish</option>
              </select>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Timezone (Fixed IST)
              </label>
              <input
                type="text"
                readOnly
                value={settings.timezone || 'Asia/Kolkata'}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#090D16] px-3 py-2 text-sm font-mono text-slate-500 min-h-[44px]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Data Retention (Days)
              </label>
              <input
                type="number"
                value={settings.retention_days || '180'}
                onChange={(e) => setSettings({ ...settings, retention_days: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2 text-sm font-mono min-h-[44px]"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Cron: Topic Research (IST)
              </label>
              <input
                type="text"
                value={settings.cron_topic_research || '0 8 * * *'}
                onChange={(e) => setSettings({ ...settings, cron_topic_research: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2 text-xs font-mono min-h-[40px]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Cron: Daily Report (IST)
              </label>
              <input
                type="text"
                value={settings.cron_daily_report || '15 8 * * *'}
                onChange={(e) => setSettings({ ...settings, cron_daily_report: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2 text-xs font-mono min-h-[40px]"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={savingPrefs}
            className="rounded-lg bg-cyan-600 px-5 py-2.5 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-50 min-h-[44px]"
          >
            {savingPrefs ? 'Saving...' : 'Save Studio Settings'}
          </button>
        </form>

        {/* Security & 2FA */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Shield className="w-4 h-4 text-cyan-500" />
            <span>Owner Security & Two-Factor Auth (TOTP)</span>
          </h2>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090D16] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium">Authenticator App 2FA</span>
              <span className={`font-mono text-xs ${twoFactorEnabled ? 'text-emerald-500' : 'text-slate-500'}`}>
                {twoFactorEnabled ? 'Enabled' : 'Disabled'}
              </span>
            </div>

            {twoFactorEnabled ? (
              <button
                type="button"
                disabled={busy2fa}
                onClick={handleDisable2FA}
                className="rounded-lg border border-red-500/30 px-3.5 py-2 text-xs font-medium text-red-500 hover:bg-red-500/10 min-h-[40px]"
              >
                Disable 2FA
              </button>
            ) : !totpSecret ? (
              <button
                type="button"
                disabled={busy2fa}
                onClick={handleSetup2FA}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px]"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Set Up TOTP 2FA</span>
              </button>
            ) : (
              <form onSubmit={handleEnable2FA} className="space-y-3">
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  Add this Base32 secret to Google Authenticator / 1Password / Authy:
                </div>
                <div className="rounded bg-white dark:bg-[#111827] border border-slate-300 dark:border-slate-700 p-2.5 font-mono text-xs select-all break-all">
                  {totpSecret}
                </div>
                {totpUri && (
                  <div className="text-[11px] font-mono text-slate-500 break-all">{totpUri}</div>
                )}
                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="6-digit code"
                    className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] px-3 py-2 text-sm font-mono min-h-[40px]"
                  />
                  <button
                    type="submit"
                    disabled={busy2fa}
                    className="rounded-lg bg-cyan-600 px-4 py-2 text-xs font-medium text-white hover:bg-cyan-500 min-h-[40px]"
                  >
                    Verify & Enable
                  </button>
                </div>
              </form>
            )}
          </div>

          <form onSubmit={handleChangePassword} className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              <span>Change Owner Password</span>
            </div>
            <div className="grid sm:grid-cols-2 gap-2.5">
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Current password"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2 text-sm min-h-[42px]"
              />
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (8+ chars)"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2 text-sm min-h-[42px]"
              />
            </div>
            <button
              type="submit"
              disabled={changingPw}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px]"
            >
              {changingPw ? 'Updating...' : 'Update Password'}
            </button>
          </form>
        </div>
      </div>

      {/* Backups & Export */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            <span>Backups & Deployment Package</span>
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Export sanitized studio database JSON or download the complete source & Docker/VPS deployment archive (secrets excluded).
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleDownloadBackup}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[44px]"
          >
            <Database className="w-4 h-4 text-cyan-500" />
            <span>Download JSON Backup</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadZip}
            className="inline-flex items-center gap-2 rounded-lg bg-cyan-600 px-4 py-2.5 text-xs font-medium text-white hover:bg-cyan-500 min-h-[44px]"
          >
            <Archive className="w-4 h-4" />
            <span>Download Full Source ZIP</span>
          </button>
        </div>
      </section>

      {/* Audit Logs */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Security & Activity Audit Log</h2>
        {auditLogs.length === 0 ? (
          <p className="text-xs text-slate-500">No audit events recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 pr-4">Timestamp</th>
                  <th className="py-2 pr-4">Action</th>
                  <th className="py-2 pr-4">Resource</th>
                  <th className="py-2">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-4 text-slate-500 whitespace-nowrap">{log.created_at}</td>
                    <td className="py-2 pr-4 text-cyan-600 dark:text-cyan-400">{log.action}</td>
                    <td className="py-2 pr-4">
                      {log.resource_type || '—'} {log.resource_id ? `#${log.resource_id}` : ''}
                    </td>
                    <td className="py-2 text-slate-600 dark:text-slate-300">{log.details || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
