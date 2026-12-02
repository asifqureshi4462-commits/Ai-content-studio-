import React, { useEffect, useState } from 'react';
import { FileSpreadsheet, Plus, Upload } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiFetch } from '../lib/api.ts';
import type { SocialPlatform } from '../types.ts';

interface AnalyticsViewProps {
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({ onNotify }) => {
  const [platform, setPlatform] = useState<SocialPlatform>('youtube');
  const [range, setRange] = useState<'7d' | '30d' | '90d' | 'custom'>('30d');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [snapshots, setSnapshots] = useState<any[]>([]);
  const [videos, setVideos] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Snapshot logger
  const [showLogger, setShowLogger] = useState(false);
  const [snapDate, setSnapDate] = useState(new Date().toISOString().slice(0, 10));
  const [snapViews, setSnapViews] = useState('');
  const [snapReach, setSnapReach] = useState('');
  const [snapFollowers, setSnapFollowers] = useState('');
  const [snapLikes, setSnapLikes] = useState('');
  const [snapComments, setSnapComments] = useState('');
  const [snapCtr, setSnapCtr] = useState('');

  // Document & Report Analyzer (PDF, DOCX, XLSX, PPTX via gemini-4-hydrogen)
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docQuestion, setDocQuestion] = useState('Extract key metrics, audience trends, and actionable recommendations from this report.');
  const [docAnalysis, setDocAnalysis] = useState<string | null>(null);
  const [docLoading, setDocLoading] = useState(false);

