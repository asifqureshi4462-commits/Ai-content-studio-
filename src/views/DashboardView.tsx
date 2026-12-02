import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, Bell, CheckCircle2, Cpu, Link2, RefreshCw } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiFetch } from '../lib/api.ts';
import type { NavSection } from '../types.ts';

interface DashboardViewProps {
  onNavigate: (section: NavSection) => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({ onNavigate, onNotify }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const loadDashboard = async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/dashboard');
      setData(res);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to load dashboard');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDashboard();
  }, []);

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-xl bg-slate-200 dark:bg-slate-800/60" />
          ))}
        </div>
        <div className="h-72 rounded-xl bg-slate-200 dark:bg-slate-800/60" />
      </div>
    );
  }

  const kpis = data?.kpis || {};
  const accounts = data?.accounts || [];
  const hasConnectedAccounts = accounts.length > 0;
  const growthSeries = data?.growthSeries || [];

  const statCards = [
    {
      label: 'YouTube Views',
      value: kpis.youtubeViews !== null && kpis.youtubeViews !== undefined ? Number(kpis.youtubeViews).toLocaleString() : '—',
      sub: accounts.some((a: any) => a.platform === 'youtube') ? 'Connected' : 'Account not connected',
    },
    {
      label: 'Instagram Reach',
      value: kpis.instagramReach !== null && kpis.instagramReach !== undefined ? Number(kpis.instagramReach).toLocaleString() : '—',
      sub: accounts.some((a: any) => a.platform === 'instagram') ? 'Connected' : 'Account not connected',
    },
    {
      label: 'Facebook Views',
      value: kpis.facebookViews !== null && kpis.facebookViews !== undefined ? Number(kpis.facebookViews).toLocaleString() : '—',
      sub: accounts.some((a: any) => a.platform === 'facebook') ? 'Connected' : 'Account not connected',
    },
    {
      label: 'Total Followers',
      value: Number(kpis.totalFollowers || 0).toLocaleString(),
      sub: `${kpis.pendingApprovals || 0} pending approvals · ${kpis.scheduledCount || 0} scheduled`,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Real-time overview across connected channels, pending owner approvals, and AI provider health.
          </p>
        </div>
        <button
          type="button"
          onClick={loadDashboard}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3.5 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors min-h-[40px]"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {statCards.map((card) => (
          <div
            key={card.label}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5"
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{card.label}</div>
            <div className="mt-2 text-2xl sm:text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {card.value}
            </div>
            <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 truncate">{card.sub}</div>
          </div>
        ))}
      </div>

      {/* Empty / Connect Prompt when no OAuth accounts connected yet */}
      {!hasConnectedAccounts && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Connect Your Social Channels
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
              No social accounts are connected yet. Link your official YouTube, Instagram, and Facebook accounts in Settings to pull live metrics, or import historical snapshots in Analytics.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="inline-flex items-center gap-2 rounded-lg bg-cyan-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-cyan-500 transition-colors whitespace-nowrap shrink-0 min-h-[44px]"
          >
            <Link2 className="w-4 h-4" />
            <span>Connect Accounts</span>
          </button>
        </div>
      )}

      {/* Main 2-Column Section: Growth Chart + AI & Approvals */}
      <div className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">Audience & Views Trajectory</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Historical daily snapshots stored in database
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="inline-flex items-center gap-1 text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline min-h-[36px]"
            >
              <span>Open Analytics</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {growthSeries.length === 0 ? (
            <div className="h-56 flex flex-col items-center justify-center text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg p-6">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">No historical snapshots yet</p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm">
                Sync a connected channel or record a verified analytics snapshot in the Analytics tab to visualize trends.
              </p>
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={growthSeries}>
                  <defs>
                    <linearGradient id="viewsFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#06B6D4" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#06B6D4" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" opacity={0.3} />
                  <XAxis dataKey="metric_date" tick={{ fontSize: 11 }} stroke="#64748B" />
                  <YAxis tick={{ fontSize: 11 }} stroke="#64748B" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0F172A',
                      borderColor: '#1E293B',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#F1F5F9',
                    }}
                  />
                  <Area type="monotone" dataKey="views" stroke="#06B6D4" strokeWidth={2} fill="url(#viewsFill)" name="Views" />
                  <Area type="monotone" dataKey="reach" stroke="#3B82F6" strokeWidth={2} fillOpacity={0} name="Reach" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Account Health & AI Providers */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-5">
          <div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Cpu className="w-4 h-4 text-cyan-500" />
                <span>AI Provider Health</span>
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('ai-providers')}
                className="text-xs text-cyan-600 dark:text-cyan-400 hover:underline"
              >
                Manage
              </button>
            </div>
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {(data?.aiProviders || []).map((p: any) => (
                <div key={p.slug} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-medium text-slate-800 dark:text-slate-200">{p.display_name}</span>
                    {p.is_primary ? (
                      <span className="ml-2 text-cyan-600 dark:text-cyan-400">· Primary</span>
                    ) : null}
                  </div>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {p.enabled ? p.health_status : 'disabled'}
                    {p.last_latency_ms ? ` · ${p.last_latency_ms}ms` : ''}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Bell className="w-4 h-4 text-blue-500" />
                <span>Latest Notifications</span>
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('notifications')}
                className="text-xs text-cyan-600 dark:text-cyan-400 hover:underline"
              >
                View All
              </button>
            </div>
            {(data?.latestNotifications || []).length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">No notifications recorded yet.</p>
            ) : (
              <div className="space-y-2.5">
                {data.latestNotifications.map((n: any) => (
                  <div key={n.id} className="text-xs border-b border-slate-100 dark:border-slate-800/80 pb-2 last:border-0">
                    <div className="font-medium text-slate-800 dark:text-slate-200">{n.title}</div>
                    <div className="text-slate-500 dark:text-slate-400 line-clamp-2 mt-0.5">{n.body}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Scheduled Videos & Diagnostics Row */}
      <div className="grid md:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Upcoming Approved Schedule</h2>
            <button
              type="button"
              onClick={() => onNavigate('publishing')}
              className="text-xs text-cyan-600 dark:text-cyan-400 hover:underline"
            >
              Publishing Queue
            </button>
          </div>
          {(data?.scheduledVideos || []).length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No approved publishing jobs scheduled. Prepare a project in Video Studio and approve it in Content Calendar.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {data.scheduledVideos.map((job: any) => (
                <div key={job.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-slate-100 truncate">{job.approved_title || job.project_title}</div>
                    <div className="text-slate-500 dark:text-slate-400">
                      {job.platform} · {job.scheduled_for_iso || 'Immediate when triggered'}
                    </div>
                  </div>
                  <span className="font-mono text-cyan-600 dark:text-cyan-400 shrink-0">{job.status}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-col justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              {kpis.openProblemsCount > 0 ? (
                <AlertTriangle className="w-4 h-4 text-amber-500" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              )}
              <span>Channel Diagnostics Summary</span>
            </h2>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {kpis.openProblemsCount > 0
                ? `${kpis.openProblemsCount} open performance diagnostics require review in the AI Problem Detector.`
                : 'No open channel problems flagged. Run Problem Detector after syncing historical analytics snapshots.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onNavigate('problems')}
              className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors min-h-[40px]"
            >
              Inspect Problems
            </button>
            <button
              type="button"
              onClick={() => onNavigate('topics')}
              className="rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-cyan-500 transition-colors min-h-[40px]"
            >
              Daily AI Topics
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
