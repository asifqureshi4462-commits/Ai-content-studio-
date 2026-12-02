import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check, Play } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';

interface ProblemsViewProps {
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export const ProblemsView: React.FC<ProblemsViewProps> = ({ onNotify }) => {
  const [problems, setProblems] = useState<any[]>([]);
  const [platform, setPlatform] = useState('all');
  const [running, setRunning] = useState(false);

  const load = async () => {
    try {
      const res = await apiFetch('/problems');
      setProblems(res.problems || []);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to load problems');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const runDetector = async () => {
    setRunning(true);
    try {
      const res = await apiFetch('/problems/detect', {
        method: 'POST',
        body: JSON.stringify({ platform }),
      });
      onNotify('success', `Diagnostics complete using ${res.modelUsed}`);
      void load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Problem detection failed');
    } finally {
      setRunning(false);
    }
  };

  const updateStatus = async (id: number, status: string) => {
    try {
      await apiFetch(`/problems/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      void load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update status');
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold">AI Problem Detector (High Thinking)</h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Audits recorded channel snapshots using Gemini 4 Carbon deep reasoning. Diagnostics always cite real metrics and never claim correlation proves causation.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <select
            value={platform}
            onChange={(e) => setPlatform(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2 text-xs min-h-[40px]"
          >
            <option value="all">All Platforms</option>
            <option value="youtube">YouTube</option>
            <option value="instagram">Instagram</option>
            <option value="facebook">Facebook</option>
          </select>
          <button
            type="button"
            disabled={running}
            onClick={runDetector}
            className="inline-flex items-center gap-2 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-50 min-h-[40px] whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{running ? 'Diagnosing...' : 'Run Diagnostics'}</span>
          </button>
        </div>
      </div>

      {problems.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-10 text-center">
          <AlertTriangle className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300">No problems diagnosed yet</p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Ensure at least 2 analytics snapshots exist for your channel, then run diagnostics to surface retention, CTR, or reach drops backed by actual data.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {problems.map((p) => (
            <div key={p.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 capitalize">
                    {p.platform} · {p.comparison_period} · Severity: <span className={p.severity === 'critical' || p.severity === 'high' ? 'text-red-500 font-semibold' : 'text-amber-500 font-semibold'}>{p.severity}</span> · Confidence: {p.confidence_level}
                  </div>
                  <h3 className="mt-1 text-base font-semibold text-slate-900 dark:text-white">{p.problem_name}</h3>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono text-slate-500 capitalize">{p.status}</span>
                  {p.status !== 'resolved' && (
                    <button
                      type="button"
                      onClick={() => updateStatus(p.id, 'resolved')}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[36px]"
                    >
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Resolve</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="grid md:grid-cols-2 gap-4 text-xs pt-2 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <div className="font-semibold text-slate-700 dark:text-slate-300">Evidence from Metrics</div>
                  <p className="mt-1 text-slate-600 dark:text-slate-400 leading-relaxed">{p.evidence}</p>
                </div>
                <div>
                  <div className="font-semibold text-slate-700 dark:text-slate-300">Possible Reason (Hypothesis)</div>
                  <p className="mt-1 text-slate-600 dark:text-slate-400 leading-relaxed">{p.possible_reason}</p>
                </div>
                <div>
                  <div className="font-semibold text-slate-700 dark:text-slate-300">Recommended Solution</div>
                  <p className="mt-1 text-slate-600 dark:text-slate-400 leading-relaxed">{p.recommended_solution}</p>
                </div>
                <div>
                  <div className="font-semibold text-slate-700 dark:text-slate-300">How to Measure Improvement</div>
                  <p className="mt-1 text-slate-600 dark:text-slate-400 leading-relaxed">{p.how_to_measure}</p>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