  const loadAnalytics = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ platform, range });
      if (range === 'custom' && startDate && endDate) {
        qs.set('startDate', startDate);
        qs.set('endDate', endDate);
      }
      const res = await apiFetch(`/analytics?${qs.toString()}`);
      setSnapshots(res.snapshots || []);
      setVideos(res.videos || []);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to load analytics');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAnalytics();
  }, [platform, range]);

  const handleSaveSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/analytics/snapshot', {
        method: 'POST',
        body: JSON.stringify({
          platform,
          metricDate: snapDate,
          views: Number(snapViews || 0),
          reach: Number(snapReach || 0),
          followersTotal: Number(snapFollowers || 0),
          likes: Number(snapLikes || 0),
          comments: Number(snapComments || 0),
          ctr: snapCtr ? Number(snapCtr) : null,
        }),
      });
      onNotify('success', `Saved ${platform} snapshot for ${snapDate}`);
      setShowLogger(false);
      void loadAnalytics();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save snapshot');
    }
  };

  const handleAnalyzeDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docFile) {
      onNotify('error', 'Choose a PDF, DOCX, XLSX, PPTX, or CSV report first.');
      return;
    }
    setDocLoading(true);
    try {
      const fd = new FormData();
      fd.append('file', docFile);
      fd.append('question', docQuestion);
      const res = await apiFetch<{ analysis: string; modelUsed: string }>('/analytics/analyze-document', {
        method: 'POST',
        body: fd,
      });
      setDocAnalysis(res.analysis);
      onNotify('success', `Document analyzed with ${res.modelUsed}`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Document analysis failed');
    } finally {
      setDocLoading(false);
    }
  };

  const latest = snapshots[snapshots.length - 1] || null;

  return (
    <div className="space-y-6">
      {/* Platform Selector & Date Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex p-1 rounded-lg bg-slate-200/70 dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
          {(['youtube', 'instagram', 'facebook'] as SocialPlatform[]).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPlatform(p)}
              className={`px-3.5 py-2 rounded-md text-xs font-medium capitalize transition-colors min-h-[36px] ${
                platform === p
                  ? 'bg-white dark:bg-cyan-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {p}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 rounded-lg bg-slate-200/70 dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
            {(['7d', '30d', '90d', 'custom'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors min-h-[34px] ${
                  range === r
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {r === 'custom' ? 'Custom' : r.toUpperCase()}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowLogger((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-3 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[38px]"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Record Snapshot</span>
          </button>
        </div>
      </div>

      {range === 'custom' && (
        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Start Date</label>
            <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs" />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">End Date</label>
            <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs" />
          </div>
          <button type="button" onClick={loadAnalytics} className="rounded-lg bg-cyan-600 px-4 py-2 text-xs font-medium text-white min-h-[36px]">
            Apply Range
          </button>
        </div>
      )}

      {showLogger && (
        <form onSubmit={handleSaveSnapshot} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 grid sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Date</label>
            <input type="date" required value={snapDate} onChange={(e) => setSnapDate(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs" />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Views</label>
            <input type="number" min="0" value={snapViews} onChange={(e) => setSnapViews(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs" />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Reach</label>
            <input type="number" min="0" value={snapReach} onChange={(e) => setSnapReach(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs" />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Followers Total</label>
            <input type="number" min="0" value={snapFollowers} onChange={(e) => setSnapFollowers(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs" />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Likes</label>
            <input type="number" min="0" value={snapLikes} onChange={(e) => setSnapLikes(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs" />
          </div>
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <label className="block text-xs text-slate-500 mb-1">CTR %</label>
              <input type="number" step="0.1" value={snapCtr} onChange={(e) => setSnapCtr(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs" />
            </div>
            <button type="submit" className="rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-medium text-white min-h-[36px]">Save</button>
          </div>
        </form>
      )}

      {/* Platform-Specific Metric Summary */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
          <div className="text-xs text-slate-500">{platform === 'instagram' ? 'Latest Reach' : 'Latest Views'}</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums">
            {latest ? Number(platform === 'instagram' ? latest.reach : latest.views).toLocaleString() : '—'}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
          <div className="text-xs text-slate-500">Followers / Subscribers</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums">
            {latest ? Number(latest.followers_total || 0).toLocaleString() : '—'}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
          <div className="text-xs text-slate-500">Likes & Comments</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums">
            {latest ? `${Number(latest.likes || 0).toLocaleString()} / ${Number(latest.comments || 0).toLocaleString()}` : '—'}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
          <div className="text-xs text-slate-500">{platform === 'youtube' ? 'CTR %' : 'Shares / Saves'}</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums">
            {latest
              ? platform === 'youtube'
                ? (latest.ctr !== null && latest.ctr !== undefined ? `${latest.ctr}%` : 'Unavailable')
                : `${Number(latest.shares || 0)} / ${Number(latest.saves || 0)}`
              : '—'}
          </div>
        </div>
      </div>

      {/* Historical Chart */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
        <h2 className="text-sm font-semibold mb-4 capitalize">{platform} Historical Performance</h2>
        {loading ? (
          <div className="h-56 bg-slate-100 dark:bg-slate-800/40 rounded-lg animate-pulse" />
        ) : snapshots.length === 0 ? (
          <div className="h-48 flex items-center justify-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg text-xs text-slate-500">
            No {platform} analytics snapshots stored for this period. Sync your connected account or record verified snapshots above.
          </div>
        ) : (
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={snapshots}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" opacity={0.3} />
                <XAxis dataKey="metric_date" tick={{ fontSize: 11 }} stroke="#64748B" />
                <YAxis tick={{ fontSize: 11 }} stroke="#64748B" />
                <Tooltip contentStyle={{ backgroundColor: '#0F172A', borderColor: '#1E293B', borderRadius: '8px', fontSize: '12px' }} />
                <Bar dataKey={platform === 'instagram' ? 'reach' : 'views'} fill="#06B6D4" radius={[4, 4, 0, 0]} name={platform === 'instagram' ? 'Reach' : 'Views'} />
                <Bar dataKey="likes" fill="#3B82F6" radius={[4, 4, 0, 0]} name="Likes" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Document & Report Intelligence (PDF, DOCX, XLSX, PPTX via gemini-4-hydrogen) */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-cyan-500" />
              <span>Analyze Creator Reports & Strategy Files</span>
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Upload YouTube Studio exports, sponsor briefs, or strategy decks (.pdf, .docx, .xlsx, .pptx, .csv) for grounded extraction via Gemini 4 Hydrogen.
            </p>
          </div>
        </div>

        <form onSubmit={handleAnalyzeDoc} className="grid sm:grid-cols-3 gap-3 items-end">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Report File</label>
            <input
              type="file"
              accept=".pdf,.docx,.xlsx,.pptx,.csv"
              onChange={(e) => setDocFile(e.target.files?.[0] || null)}
              className="w-full text-xs file:mr-3 file:rounded-lg file:border-0 file:bg-cyan-600 file:px-3 file:py-2 file:text-xs file:font-medium file:text-white hover:file:bg-cyan-500"
            />
          </div>
          <div className="sm:col-span-2 flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={docQuestion}
              onChange={(e) => setDocQuestion(e.target.value)}
              placeholder="Ask a question grounded in the uploaded file..."
              className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={docLoading}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-50 min-h-[40px] whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{docLoading ? 'Analyzing...' : 'Analyze File'}</span>
            </button>
          </div>
        </form>

        {docAnalysis && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090D16] p-4 text-xs leading-relaxed whitespace-pre-wrap text-slate-800 dark:text-slate-200">
            {docAnalysis}
          </div>
        )}
      </div>

      {/* Video Breakdown Table */}
      {videos.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold">
            Recorded Video Performance ({platform})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Title</th>
                  <th className="px-4 py-3 font-medium text-right">Views</th>
                  <th className="px-4 py-3 font-medium text-right">Likes</th>
                  <th className="px-4 py-3 font-medium text-right">Comments</th>
                  <th className="px-4 py-3 font-medium text-right">Snapshot</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {videos.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-medium">{v.title}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{Number(v.views).toLocaleString()}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{Number(v.likes).toLocaleString()}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{Number(v.comments).toLocaleString()}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500">{v.snapshot_date}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
