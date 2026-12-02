import React, { useEffect, useState } from 'react';
import { Bolt, Film, RefreshCw, Sparkles, Trash2, Upload } from 'lucide-react';
import { apiFetch, getAuthToken } from '../lib/api.ts';
import type { ContentProject, StudioLanguage } from '../types.ts';

interface VideoStudioViewProps {
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  selectedProjectId: number | null;
  onSelectProject: (id: number | null) => void;
}

export const VideoStudioView: React.FC<VideoStudioViewProps> = ({
  onNotify,
  selectedProjectId,
  onSelectProject,
}) => {
  const [projects, setProjects] = useState<ContentProject[]>([]);
  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState('');
  const [language, setLanguage] = useState<StudioLanguage>('English');
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [quickHook, setQuickHook] = useState('');
  const [quickFeedback, setQuickFeedback] = useState<string | null>(null);
  const [quickLoading, setQuickLoading] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const loadProjects = async () => {
    try {
      const res = await apiFetch<{ projects: ContentProject[] }>('/videos');
      const list = res.projects || [];
      setProjects(list);
      if (!selectedProjectId && list.length > 0) {
        onSelectProject(list[0].id);
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to load video projects');
    }
  };

  useEffect(() => {
    void loadProjects();
  }, []);

  const activeProject = projects.find((p) => p.id === selectedProjectId) || projects[0] || null;

  // Fetch authenticated private video stream safely as Blob URL for preview
  useEffect(() => {
    let revoke: string | null = null;
    if (!activeProject?.asset?.stored_filename) {
      setPreviewUrl(null);
      return;
    }
    const token = getAuthToken();
    fetch(`/api/v1/videos/${activeProject.id}/stream`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      credentials: 'include',
    })
      .then((r) => (r.ok ? r.blob() : null))
      .then((blob) => {
        if (blob) {
          const url = URL.createObjectURL(blob);
          revoke = url;
          setPreviewUrl(url);
        }
      })
      .catch(() => {});

    return () => {
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [activeProject?.id, activeProject?.asset?.stored_filename]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!videoFile) {
      onNotify('error', 'Choose an MP4, MOV, or WebM video file first.');
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('video', videoFile);
      if (title.trim()) fd.append('title', title.trim());
      if (topic.trim()) fd.append('topic', topic.trim());
      fd.append('language', language);
      const res = await apiFetch<{ projectId: number }>('/videos/upload', {
        method: 'POST',
        body: fd,
      });
      onNotify('success', 'Video uploaded & FFmpeg metadata extracted.');
      setTitle('');
      setTopic('');
      setVideoFile(null);
      onSelectProject(res.projectId);
      void loadProjects();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleReplaceVideo = async (file: File) => {
    if (!activeProject) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('video', file);
      await apiFetch(`/videos/${activeProject.id}/replace`, { method: 'PUT', body: fd });
      onNotify('success', 'Video replaced successfully.');
      void loadProjects();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Replace failed');
    } finally {
      setUploading(false);
    }
  };

  const handleAnalyze = async (force = false) => {
    if (!activeProject) return;
    setAnalyzing(true);
    try {
      const res = await apiFetch(`/video-analysis/${activeProject.id}/analyze`, {
        method: 'POST',
        body: JSON.stringify({ force }),
      });
      onNotify(
        'success',
        res.cached ? 'Loaded cached video analysis (0 credits spent).' : `Video analyzed via ${res.providerUsed}`
      );
      void loadProjects();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Video analysis failed');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleQuickFeedback = async () => {
    if (!activeProject) return;
    setQuickLoading(true);
    try {
      const res = await apiFetch<{ feedback: string; latencyMs: number; modelUsed: string }>(
        `/video-analysis/${activeProject.id}/quick-feedback`,
        {
          method: 'POST',
          body: JSON.stringify({ hookOrTitle: quickHook || activeProject.title }),
        }
      );
      setQuickFeedback(`${res.feedback}\n\n(${res.modelUsed} · ${res.latencyMs}ms)`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Quick feedback failed');
    } finally {
      setQuickLoading(false);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await apiFetch(`/videos/${id}`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      if (selectedProjectId === id) onSelectProject(null);
      onNotify('info', 'Draft project deleted.');
      void loadProjects();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Delete failed');
    }
  };

  return (
    <div className="space-y-6">
      {/* Upload Form */}
      <form onSubmit={handleUpload} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Film className="w-4 h-4 text-cyan-500" />
            <span>Upload Finished Video (Private Storage)</span>
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Supports MP4, MOV, and WebM. FFmpeg extracts duration, resolution, FPS, audio track, and keyframes privately on the server.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Optional Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Working video title"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Optional Topic</label>
            <input
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="Core subject or angle"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Language</label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as StudioLanguage)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2 text-xs"
            >
              <option value="English">English</option>
              <option value="Hindi">Hindi</option>
              <option value="Hinglish">Hinglish</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Video File</label>
            <input
              type="file"
              accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm,.mkv"
              onChange={(e) => setVideoFile(e.target.files?.[0] || null)}
              className="w-full text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-slate-200 dark:file:bg-slate-800 file:px-3 file:py-2 file:text-xs file:font-medium"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={uploading}
            className="inline-flex items-center gap-2 rounded-lg bg-cyan-600 px-4 py-2.5 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-50 min-h-[42px]"
          >
            <Upload className="w-4 h-4" />
            <span>{uploading ? 'Uploading & Probing...' : 'Upload Video'}</span>
          </button>
        </div>
      </form>

      {/* Project Selector & Active Workspace */}
      {projects.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-10 text-center text-xs text-slate-500">
          No video projects yet. Upload your first finished video above to run FFmpeg extraction and Gemini 4 Neon analysis.
        </div>
      ) : (
        <div className="grid lg:grid-cols-3 gap-6">
          {/* Project List */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2 h-fit">
            <div className="text-xs font-semibold text-slate-500 px-1 mb-2">Studio Projects ({projects.length})</div>
            {projects.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectProject(p.id)}
                className={`w-full text-left p-3 rounded-lg border transition-colors ${
                  activeProject?.id === p.id
                    ? 'border-cyan-500/40 bg-cyan-500/10'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="text-xs font-semibold truncate">{p.title}</div>
                <div className="mt-1 text-[11px] text-slate-500">
                  {p.status} · {p.language} {p.asset?.duration_sec ? `· ${p.asset.duration_sec}s` : ''}
                </div>
              </button>
            ))}
          </div>

          {/* Active Video Inspector */}
          {activeProject && (
            <div className="lg:col-span-2 space-y-6">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold">{activeProject.title}</h3>
                    {activeProject.asset && (
                      <p className="mt-1 text-xs font-mono tabular-nums text-slate-500">
                        {activeProject.asset.width}x{activeProject.asset.height} · {activeProject.asset.fps} fps · {activeProject.asset.duration_sec}s · {(activeProject.asset.file_size_bytes / (1024 * 1024)).toFixed(2)} MB
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[38px]">
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Replace Video</span>
                      <input
                        type="file"
                        accept="video/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleReplaceVideo(f);
                        }}
                      />
                    </label>

                    <button
                      type="button"
                      disabled={analyzing}
                      onClick={() => handleAnalyze(false)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-50 min-h-[38px]"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{analyzing ? 'Analyzing...' : 'Analyze Video (Neon + Transcribe)'}</span>
                    </button>

                    {confirmDeleteId === activeProject.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleDelete(activeProject.id)}
                          className="rounded-lg bg-red-600 px-3 py-2 text-xs font-medium text-white min-h-[38px]"
                        >
                          Confirm Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs min-h-[38px]"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(activeProject.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 px-3 py-2 text-xs text-red-500 hover:bg-red-500/10 min-h-[38px]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                </div>

                {previewUrl && (
                  <video
                    src={previewUrl}
                    controls
                    playsInline
                    className="w-full max-h-80 rounded-lg bg-black border border-slate-800"
                  />
                )}

                {/* Low-Latency Hook Feedback (gemini-3.1-flash-lite) */}
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="text-xs font-semibold flex items-center gap-1.5">
                    <Bolt className="w-3.5 h-3.5 text-amber-500" />
                    <span>Instant Hook & Title Check (Gemini 3.1 Flash Lite)</span>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={quickHook}
                      onChange={(e) => setQuickHook(e.target.value)}
                      placeholder={activeProject.title}
                      className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs"
                    />
                    <button
                      type="button"
                      disabled={quickLoading}
                      onClick={handleQuickFeedback}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[38px] whitespace-nowrap"
                    >
                      {quickLoading ? 'Checking...' : 'Fast Critique'}
                    </button>
                  </div>
                  {quickFeedback && (
                    <div className="rounded-lg bg-slate-50 dark:bg-[#090D16] border border-slate-200 dark:border-slate-800 p-3 text-xs whitespace-pre-wrap">
                      {quickFeedback}
                    </div>
                  )}
                </div>
              </div>

              {/* Analysis Output */}
              {activeProject.analysis && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-sm">Multimodal Video Intelligence</span>
                    <span className="font-mono text-cyan-600 dark:text-cyan-400">{activeProject.analysis.model_used}</span>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-4 text-xs">
                    <div>
                      <div className="font-semibold text-slate-700 dark:text-slate-300">Actual Topic</div>
                      <p className="mt-1 text-slate-600 dark:text-slate-400">{activeProject.analysis.actual_topic}</p>
                    </div>
                    <div>
                      <div className="font-semibold text-slate-700 dark:text-slate-300">Hook Quality</div>
                      <p className="mt-1 text-slate-600 dark:text-slate-400">{activeProject.analysis.hook_quality}</p>
                    </div>
                    <div>
                      <div className="font-semibold text-slate-700 dark:text-slate-300">Content Structure & Main Value</div>
                      <p className="mt-1 text-slate-600 dark:text-slate-400">{activeProject.analysis.content_structure} — {activeProject.analysis.main_value}</p>
                    </div>
                    <div>
                      <div className="font-semibold text-slate-700 dark:text-slate-300">Ending & CTA</div>
                      <p className="mt-1 text-slate-600 dark:text-slate-400">{activeProject.analysis.ending_cta}</p>
                    </div>
                  </div>
                  {activeProject.analysis.transcript && (
                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Audio Transcript (Gemini 3.5 Transcribe)</div>
                      <div className="rounded-lg bg-slate-50 dark:bg-[#090D16] p-3 text-xs text-slate-600 dark:text-slate-400 max-h-40 overflow-y-auto whitespace-pre-wrap">
                        {activeProject.analysis.transcript}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
