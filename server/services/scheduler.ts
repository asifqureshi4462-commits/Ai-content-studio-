import cron, { type ScheduledTask } from 'node-cron';
import type { DatabaseSync } from 'node:sqlite';
import { APP_TIMEZONE, formatIstDateTime } from '../config.ts';
import {
  checkAccountHealth,
  executePlatformPublish,
  syncConnectedAccountAnalytics,
} from './socialPlatforms.ts';
import { generateAndSendDailyReport } from './notifications.ts';
import { runWithAiFailover } from './aiRouter.ts';

const activeLocks = new Set<string>();
const scheduledTasks: ScheduledTask[] = [];

export async function runWithJobLock<T>(jobName: string, fn: () => Promise<T>): Promise<{ skipped: boolean; result?: T }> {
  if (activeLocks.has(jobName)) {
    return { skipped: true };
  }
  activeLocks.add(jobName);
  try {
    const result = await fn();
    return { skipped: false, result };
  } finally {
    activeLocks.delete(jobName);
  }
}

export async function processApprovedPublishingQueue(db: DatabaseSync): Promise<{ processed: number; failed: number }> {
  const nowIso = new Date().toISOString();
  const dueJobs = db.prepare(`
    SELECT * FROM publishing_jobs
    WHERE status IN ('approved', 'scheduled')
      AND locked_at IS NULL
      AND (scheduled_for_iso IS NULL OR scheduled_for_iso <= ?)
    ORDER BY id ASC
    LIMIT 10
  `).all(nowIso) as any[];

  let processed = 0;
  let failed = 0;

  for (const job of dueJobs) {
    const lockRes = db.prepare(`
      UPDATE publishing_jobs
      SET locked_at = datetime('now'), locked_by = 'scheduler', status = 'uploading', updated_at = datetime('now')
      WHERE id = ? AND locked_at IS NULL AND status IN ('approved', 'scheduled')
    `).run(job.id);

    if (lockRes.changes === 0) continue;

    db.prepare(`INSERT INTO publishing_logs (publishing_job_id, level, message) VALUES (?, 'info', 'Acquired job lock and started upload')`).run(job.id);

    try {
      const asset = db.prepare(`SELECT * FROM video_assets WHERE project_id = ? ORDER BY id DESC LIMIT 1`).get(job.project_id) as any;
      const result = await executePlatformPublish(db, { ...job, status: 'uploading' }, asset);
      db.prepare(`
        UPDATE publishing_jobs
        SET status = 'published', remote_post_id = ?, remote_post_url = ?, locked_at = NULL, locked_by = NULL, updated_at = datetime('now')
        WHERE id = ?
      `).run(result.remotePostId, result.remotePostUrl, job.id);
      db.prepare(`
        INSERT INTO publishing_logs (publishing_job_id, level, message, details_json)
        VALUES (?, 'info', 'Published successfully', ?)
      `).run(job.id, JSON.stringify(result));
      processed++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const nextStatus = /reconnect|not connected|expired/i.test(msg) ? 'needs_reconnection' : 'failed';
      db.prepare(`
        UPDATE publishing_jobs
        SET status = ?, error_message = ?, retry_count = retry_count + 1, locked_at = NULL, locked_by = NULL, updated_at = datetime('now')
        WHERE id = ?
      `).run(nextStatus, msg, job.id);
      db.prepare(`INSERT INTO publishing_logs (publishing_job_id, level, message) VALUES (?, 'error', ?)`).run(job.id, msg);
      failed++;
    }
  }

  return { processed, failed };
}

export function startBackgroundScheduler(db: DatabaseSync): void {
  stopBackgroundScheduler();

  const getCron = (key: string, fallback: string): string => {
    const row = db.prepare(`SELECT value FROM system_settings WHERE key = ?`).get(key) as { value: string } | undefined;
    return row?.value && cron.validate(row.value) ? row.value : fallback;
  };

  const opts = { timezone: APP_TIMEZONE };

  // 07:00 IST — Sync connected account analytics
  scheduledTasks.push(
    cron.schedule(getCron('cron_analytics_sync', '0 7 * * *'), () => {
      void runWithJobLock('analytics_sync', async () => {
        const accounts = db.prepare(`SELECT * FROM social_accounts WHERE status = 'connected'`).all() as any[];
        for (const acc of accounts) {
          await checkAccountHealth(db, acc.id);
          await syncConnectedAccountAnalytics(db, acc.user_id, acc);
        }
      });
    }, opts)
  );

  // 07:30 IST — Detect channel problems from real analytics snapshots
  scheduledTasks.push(
    cron.schedule(getCron('cron_problem_detector', '30 7 * * *'), () => {
      void runWithJobLock('problem_detector', async () => {
        const owners = db.prepare(`SELECT id FROM users`).all() as Array<{ id: number }>;
        for (const owner of owners) {
          const rows = db.prepare(`SELECT * FROM channel_analytics WHERE user_id = ? ORDER BY metric_date DESC LIMIT 30`).all(owner.id) as any[];
          if (rows.length < 2) continue;
          await runWithAiFailover(db, {
            taskType: 'analytics_interpretation',
            userId: owner.id,
            useHighThinking: true,
            prompt: `Analyze these real channel analytics snapshots (last 30 days) and summarize any clear metric declines without inventing numbers:\n${JSON.stringify(rows)}`,
          }).catch(() => {});
        }
      });
    }, opts)
  );

  // 08:00 IST — Daily AI Topic Research
  scheduledTasks.push(
    cron.schedule(getCron('cron_topic_research', '0 8 * * *'), () => {
      void runWithJobLock('topic_research', async () => {
        const owners = db.prepare(`SELECT id, preferred_language FROM users`).all() as Array<{ id: number; preferred_language: string }>;
        for (const owner of owners) {
          const { date } = formatIstDateTime();
          const already = db.prepare(`SELECT COUNT(*) as c FROM topic_recommendations WHERE user_id = ? AND date(created_at) = date(?)`).get(owner.id, date) as { c: number };
          if (already.c > 0) continue;
          await runWithAiFailover(db, {
            taskType: 'topic_research',
            userId: owner.id,
            useGoogleSearch: true,
            prompt: `Generate 3 timely creator video topic ideas for YouTube/Instagram/Facebook in ${owner.preferred_language} for ${date}.`,
          }).catch(() => {});
        }
      });
    }, opts)
  );

  // 08:15 IST — Send Daily Report Notification
  scheduledTasks.push(
    cron.schedule(getCron('cron_daily_report', '15 8 * * *'), () => {
      void runWithJobLock('daily_report', async () => {
        const owners = db.prepare(`SELECT id FROM users`).all() as Array<{ id: number }>;
        for (const owner of owners) {
          await generateAndSendDailyReport(db, owner.id);
        }
      });
    }, opts)
  );

  // Every 30 minutes — Check approved publishing queue
  scheduledTasks.push(
    cron.schedule(getCron('cron_publishing_queue', '*/30 * * * *'), () => {
      void runWithJobLock('publishing_queue', async () => {
        await processApprovedPublishingQueue(db);
      });
    }, opts)
  );
}

export function stopBackgroundScheduler(): void {
  while (scheduledTasks.length > 0) {
    const t = scheduledTasks.pop();
    t?.stop();
  }
}
