import { createRequire } from 'node:module';
import type { DatabaseSync } from 'node:sqlite';
import { formatIstDateTime } from '../config.ts';

const require = createRequire(import.meta.url);
const webpush = require('web-push') as typeof import('web-push');

let vapidConfigured = false;
function ensureVapid(): boolean {
  if (vapidConfigured) return true;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    webpush.setVapidDetails(
      'mailto:owner@creatorgrowth.local',
      process.env.VAPID_PUBLIC_KEY,
      process.env.VAPID_PRIVATE_KEY
    );
    vapidConfigured = true;
    return true;
  }
  return false;
}

export interface NotificationPayload {
  category: 'daily_report' | 'publishing' | 'ai_provider' | 'problem' | 'topic' | 'system';
  title: string;
  body: string;
  severity?: 'info' | 'warning' | 'error' | 'success';
  metadata?: Record<string, unknown>;
}

export async function dispatchNotification(
  db: DatabaseSync,
  userId: number,
  payload: NotificationPayload
): Promise<{ notificationId: number; telegramSent: boolean; pushSentCount: number }> {
  const result = db.prepare(`
    INSERT INTO notifications (user_id, category, title, body, severity, metadata_json)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    userId,
    payload.category,
    payload.title,
    payload.body,
    payload.severity || 'info',
    payload.metadata ? JSON.stringify(payload.metadata) : null
  );

  const prefs = db.prepare(`SELECT * FROM notification_preferences WHERE user_id = ?`).get(userId) as any;
  let telegramSent = false;
  let pushSentCount = 0;

  if (prefs?.telegram_enabled && process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) {
    try {
      const tgRes = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: process.env.TELEGRAM_CHAT_ID,
          text: `*${payload.title}*\n\n${payload.body}`,
          parse_mode: 'Markdown',
        }),
      });
      telegramSent = tgRes.ok;
    } catch {
      telegramSent = false;
    }
  }

  if (prefs?.web_push_enabled && ensureVapid()) {
    const subs = db.prepare(`SELECT * FROM push_subscriptions WHERE user_id = ?`).all(userId) as Array<{
      id: number;
      endpoint: string;
      keys_json: string;
    }>;
    for (const sub of subs) {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: JSON.parse(sub.keys_json) },
          JSON.stringify({ title: payload.title, body: payload.body })
        );
        pushSentCount++;
      } catch {
        // Remove stale push subscription on permanent failure
      }
    }
  }

  return {
    notificationId: Number(result.lastInsertRowid),
    telegramSent,
    pushSentCount,
  };
}

export async function generateAndSendDailyReport(db: DatabaseSync, userId: number): Promise<any> {
  const { date, time } = formatIstDateTime();

  const topics = db.prepare(`
    SELECT topic_title, recommended_platform, priority FROM topic_recommendations
    WHERE user_id = ? ORDER BY id DESC LIMIT 3
  `).all(userId) as any[];

  const openProblems = db.prepare(`
    SELECT problem_name, severity, platform FROM detected_problems
    WHERE user_id = ? AND status = 'open' ORDER BY id DESC LIMIT 3
  `).all(userId) as any[];

  const pendingApprovals = (db.prepare(`
    SELECT COUNT(*) AS cnt FROM publishing_jobs WHERE user_id = ? AND status = 'awaiting_approval'
  `).get(userId) as any)?.cnt ?? 0;

  const failedJobs = (db.prepare(`
    SELECT COUNT(*) AS cnt FROM publishing_jobs WHERE user_id = ? AND status = 'failed'
  `).get(userId) as any)?.cnt ?? 0;

  const scheduledJobs = (db.prepare(`
    SELECT COUNT(*) AS cnt FROM publishing_jobs WHERE user_id = ? AND status IN ('approved', 'scheduled')
  `).get(userId) as any)?.cnt ?? 0;

  const unhealthyProviders = db.prepare(`
    SELECT display_name, health_status FROM ai_providers WHERE enabled = 1 AND health_status IN ('degraded', 'auth_error')
  `).all() as any[];

  const lines: string[] = [
    `Daily Studio Brief (${date} ${time} IST)`,
    `• Pending Approvals: ${pendingApprovals} | Scheduled: ${scheduledJobs} | Failed Jobs: ${failedJobs}`,
  ];

  if (topics.length > 0) {
    lines.push(`• Top AI Topics: ${topics.map((t) => `${t.topic_title} (${t.recommended_platform})`).join('; ')}`);
  } else {
    lines.push('• Top AI Topics: Run Daily Topic Research to generate today’s ranked topics.');
  }

  if (openProblems.length > 0) {
    lines.push(`• Open Channel Problems: ${openProblems.map((p) => `[${p.severity}] ${p.problem_name}`).join('; ')}`);
  }

  if (unhealthyProviders.length > 0) {
    lines.push(`• AI Provider Alerts: ${unhealthyProviders.map((p) => `${p.display_name} (${p.health_status})`).join(', ')}`);
  }

  const body = lines.join('\n');
  const dispatch = await dispatchNotification(db, userId, {
    category: 'daily_report',
    title: `Daily Growth Report — ${date}`,
    body,
    severity: failedJobs > 0 || unhealthyProviders.length > 0 ? 'warning' : 'info',
    metadata: { pendingApprovals, failedJobs, scheduledJobs, topicsCount: topics.length, openProblemsCount: openProblems.length },
  });

  return { date, time, body, ...dispatch };
}
