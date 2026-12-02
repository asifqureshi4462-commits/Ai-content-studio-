import React, { useEffect, useState } from 'react';
import { ExternalLink, Globe, Plus, RefreshCw, Trash2, Users } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { SocialPlatform } from '../types.ts';

interface CompetitorsViewProps {
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export const CompetitorsView: React.FC<CompetitorsViewProps> = ({ onNotify }) => {
  const [competitors, setCompetitors] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [platform, setPlatform] = useState<SocialPlatform>('youtube');
  const [profileUrl, setProfileUrl] = useState('');
  const [channelName, setChannelName] = useState('');

  const loadCompetitors = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ competitors: any[] }>('/competitors');
      setCompetitors(res.competitors || []);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to load competitors');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCompetitors();
  }, []);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileUrl.trim()) return;
    setSubmitting(true);
    try {
      await apiFetch('/competitors', {
        method: 'POST',
        body: JSON.stringify({
          platform,
          profileUrl: profileUrl.trim(),
          channelName: channelName.trim() || undefined,
        }),
      });
      onNotify('success', 'Public competitor profile analyzed and stored.');
      setProfileUrl('');
      setChannelName('');
      await loadCompetitors();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Competitor inspection failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await apiFetch(`/competitors/${id}`, { method: 'DELETE' });
      setCompetitors((prev) => prev.filter((c) => c.id !== id));
      onNotify('info', 'Competitor profile removed.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to delete competitor');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Inspect public creator URLs (SSRF-protected) to separate publicly observable facts from AI topic-gap interpretations.
        </p>
        <button
          type="button"
          onClick={loadCompetitors}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3.5 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px]"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Add Competitor Form */}
      <form
        onSubmit={handleAdd}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4"
      >
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
          <Globe className="w-4 h-4 text-cyan-500" />
          <span>Inspect Public Creator Profile</span>
        </h2>

        <div className="grid sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">Platform</label>
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value as SocialPlatform)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2.5 text-sm min-h-[44px]"
            >
              <option value="youtube">YouTube</option>
              <option value="instagram">Instagram</option>
              <option value="facebook">Facebook</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Public Profile / Channel URL (HTTPS)
            </label>
            <input
              type="url"
              required
              value={profileUrl}
              onChange={(e) => setProfileUrl(e.target.value)}
              placeholder="https://www.youtube.com/@creatorhandle"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2.5 text-sm min-h-[44px]"
            />
          </div>
        </div>

        <div className="grid sm:grid-cols-3 gap-4 items-end">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Optional Label / Channel Name
            </label>
            <input
              type="text"
              value={channelName}
              onChange={(e) => setChannelName(e.target.value)}
              placeholder="Auto-detected if left blank"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2.5 text-sm min-h-[44px]"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-cyan-500 disabled:opacity-50 min-h-[44px]"
          >
            <Plus className="w-4 h-4" />
            <span>{submitting ? 'Inspecting URL...' : 'Analyze Competitor'}</span>
          </button>
        </div>
      </form>

      {/* Competitor Profiles List */}
      {loading ? (
        <div className="space-y-3 animate-pulse">
          {[1, 2].map((i) => (
            <div key={i} className="h-36 rounded-xl bg-slate-200 dark:bg-slate-800/60" />
          ))}
        </div>
      ) : competitors.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] p-8 text-center">
          <Users className="w-8 h-8 mx-auto text-slate-400" />
          <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">No Competitor Profiles Tracked</h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Add a public YouTube, Instagram, or Facebook URL above to identify content gaps without copying scripts or inventing private statistics.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {competitors.map((comp) => (
            <div
              key={comp.id}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-mono uppercase text-cyan-600 dark:text-cyan-400">
                    {comp.platform} · Checked {comp.last_checked_at || 'recently'}
                  </div>
                  <h3 className="mt-1 text-base font-semibold text-slate-900 dark:text-white">
                    {comp.channel_name}
                  </h3>
                  <a
                    href={comp.profile_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-0.5 inline-flex items-center gap-1 text-xs text-slate-500 hover:text-cyan-500 break-all"
                  >
                    <span>{comp.profile_url}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                </div>
                <button
                  type="button"
                  onClick={() => handleDelete(comp.id)}
                  aria-label="Remove competitor"
                  className="p-2 rounded-lg text-slate-400 hover:text-red-500 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px] min-w-[40px] flex items-center justify-center"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <div className="grid md:grid-cols-2 gap-4">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090D16] p-4">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Observed Public Facts
                  </div>
                  <p className="mt-2 text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                    {comp.observed_summary || 'No public summary recorded.'}
                  </p>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090D16] p-4">
                  <div className="text-xs font-semibold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">
                    AI Strategic Interpretation
                  </div>
                  <p className="mt-2 text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                    {comp.ai_interpretation || 'No interpretation recorded.'}
                  </p>
                </div>
              </div>

              {(comp.content || []).length > 0 && (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                    Observed Content Themes
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {comp.content.map((item: any) => (
                      <div key={item.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-800 dark:text-slate-200">{item.title}</span>
                        {item.topic_tags && (
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {item.topic_tags}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
