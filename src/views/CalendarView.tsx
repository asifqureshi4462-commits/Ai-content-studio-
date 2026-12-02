import React, { useEffect, useState } from 'react';
import { Calendar as CalendarIcon, CheckCircle2, Clock } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { ContentProject, SocialPlatform } from '../types.ts';

interface CalendarViewProps {
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  onApproved: () => void;
}

export const CalendarView: React.FC<CalendarViewProps> = ({ onNotify, onApproved }) => {
  const [events, setEvents] = useState<any[]>([]);
  const [projects, setProjects] = useState<ContentProject[]>([]);
  const [projectId, setProjectId] = useState<number | ''>('');
  const [platform, setPlatform] = useState<SocialPlatform>('youtube');
  const [scheduledDate, setScheduledDate] = useState(new Date().toISOString().slice(0, 10));
  const [scheduledTime, setScheduledTime] = useState('18:30');
  const [approvedTitle, setApprovedTitle] = useState('');
  const [approvedDescription, setApprovedDescription] = useState('');
  const [approvedTags, setApprovedTags] = useState('');
  const [ownerConfirmed, setOwnerConfirmed] = useState(false);
  const [recommendation, setRecommendation] = useState<any>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = async () => {
    const [calRes, vidRes] = await Promise.all([
      apiFetch('/calendar'),
      apiFetch<{ projects: ContentProject[] }>('/videos'),
    ]);
    setEvents(calRes.events || []);
    const list = vidRes.projects || [];
    setProjects(list);
    if (!projectId && list.length > 0) {
      setProjectId(list[0].id);
      setApprovedTitle(list[0].title);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const fetchRecommendedTime = async () => {
    try {
      const res = await apiFetch(`/calendar/recommend-time?platform=${platform}`);
      setRecommendation(res);
      setScheduledDate(res.recommendedDate);
      setScheduledTime(res.recommendedTime);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to get recommendation');
    }
  };

  const handleProjectChange = (id: number) => {
    setProjectId(id);
    const p = projects.find((x) => x.id === id);
    if (p) {
      setApprovedTitle(p.title);
      const seo = p.seo?.find((s) => s.platform === platform);
      if (seo) {
        if (seo.title) setApprovedTitle(seo.title);
        setApprovedDescription(seo.description);
        setApprovedTags(seo.tags_json ? JSON.parse(seo.tags_json).join(', ') : '');
      }
    }
  };

  const handleApproveAndSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || !ownerConfirmed) {
      onNotify('error', 'Explicit owner approval confirmation checkbox is required.');
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch('/publishing/approve', {
        method: 'POST',
        body: JSON.stringify({
          projectId,
          platform,
          scheduledDate,
          scheduledTime,
          approvedTitle,
          approvedDescription,
          approvedTags: approvedTags.split(',').map((t) => t.trim()).filter(Boolean),
          ownerConfirmed,
          isAiRecommended: Boolean(recommendation),
          isExperimental: recommendation?.isExperimental ?? true,
        }),
      });
      onNotify('success', `Approved and scheduled for ${platform} (${scheduledDate} ${scheduledTime} IST)`);
      setOwnerConfirmed(false);
      await load();
      onApproved();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Approval failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid lg:grid-cols-2 gap-6">
      {/* Approval & Scheduling Form */}
      <form onSubmit={handleApproveAndSchedule} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">Owner Approval & Smart Scheduler</h2>
            <p className="text-xs text-slate-500">Timezone: Asia/Kolkata (IST) · Nothing publishes without approval</p>
          </div>
          <button
            type="button"
            onClick={fetchRecommendedTime}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[38px]"
          >
            <Clock className="w-3.5 h-3.5 text-cyan-500" />
            <span>AI Best Time</span>
          </button>
        </div>

        {recommendation && (
          <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/5 p-3 text-xs space-y-1">
            <div className="font-semibold text-cyan-700 dark:text-cyan-300">
              {recommendation.isExperimental ? 'Experimental Time Suggestion' : 'Data-Backed Time Suggestion'} — {recommendation.recommendedTime} IST
            </div>
            <p className="text-slate-600 dark:text-slate-400">{recommendation.reason}</p>
            <p className="text-slate-500">{recommendation.disclaimer}</p>
          </div>
        )}

        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Video Project</label>
            <select
              value={projectId}
              onChange={(e) => handleProjectChange(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2 text-xs"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.title}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Target Platform</label>
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value as SocialPlatform)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2 text-xs"
            >
              <option value="youtube">YouTube</option>
              <option value="instagram">Instagram</option>
              <option value="facebook">Facebook</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Publish Date (IST)</label>
            <input type="date" required value={scheduledDate} onChange={(e) => setScheduledDate(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs" />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Publish Time (IST)</label>
            <input type="time" required value={scheduledTime} onChange={(e) => setScheduledTime(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs" />
          </div>
        </div>

        <div>
          <label className="block text-xs text-slate-500 mb-1">Final Approved Title</label>
          <input type="text" required value={approvedTitle} onChange={(e) => setApprovedTitle(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs" />
        </div>

        <div>
          <label className="block text-xs text-slate-500 mb-1">Final Approved Description / Caption</label>
          <textarea rows={3} value={approvedDescription} onChange={(e) => setApprovedDescription(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs" />
        </div>

        <div>
          <label className="block text-xs text-slate-500 mb-1">Approved Tags / Hashtags (comma-separated)</label>
          <input type="text" value={approvedTags} onChange={(e) => setApprovedTags(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2 text-xs" />
        </div>

        <label className="flex items-start gap-2.5 text-xs cursor-pointer p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090D16]">
          <input
            type="checkbox"
            checked={ownerConfirmed}
            onChange={(e) => setOwnerConfirmed(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-cyan-600"
          />
          <span>
            I have reviewed the video, platform, title, description, tags, thumbnail, and Asia/Kolkata schedule slot and explicitly approve entering the publishing queue.
          </span>
        </label>

        <button
          type="submit"
          disabled={submitting || !projectId}
          className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-600 py-3 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-50 min-h-[44px]"
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>{submitting ? 'Approving...' : 'Approve & Schedule Job'}</span>
        </button>
      </form>

      {/* Calendar Schedule List */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
        <h2 className="text-base font-semibold flex items-center gap-2">
          <CalendarIcon className="w-4 h-4 text-cyan-500" />
          <span>Content Calendar (Asia/Kolkata)</span>
        </h2>

        {events.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">
            No scheduled slots yet. Approve a project on the left to populate your publishing calendar.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {events.map((ev) => (
              <div key={ev.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">{ev.project_title}</div>
                  <div className="text-slate-500 mt-0.5 capitalize">
                    {ev.platform} · {ev.scheduled_date} at {ev.scheduled_time} IST
                    {ev.is_experimental ? ' · Experimental slot' : ''}
                  </div>
                </div>
                <span className="font-mono text-emerald-600 dark:text-emerald-400 shrink-0">
                  {ev.approved_by_owner ? 'Approved' : 'Draft'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
