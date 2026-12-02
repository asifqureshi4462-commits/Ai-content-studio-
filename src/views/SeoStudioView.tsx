import React, { useEffect, useState } from 'react';
import { CheckCircle2, Save, Sparkles, XCircle } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { ContentProject, SocialPlatform, StudioLanguage } from '../types.ts';

interface SeoStudioViewProps {
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  selectedProjectId: number | null;
  onSelectProject: (id: number | null) => void;
}

export const SeoStudioView: React.FC<SeoStudioViewProps> = ({
  onNotify,
  selectedProjectId,
  onSelectProject,
}) => {
  const [projects, setProjects] = useState<ContentProject[]>([]);
  const [platform, setPlatform] = useState<SocialPlatform>('youtube');
  const [language, setLanguage] = useState<StudioLanguage>('English');
  const [seoMap, setSeoMap] = useState<Record<string, any>>({});
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [hashtagsText, setHashtagsText] = useState('');
  const [cta, setCta] = useState('');
  const [pinnedComment, setPinnedComment] = useState('');
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadProjects = async () => {
    const res = await apiFetch<{ projects: ContentProject[] }>('/videos');
    const list = res.projects || [];
    setProjects(list);
    if (!selectedProjectId && list.length > 0) {
      onSelectProject(list[0].id);
    }
  };

  const loadSeo = async (projId: number) => {
    const res = await apiFetch<{ seo: any[] }>(`/seo/${projId}`);
    const map: Record<string, any> = {};
    for (const item of res.seo || []) map[item.platform] = item;
    setSeoMap(map);
  };

  useEffect(() => {
    void loadProjects();
  }, []);

  useEffect(() => {
    if (selectedProjectId) void loadSeo(selectedProjectId);
  }, [selectedProjectId]);

  useEffect(() => {
    const cur = seoMap[platform];
    setTitle(cur?.title || '');
    setDescription(cur?.description || '');
    setTagsText(cur?.tags_json ? JSON.parse(cur.tags_json).join(', ') : '');
    setHashtagsText(cur?.hashtags_json ? JSON.parse(cur.hashtags_json).join(' ') : '');
    setCta(cur?.cta || '');
    setPinnedComment(cur?.pinned_comment || '');
  }, [platform, seoMap]);

  const activeId = selectedProjectId || projects[0]?.id;

  const handleGenerateAll = async () => {
    if (!activeId) return;
    setGenerating(true);
    try {
      const res = await apiFetch(`/seo/${activeId}/generate`, {
        method: 'POST',
        body: JSON.stringify({ language }),
      });
      onNotify('success', `Generated YouTube, Instagram & Facebook SEO (${res.modelUsed})`);
      await loadSeo(activeId);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'SEO generation failed');
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeId) return;
    setSaving(true);
    try {
      const tags = tagsText.split(',').map((s) => s.trim()).filter(Boolean);
      const hashtags = hashtagsText.split(/\s+/).map((s) => s.trim()).filter(Boolean);
      await apiFetch(`/seo/${activeId}/${platform}`, {
        method: 'PUT',
        body: JSON.stringify({
          language,
          title: platform === 'instagram' ? null : title,
          description,
          tags,
          hashtags,
          cta,
          pinnedComment,
          revisionNote: 'Manual owner update',
        }),
      });
      onNotify('success', `Saved ${platform} SEO revision.`);
      await loadSeo(activeId);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const currentItem = seoMap[platform];
  const checks = currentItem?.quality_checks_json ? JSON.parse(currentItem.quality_checks_json) : [];
  const revisions = currentItem?.revisions || [];

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Video Project</label>
            <select
              value={activeId || ''}
              onChange={(e) => onSelectProject(Number(e.target.value))}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2 text-xs min-h-[40px]"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.title}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">SEO Language</label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as StudioLanguage)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2 text-xs min-h-[40px]"
            >
              <option value="English">English</option>
              <option value="Hindi">Hindi</option>
              <option value="Hinglish">Hinglish</option>
            </select>
          </div>
        </div>

        <button
          type="button"
          disabled={!activeId || generating}
          onClick={handleGenerateAll}
          className="inline-flex items-center gap-2 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-50 min-h-[40px]"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>{generating ? 'Generating 3 Packages...' : 'Generate 3-Platform SEO'}</span>
        </button>
      </div>

      {/* Independent Platform Tabs */}
      <div className="inline-flex p-1 rounded-lg bg-slate-200/70 dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
        {(['youtube', 'instagram', 'facebook'] as SocialPlatform[]).map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setPlatform(p)}
            className={`px-4 py-2 rounded-md text-xs font-medium capitalize transition-colors min-h-[38px] ${
              platform === p
                ? 'bg-white dark:bg-cyan-600 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {p} SEO
          </button>
        ))}
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        <form onSubmit={handleSaveManual} className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
          {platform !== 'instagram' && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                {platform === 'youtube' ? 'YouTube SEO Title (<= 100 chars)' : 'Facebook Video Title'}
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-sm"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              {platform === 'instagram' ? 'Instagram Reel Caption (<= 2200 chars)' : 'Description'}
            </label>
            <textarea
              rows={6}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs leading-relaxed"
            />
          </div>

          {platform === 'youtube' && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Video Tags (comma-separated)</label>
              <input
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs"
              />
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Hashtags</label>
              <input
                type="text"
                value={hashtagsText}
                onChange={(e) => setHashtagsText(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Call to Action (CTA)</label>
              <input
                type="text"
                value={cta}
                onChange={(e) => setCta(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs"
              />
            </div>
          </div>

          {platform === 'youtube' && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Suggested Pinned Comment</label>
              <input
                type="text"
                value={pinnedComment}
                onChange={(e) => setPinnedComment(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs"
              />
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={!activeId || saving}
              className="inline-flex items-center gap-2 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-50 min-h-[40px]"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving...' : 'Save Revision'}</span>
            </button>
          </div>
        </form>

        {/* Quality Checks & Revisions */}
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
            <h3 className="text-sm font-semibold mb-3">SEO Quality Checks</h3>
            {checks.length === 0 ? (
              <p className="text-xs text-slate-500">Generate or save SEO metadata to view automated compliance checks.</p>
            ) : (
              <div className="space-y-2.5 text-xs">
                {checks.map((c: any, idx: number) => (
                  <div key={idx} className="flex items-start gap-2">
                    {c.passed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <div className="font-medium">{c.rule}</div>
                      <div className="text-slate-500">{c.message}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5">
            <h3 className="text-sm font-semibold mb-3">Saved Revisions</h3>
            {revisions.length === 0 ? (
              <p className="text-xs text-slate-500">No revisions saved yet.</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {revisions.slice(0, 5).map((r: any) => (
                  <div key={r.id} className="py-2">
                    <div className="font-medium">{r.revision_note || 'Revision'}</div>
                    <div className="text-slate-500 font-mono">{r.created_at}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
