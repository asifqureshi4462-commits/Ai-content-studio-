import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { NavSection } from '../types.ts';

interface PublishingQueueViewProps {
  onNavigate: (section: NavSection) => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

const PIPELINE_STEPS = [
  'draft',
  'processing',
  'awaiting_approval',
  'approved',
  'scheduled',
  'uploading',
  'publishing',
  'published',
];

export const PublishingQueueView: React.FC<PublishingQueueViewProps> = ({ onNavigate, onNotify }) => {
  const [jobs, setJobs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [executingId, setExecutingId] = useState<number | null>(null);
  const [expandedLogs, setExpandedLogs] = useState<Record<number, boolean>>({});
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const loadJobs = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ jobs: any[] }>('/publishing');
      setJobs(res.jobs || []);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to load publishing queue');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadJobs();
  }, []);

  const handleExecute = async (jobId: number) => {
    setExecutingId(jobId);
    try {
      const res = await apiFetch<{ ok: boolean; status: string; remotePostUrl?: string }>(
        `/publishing/${jobId}/execute`,
        { method: 'POST' }
      );
      onNotify('success', `Published successfully (${res.status}).`);
      await loadJobs();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Publishing execution failed');
      await loadJobs();
    } finally {
      setExecutingId(null);
    }
  };

  const toggleLogs = (jobId: number) => {
    setExpandedLogs((prev) => ({ ...prev, [jobId]: !prev[jobId] }));
  };

  const filteredJobs =
    statusFilter === 'all' ? jobs : jobs.filter((j) => j.status === statusFilter);

  const statusTone = (status: string) => {
    if (status === 'published') return 'text-emerald-600 dark:text-emerald-400';
    if (status === 'failed' || status === 'needs_reconnection') return 'text-red-600 dark:text-red-400';
    if (status === 'uploading' || status === 'publishing') return 'text-amber-600 dark:text-amber-400';
    return 'text-cyan-600 dark:text-cyan-400';
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Human-approved publishing queue with duplicate prevention locks, idempotency keys, and per-job execution logs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('calendar')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3.5 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px]"
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Schedule & Approve</span>
          </button>
          <button
            type="button"
            onClick={loadJobs}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3.5 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {['all', 'scheduled', 'published', 'failed', 'needs_reconnection'].map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setStatusFilter(f)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors min-h-[36px] ${
              statusFilter === f
                ? 'bg-cyan-600 text-white'
                : 'bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {f === 'all' ? `All (${jobs.length})` : f.replace('_', ' ')}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-3 animate-pulse">
          {[1, 2].map((i) => (
            <div key={i} className="h-32 rounded-xl bg-slate-200 dark:bg-slate-800/60" />
          ))}
        </div>
      ) : filteredJobs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] p-8 text-center">
          <Send className="w-8 h-8 mx-auto text-slate-400" />
          <h2 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
            No Publishing Jobs in Queue
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Nothing is auto-published without your approval. Prepare a video project, review SEO, and approve a scheduled slot in Content Calendar.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('calendar')}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-cyan-600 px-4 py-2.5 text-xs font-medium text-white hover:bg-cyan-500 min-h-[44px]"
          >
            <span>Open Content Calendar</span>
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredJobs.map((job) => {
            const logsOpen = Boolean(expandedLogs[job.id]);
            const canExecute = ['approved', 'scheduled', 'failed'].includes(job.status);
            const currentStageIdx = PIPELINE_STEPS.indexOf(job.status);

            return (
              <div
                key={job.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono uppercase text-slate-500 dark:text-slate-400">
                        {job.platform}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className={`font-mono font-semibold uppercase ${statusTone(job.status)}`}>
                        {job.status.replace('_', ' ')}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        Retries: {job.retry_count ?? 0}
                      </span>
                    </div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white truncate">
                      {job.approved_title || job.project_title}
                    </h3>
                    <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                      Scheduled (IST): {job.scheduled_for_iso || 'On manual trigger'} · Key: {job.idempotency_key?.slice(0, 12)}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {job.status === 'needs_reconnection' && (
                      <button
                        type="button"
                        onClick={() => onNavigate('settings')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs font-medium text-amber-600 dark:text-amber-300 min-h-[40px]"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                        <span>Reconnect Account</span>
                      </button>
                    )}

                    {canExecute && (
                      <button
                        type="button"
                        disabled={executingId === job.id}
                        onClick={() => handleExecute(job.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-50 min-h-[40px]"
                      >
                        {job.status === 'failed' ? (
                          <RotateCcw className="w-3.5 h-3.5" />
                        ) : (
                          <Play className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {executingId === job.id
                            ? 'Publishing...'
                            : job.status === 'failed'
                              ? 'Retry Publish'
                              : 'Publish Now'}
                        </span>
                      </button>
                    )}

                    {job.remote_post_url && (
                      <a
                        href={job.remote_post_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-medium text-emerald-600 dark:text-emerald-300 min-h-[40px]"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>View Post</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>

                {/* Pipeline Progress Line */}
                <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5 pt-1">
                  {PIPELINE_STEPS.map((step, idx) => {
                    const completed = currentStageIdx >= idx && currentStageIdx !== -1;
                    return (
                      <div key={step} className="space-y-1">
                        <div
                          className={`h-1.5 rounded-full ${
                            completed ? 'bg-cyan-500' : 'bg-slate-200 dark:bg-slate-800'
                          }`}
                        />
                        <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                          {step.replace('_', ' ')}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {job.error_message && (
                  <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-600 dark:text-red-300">
                    {job.error_message}
                  </div>
                )}

                <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => toggleLogs(job.id)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-cyan-500 min-h-[36px]"
                  >
                    {logsOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    <span>Worker Logs ({(job.logs || []).length})</span>
                  </button>
                  {job.remote_post_id && (
                    <span className="font-mono text-[11px] text-slate-500">ID: {job.remote_post_id}</span>
                  )}
                </div>

                {logsOpen && (
                  <div className="rounded-lg bg-slate-50 dark:bg-[#090D16] border border-slate-200 dark:border-slate-800 p-3 space-y-2">
                    {(job.logs || []).length === 0 ? (
                      <p className="text-xs text-slate-500">No worker log entries yet.</p>
                    ) : (
                      job.logs.map((log: any) => (
                        <div key={log.id} className="flex items-start justify-between gap-3 text-xs font-mono">
                          <span className={log.level === 'error' ? 'text-red-500' : 'text-slate-700 dark:text-slate-300'}>
                            [{log.level}] {log.message}
                          </span>
                          <span className="text-[11px] text-slate-500 shrink-0">{log.created_at}</span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
