import React, { useEffect, useState } from 'react';
import { ExternalLink, Globe, Search, Sparkles } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { StudioLanguage } from '../types.ts';

interface TopicsViewProps {
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export const TopicsView: React.FC<TopicsViewProps> = ({ onNotify }) => {
  const [topics, setTopics] = useState<any[]>([]);
  const [researchJobs, setResearchJobs] = useState<any[]>([]);
  const [niche, setNiche] = useState('AI Tools, Creator Economy & Tech Productivity');
  const [language, setLanguage] = useState<StudioLanguage>('English');
  const [platform, setPlatform] = useState('YouTube, Instagram & Facebook');
  const [generating, setGenerating] = useState(false);

  // Deep Research Agent state
  const [deepQuery, setDeepQuery] = useState('');
  const [activeDeepJob, setActiveDeepJob] = useState<any>(null);
  const [deepLoading, setDeepLoading] = useState(false);

  // Semantic Search & Match (gemini-embedding-2)
  const [matchQuery, setMatchQuery] = useState('');
  const [matches, setMatches] = useState<any[]>([]);
  const [matching, setMatching] = useState(false);

  const load = async () => {
    try {
      const res = await apiFetch('/topics');
      setTopics(res.topics || []);
      setResearchJobs(res.researchJobs || []);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to load topics');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  // Poll active Deep Research interaction while in_progress
  useEffect(() => {
    if (!activeDeepJob || activeDeepJob.status === 'completed' || activeDeepJob.status === 'failed') return;
    const timer = setInterval(async () => {
      try {
        const updated = await apiFetch(`/topics/deep-research/${activeDeepJob.jobId}`);
        setActiveDeepJob(updated);
        if (updated.status === 'completed' || updated.status === 'failed') {
          void load();
        }
      } catch {
        // Keep polling on transient read
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [activeDeepJob]);

  const handleGenerateTopics = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    try {
      const res = await apiFetch('/topics/generate', {
        method: 'POST',
        body: JSON.stringify({ niche, language, platform }),
      });
      onNotify('success', `Generated ${res.topics?.length || 0} grounded topics (${res.modelUsed})`);
      void load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Topic research failed');
    } finally {
      setGenerating(false);
    }
  };

  const handleStartDeepResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deepQuery.trim()) return;
    setDeepLoading(true);
    try {
      const res = await apiFetch('/topics/deep-research', {
        method: 'POST',
        body: JSON.stringify({ query: deepQuery }),
      });
      setActiveDeepJob(res);
      onNotify('info', 'Autonomous Deep Research started. Tracking live progress...');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Deep Research could not start');
    } finally {
      setDeepLoading(false);
    }
  };

  const handleSemanticMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!matchQuery.trim()) return;
    setMatching(true);
    try {
      const res = await apiFetch('/topics/semantic-match', {
        method: 'POST',
        body: JSON.stringify({ query: matchQuery }),
      });
      setMatches(res.matches || []);
      onNotify('success', `Ranked ${res.matches?.length || 0} items with ${res.modelUsed}`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Semantic match failed');
    } finally {
      setMatching(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Daily AI Topic Generator */}
      <form onSubmit={handleGenerateTopics} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-cyan-500" />
            <span>Daily AI Topic Research (Search-Grounded)</span>
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Researches current trends in English, Hindi, or Hinglish using your channel history and Google Search grounding without inventing trend numbers.
          </p>
        </div>

        <div className="grid sm:grid-cols-4 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs text-slate-500 mb-1">Channel Niche & Focus</label>
            <input
              type="text"
              required
              value={niche}
              onChange={(e) => setNiche(e.target.value)}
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
          <div className="flex items-end">
            <button
              type="submit"
              disabled={generating}
              className="w-full rounded-lg bg-cyan-600 px-4 py-2 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-50 min-h-[40px]"
            >
              {generating ? 'Researching...' : 'Generate Topics'}
            </button>
          </div>
        </div>
      </form>

      {/* Deep Research Agent + Semantic Search Grid */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Globe className="w-4 h-4 text-blue-500" />
              <span>Autonomous Deep Web Research</span>
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Runs multi-step web research with live reasoning steps and cited sources (`deep-research-preview-04-2026`).
            </p>
          </div>
          <form onSubmit={handleStartDeepResearch} className="flex gap-2">
            <input
              type="text"
              value={deepQuery}
              onChange={(e) => setDeepQuery(e.target.value)}
              placeholder="e.g., Emerging short-form creator monetization shifts in India 2026"
              className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={deepLoading}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50 min-h-[40px] whitespace-nowrap"
            >
              {deepLoading ? 'Starting...' : 'Deep Research'}
            </button>
          </form>

          {activeDeepJob && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090D16] p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold">Status: {activeDeepJob.status}</span>
                <span className="font-mono text-slate-500">{activeDeepJob.steps?.length || 0} steps</span>
              </div>
              {activeDeepJob.steps?.length > 0 && (
                <div className="space-y-1.5 max-h-40 overflow-y-auto text-xs text-slate-600 dark:text-slate-400">
                  {activeDeepJob.steps.map((s: any, idx: number) => (
                    <div key={idx} className="border-b border-slate-200 dark:border-slate-800/60 pb-1">
                      <span className="font-mono text-cyan-600 dark:text-cyan-400">{s.type}:</span> {s.summary || s.text}
                    </div>
                  ))}
                </div>
              )}
              {activeDeepJob.fullOutput && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-xs whitespace-pre-wrap leading-relaxed max-h-72 overflow-y-auto">
                  {activeDeepJob.fullOutput}
                </div>
              )}
              {activeDeepJob.error && (
                <div className="text-xs text-red-500">{activeDeepJob.error}</div>
              )}
            </div>
          )}

          {researchJobs.length > 0 && !activeDeepJob && (
            <div className="space-y-2 text-xs">
              <div className="font-medium text-slate-500">Recent Deep Research Reports</div>
              {researchJobs.slice(0, 3).map((j) => (
                <button
                  key={j.id}
                  type="button"
                  onClick={() => setActiveDeepJob({
                    jobId: j.id,
                    status: j.status,
                    steps: j.steps_json ? JSON.parse(j.steps_json) : [],
                    fullOutput: j.report_markdown,
                  })}
                  className="w-full text-left p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <div className="font-medium truncate">{j.query}</div>
                  <div className="text-slate-500 mt-0.5">{j.status} · {j.created_at}</div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Semantic Search & Match (gemini-embedding-2) */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Search className="w-4 h-4 text-cyan-500" />
              <span>Smart Semantic Search & Match</span>
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Ranks existing topics, video projects, and competitor themes by cosine similarity using Gemini Embedding 2.
            </p>
          </div>
          <form onSubmit={handleSemanticMatch} className="flex gap-2">
            <input
              type="text"
              value={matchQuery}
              onChange={(e) => setMatchQuery(e.target.value)}
              placeholder="Search concepts, angles, or audience intent..."
              className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={matching}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px] whitespace-nowrap"
            >
              {matching ? 'Matching...' : 'Match'}
            </button>
          </form>

          {matches.length > 0 && (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {matches.map((m, i) => (
                <div key={i} className="py-2.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-slate-100">{m.title}</div>
                    <div className="text-slate-500 dark:text-slate-400 truncate">{m.sourceType} · {m.snippet}</div>
                  </div>
                  <span className="font-mono tabular-nums text-cyan-600 dark:text-cyan-400 shrink-0">
                    {(m.similarity * 100).toFixed(1)}%
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Topic Recommendations List */}
      <div className="space-y-4">
        {topics.map((t) => (
          <div key={t.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {t.recommended_platform} · {t.recommended_format} · {t.suggested_duration} · Priority: {t.priority} · Confidence: {Math.round(Number(t.confidence_score || 0) * 100)}%
                </div>
                <h3 className="mt-1 text-base font-semibold text-slate-900 dark:text-white">{t.topic_title}</h3>
              </div>
              <span className="text-xs font-mono text-cyan-600 dark:text-cyan-400">{t.language}</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{t.explanation}</p>
            <div className="grid md:grid-cols-3 gap-3 text-xs pt-2 border-t border-slate-100 dark:border-slate-800">
              <div>
                <span className="font-semibold text-slate-700 dark:text-slate-300">Suggested Hook:</span>
                <p className="mt-0.5 text-slate-500 dark:text-slate-400">{t.suggested_hook}</p>
              </div>
              <div>
                <span className="font-semibold text-slate-700 dark:text-slate-300">Structure:</span>
                <p className="mt-0.5 text-slate-500 dark:text-slate-400">{t.suggested_structure}</p>
              </div>
              <div>
                <span className="font-semibold text-slate-700 dark:text-slate-300">SEO & Audience:</span>
                <p className="mt-0.5 text-slate-500 dark:text-slate-400">{t.seo_opportunity} ({t.target_audience})</p>
              </div>
            </div>
            {t.sources?.length > 0 && (
              <div className="flex flex-wrap gap-3 pt-2 text-xs">
                {t.sources.map((s: any, idx: number) => (
                  <a
                    key={idx}
                    href={s.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-cyan-600 dark:text-cyan-400 hover:underline"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span className="truncate max-w-[220px]">{s.title}</span>
                  </a>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
