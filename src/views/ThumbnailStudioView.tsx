import React, { useEffect, useState } from 'react';
import { CheckCircle2, Image as ImageIcon, Sparkles, Upload } from 'lucide-react';
import { apiFetch, getAuthToken } from '../lib/api.ts';
import type { ContentProject } from '../types.ts';

interface ThumbnailStudioViewProps {
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  selectedProjectId: number | null;
  onSelectProject: (id: number | null) => void;
}

export const ThumbnailStudioView: React.FC<ThumbnailStudioViewProps> = ({
  onNotify,
  selectedProjectId,
  onSelectProject,
}) => {
  const [projects, setProjects] = useState<ContentProject[]>([]);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [validation, setValidation] = useState<any>(null);
  const [evaluation, setEvaluation] = useState<any>(null);
  const [conceptPrompt, setConceptPrompt] = useState('');
  const [conceptPreviewUrl, setConceptPreviewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadProjects = async () => {
    const res = await apiFetch<{ projects: ContentProject[] }>('/videos');
    const list = res.projects || [];
    setProjects(list);
    if (!selectedProjectId && list.length > 0) onSelectProject(list[0].id);
  };

  useEffect(() => {
    void loadProjects();
  }, []);

  const active = projects.find((p) => p.id === selectedProjectId) || projects[0] || null;

  useEffect(() => {
    let revoke: string | null = null;
    if (!active?.asset?.thumbnail_filename) {
      setThumbUrl(null);
      return;
    }
    const token = getAuthToken();
    fetch(`/api/v1/thumbnails/${active.id}/image`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      credentials: 'include',
    })
      .then((r) => (r.ok ? r.blob() : null))
      .then((blob) => {
        if (blob) {
          const url = URL.createObjectURL(blob);
          revoke = url;
          setThumbUrl(url);
        }
      })
      .catch(() => {});

    return () => {
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [active?.id, active?.asset?.thumbnail_filename]);

  const handleUploadThumb = async (file: File) => {
    if (!active) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('thumbnail', file);
      const res = await apiFetch(`/thumbnails/${active.id}/upload`, { method: 'POST', body: fd });
      setValidation(res.validation);
      onNotify('success', 'Custom thumbnail uploaded and validated.');
      void loadProjects();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Thumbnail upload failed');
    } finally {
      setBusy(false);
    }
  };

  const handleEvaluate = async () => {
    if (!active) return;
    setBusy(true);
    try {
      const res = await apiFetch(`/thumbnails/${active.id}/evaluate`, { method: 'POST' });
      setEvaluation(res.evaluation);
      onNotify('success', 'Thumbnail evaluation & alt text generated.');
      void loadProjects();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Evaluation failed');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateConcept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!active || !conceptPrompt.trim()) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ dataUrl: string }>(`/thumbnails/${active.id}/generate-concept`, {
        method: 'POST',
        body: JSON.stringify({ prompt: conceptPrompt, aspectRatio: '16:9' }),
      });
      setConceptPreviewUrl(res.dataUrl);
      onNotify('info', 'Concept preview generated. Your original uploaded thumbnail remains unchanged.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Concept generation failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <select
            value={active?.id || ''}
            onChange={(e) => onSelectProject(Number(e.target.value))}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2 text-xs min-h-[40px]"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.title}</option>
            ))}
          </select>

          <label className="inline-flex items-center gap-2 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-medium text-white hover:bg-cyan-500 cursor-pointer min-h-[40px]">
            <Upload className="w-3.5 h-3.5" />
            <span>Upload Custom Thumbnail</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleUploadThumb(f);
              }}
            />
          </label>
        </div>

        <button
          type="button"
          disabled={!active || busy}
          onClick={handleEvaluate}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 min-h-[40px]"
        >
          <Sparkles className="w-3.5 h-3.5 text-cyan-500" />
          <span>Evaluate Alignment & Alt Text</span>
        </button>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Owner Thumbnail Preview & Validation */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
          <h2 className="text-sm font-semibold">Uploaded Thumbnail (Preserved Unchanged)</h2>
          {thumbUrl ? (
            <img src={thumbUrl} alt={active?.asset?.thumbnail_alt_text || 'Uploaded thumbnail'} className="w-full aspect-video object-cover rounded-lg border border-slate-200 dark:border-slate-800" />
          ) : (
            <div className="aspect-video rounded-lg border border-dashed border-slate-300 dark:border-slate-700 flex flex-col items-center justify-center text-xs text-slate-500">
              <ImageIcon className="w-7 h-7 mb-2 opacity-60" />
              <span>No custom thumbnail uploaded yet (1280x720 recommended)</span>
            </div>
          )}

          {validation && (
            <div className="text-xs space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 font-medium">
                <CheckCircle2 className={`w-4 h-4 ${validation.youtubeCompliant ? 'text-emerald-500' : 'text-amber-500'}`} />
                <span>
                  {validation.width}x{validation.height} ({validation.aspectRatio}) · {(validation.fileSizeBytes / 1024).toFixed(1)} KB
                </span>
              </div>
              {validation.warnings?.map((w: string, i: number) => (
                <div key={i} className="text-amber-600 dark:text-amber-400">· {w}</div>
              ))}
            </div>
          )}
        </div>

        {/* AI Evaluation & Optional Concept Image */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
          <h2 className="text-sm font-semibold">Concepts & Accessibility Alt Text</h2>
          {evaluation && (
            <div className="space-y-3 text-xs">
              <div>
                <div className="font-semibold">Suggested Alt Text</div>
                <p className="text-slate-600 dark:text-slate-400 mt-0.5">{evaluation.alt_text}</p>
              </div>
              <div>
                <div className="font-semibold">Topic Alignment Review</div>
                <p className="text-slate-600 dark:text-slate-400 mt-0.5">{evaluation.alignment_review}</p>
              </div>
              {evaluation.concepts?.map((c: any, idx: number) => (
                <div key={idx} className="p-3 rounded-lg bg-slate-50 dark:bg-[#090D16] border border-slate-200 dark:border-slate-800">
                  <div className="font-semibold">{c.title}</div>
                  <div className="text-slate-500 mt-0.5">{c.visual_layout} · Text: "{c.text_overlay}"</div>
                </div>
              ))}
            </div>
          )}

          <form onSubmit={handleGenerateConcept} className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
              Optional Concept Reference Image (Never replaces uploaded thumbnail)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={conceptPrompt}
                onChange={(e) => setConceptPrompt(e.target.value)}
                placeholder="Describe a clean 16:9 thumbnail visual concept..."
                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[38px]"
              >
                Generate
              </button>
            </div>
          </form>

          {conceptPreviewUrl && (
            <img src={conceptPreviewUrl} alt="Generated thumbnail concept preview" className="w-full aspect-video object-cover rounded-lg border border-slate-200 dark:border-slate-800" />
          )}
        </div>
      </div>
    </div>
  );
};
