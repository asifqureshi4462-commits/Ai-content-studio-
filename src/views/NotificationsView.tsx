import React, { useEffect, useState } from 'react';
import { Bell, CheckCheck, RefreshCw, Send, Sparkles } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';

interface NotificationsViewProps {
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  onUnreadCountChange: (count: number) => void;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export const NotificationsView: React.FC<NotificationsViewProps> = ({
  onNotify,
  onUnreadCountChange,
}) => {
  const [notifications, setNotifications] = useState<any[]>([]);
  const [telegramConfigured, setTelegramConfigured] = useState(false);
  const [vapidPublicKey, setVapidPublicKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [dispatching, setDispatching] = useState(false);

  const [inAppEnabled, setInAppEnabled] = useState(true);
  const [webPushEnabled, setWebPushEnabled] = useState(false);
  const [telegramEnabled, setTelegramEnabled] = useState(false);
  const [dailyReportTime, setDailyReportTime] = useState('08:15');
  const [notifyFailures, setNotifyFailures] = useState(true);
  const [notifyApprovals, setNotifyApprovals] = useState(true);

  const loadData = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        notifications: any[];
        preferences: any;
        telegramConfigured: boolean;
        webPushVapidPublicKey: string | null;
      }>('/notifications');
      const list = res.notifications || [];
      setNotifications(list);
      onUnreadCountChange(list.filter((n) => !n.is_read).length);
      setTelegramConfigured(Boolean(res.telegramConfigured));
      setVapidPublicKey(res.webPushVapidPublicKey || null);

      if (res.preferences) {
        setInAppEnabled(Boolean(res.preferences.in_app_enabled));
        setWebPushEnabled(Boolean(res.preferences.web_push_enabled));
        setTelegramEnabled(Boolean(res.preferences.telegram_enabled));
        setDailyReportTime(res.preferences.daily_report_time || '08:15');
        setNotifyFailures(Boolean(res.preferences.notify_failures));
        setNotifyApprovals(Boolean(res.preferences.notify_approvals));
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to load notifications');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleMarkRead = async (id: number) => {
    try {
      await apiFetch(`/notifications/${id}/read`, { method: 'POST' });
      const updated = notifications.map((n) => (n.id === id ? { ...n, is_read: 1 } : n));
      setNotifications(updated);
      onUnreadCountChange(updated.filter((n) => !n.is_read).length);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to mark notification read');
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await apiFetch('/notifications/read-all', { method: 'POST' });
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
      onUnreadCountChange(0);
      onNotify('info', 'All notifications marked read.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to mark all read');
    }
  };

  const handleSavePrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPrefs(true);
    try {
      await apiFetch('/notifications/preferences', {
        method: 'PUT',
        body: JSON.stringify({
          inAppEnabled,
          webPushEnabled,
          telegramEnabled,
          dailyReportTime,
          notifyFailures,
          notifyApprovals,
        }),
      });
      onNotify('success', 'Notification preferences saved.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save preferences');
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleEnableWebPush = async () => {
    if (!vapidPublicKey) {
      onNotify('error', 'Server VAPID_PUBLIC_KEY is not configured in environment.');
      return;
    }
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      onNotify('error', 'Web Push is not supported by this browser.');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        onNotify('error', 'Browser notification permission was denied.');
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const appServerKey = urlBase64ToUint8Array(vapidPublicKey);
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey.buffer as ArrayBuffer,
      });
      await apiFetch('/notifications/push-subscribe', {
        method: 'POST',
        body: JSON.stringify({ subscription: sub.toJSON() }),
      });
      setWebPushEnabled(true);
      onNotify('success', 'Web Push subscription registered for this device.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to subscribe to Web Push');
    }
  };

  const handleDailyReport = async () => {
    setDispatching(true);
    try {
      await apiFetch('/notifications/daily-report', { method: 'POST' });
      onNotify('success', 'Daily growth report generated and dispatched.');
      await loadData();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Daily report failed');
    } finally {
      setDispatching(false);
    }
  };

  const handleTest = async () => {
    setDispatching(true);
    try {
      await apiFetch('/notifications/test', { method: 'POST' });
      onNotify('success', 'Test notification dispatched.');
      await loadData();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Test notification failed');
    } finally {
      setDispatching(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Daily AI recommendations, failure alerts, and Asia/Kolkata scheduled reports via In-App, Web Push, and Telegram.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={dispatching}
            onClick={handleTest}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3.5 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px]"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send Test</span>
          </button>
          <button
            type="button"
            disabled={dispatching}
            onClick={handleDailyReport}
            className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-cyan-500 min-h-[40px]"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Run Daily Report Now</span>
          </button>
        </div>
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        {/* Feed */}
        <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Bell className="w-4 h-4 text-cyan-500" />
              <span>Notification Feed</span>
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="inline-flex items-center gap-1 text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline min-h-[36px]"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>Mark All Read</span>
              </button>
              <button
                type="button"
                onClick={loadData}
                aria-label="Refresh notifications"
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {loading ? (
            <div className="space-y-3 animate-pulse">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-20 rounded-lg bg-slate-200 dark:bg-slate-800/60" />
              ))}
            </div>
          ) : notifications.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              No notifications yet. Trigger a test or daily report to inspect delivery.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {notifications.map((n) => (
                <div
                  key={n.id}
                  className={`py-3.5 flex items-start justify-between gap-3 ${
                    n.is_read ? 'opacity-70' : ''
                  }`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                      <span
                        className={
                          n.severity === 'error'
                            ? 'text-red-500'
                            : n.severity === 'warning'
                              ? 'text-amber-500'
                              : 'text-cyan-500'
                        }
                      >
                        {n.severity.toUpperCase()}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-500">{n.category}</span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-500">{n.created_at}</span>
                    </div>
                    <div className="text-sm font-medium text-slate-900 dark:text-white">{n.title}</div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                      {n.body}
                    </p>
                  </div>

                  {!n.is_read && (
                    <button
                      type="button"
                      onClick={() => handleMarkRead(n.id)}
                      className="text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline shrink-0 min-h-[36px] px-2"
                    >
                      Mark Read
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Channel Preferences */}
        <form
          onSubmit={handleSavePrefs}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4 h-fit"
        >
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Delivery Preferences</h2>

          <label className="flex items-center justify-between gap-3 text-xs py-1">
            <span>In-App Notification Center</span>
            <input
              type="checkbox"
              checked={inAppEnabled}
              onChange={(e) => setInAppEnabled(e.target.checked)}
              className="w-4 h-4 accent-cyan-500"
            />
          </label>

          <div className="space-y-2 py-1">
            <label className="flex items-center justify-between gap-3 text-xs">
              <span>Browser / PWA Web Push</span>
              <input
                type="checkbox"
                checked={webPushEnabled}
                onChange={(e) => setWebPushEnabled(e.target.checked)}
                className="w-4 h-4 accent-cyan-500"
              />
            </label>
            <button
              type="button"
              onClick={handleEnableWebPush}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px]"
            >
              {vapidPublicKey ? 'Subscribe This Device to Web Push' : 'VAPID Keys Not Configured on Server'}
            </button>
          </div>

          <div className="space-y-1 py-1">
            <label className="flex items-center justify-between gap-3 text-xs">
              <span>Telegram Bot Dispatch</span>
              <input
                type="checkbox"
                checked={telegramEnabled}
                onChange={(e) => setTelegramEnabled(e.target.checked)}
                className="w-4 h-4 accent-cyan-500"
              />
            </label>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {telegramConfigured
                ? 'Server TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID detected.'
                : 'Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in server .env to enable.'}
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Daily Report Time (Asia/Kolkata)
            </label>
            <input
              type="time"
              value={dailyReportTime}
              onChange={(e) => setDailyReportTime(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2 text-sm font-mono min-h-[44px]"
            />
          </div>

          <label className="flex items-center justify-between gap-3 text-xs py-1">
            <span>Publishing / AI Failure Alerts</span>
            <input
              type="checkbox"
              checked={notifyFailures}
              onChange={(e) => setNotifyFailures(e.target.checked)}
              className="w-4 h-4 accent-cyan-500"
            />
          </label>

          <label className="flex items-center justify-between gap-3 text-xs py-1">
            <span>Pending Approval Reminders</span>
            <input
              type="checkbox"
              checked={notifyApprovals}
              onChange={(e) => setNotifyApprovals(e.target.checked)}
              className="w-4 h-4 accent-cyan-500"
            />
          </label>

          <button
            type="submit"
            disabled={savingPrefs}
            className="w-full rounded-lg bg-cyan-600 py-2.5 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-50 min-h-[44px]"
          >
            {savingPrefs ? 'Saving...' : 'Save Preferences'}
          </button>
        </form>
      </div>
    </div>
  );
};
