import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import type { DatabaseSync } from 'node:sqlite';
import { encryptSecret, maskSecret } from '../config.ts';
import { logAudit } from '../db.ts';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import { runWithAiFailover, type TaskType } from '../services/aiRouter.ts';
import { dispatchNotification, generateAndSendDailyReport } from '../services/notifications.ts';
import { startBackgroundScheduler } from '../services/scheduler.ts';

export function createOpsAndSettingsRouter(db: DatabaseSync, requireAuth: any) {
  const router = Router();

  // Notifications
  router.get('/notifications', requireAuth, (req: AuthenticatedRequest, res) => {
    const notifications = db.prepare(`SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50`).all(req.authUser!.id);
    const prefs = db.prepare(`SELECT * FROM notification_preferences WHERE user_id = ?`).get(req.authUser!.id);
    res.json({
      notifications,
      preferences: prefs || null,
      telegramConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
      webPushVapidPublicKey: process.env.VAPID_PUBLIC_KEY || null,
    });
  });

  router.post('/notifications/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?`).run(req.params.id, req.authUser!.id);
    res.json({ ok: true });
  });

  router.post('/notifications/read-all', requireAuth, (req: AuthenticatedRequest, res) => {
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ?`).run(req.authUser!.id);
    res.json({ ok: true });
  });

  router.put('/notifications/preferences', requireAuth, (req: AuthenticatedRequest, res) => {
    const b = req.body || {};
    db.prepare(`
      INSERT INTO notification_preferences (
        user_id, in_app_enabled, web_push_enabled, telegram_enabled, daily_report_time, notify_failures, notify_approvals
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        in_app_enabled = excluded.in_app_enabled,
        web_push_enabled = excluded.web_push_enabled,
        telegram_enabled = excluded.telegram_enabled,
        daily_report_time = excluded.daily_report_time,
        notify_failures = excluded.notify_failures,
        notify_approvals = excluded.notify_approvals,
        updated_at = datetime('now')
    `).run(
      req.authUser!.id,
      b.inAppEnabled ? 1 : 0,
      b.webPushEnabled ? 1 : 0,
      b.telegramEnabled ? 1 : 0,
      String(b.dailyReportTime || '08:15'),
      b.notifyFailures ? 1 : 0,
      b.notifyApprovals ? 1 : 0
    );
    res.json({ ok: true });
  });

  router.post('/notifications/push-subscribe', requireAuth, (req: AuthenticatedRequest, res) => {
    const sub = req.body?.subscription;
    if (!sub?.endpoint || !sub?.keys) {
      res.status(400).json({ error: 'Invalid PushSubscription payload' });
      return;
    }
    db.prepare(`
      INSERT INTO push_subscriptions (user_id, endpoint, keys_json) VALUES (?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET keys_json = excluded.keys_json
    `).run(req.authUser!.id, String(sub.endpoint), JSON.stringify(sub.keys));
    res.status(201).json({ ok: true });
  });

  router.post('/notifications/daily-report', requireAuth, async (req: AuthenticatedRequest, res) => {
    const report = await generateAndSendDailyReport(db, req.authUser!.id);
    res.json(report);
  });

  router.post('/notifications/test', requireAuth, async (req: AuthenticatedRequest, res) => {
    const result = await dispatchNotification(db, req.authUser!.id, {
      category: 'system',
      title: 'Test Studio Notification',
      body: 'Notification pipeline test from AI Creator Growth Studio.',
      severity: 'info',
    });
    res.json(result);
  });

  // AI Provider Manager (never returns plaintext API keys to browser!)
  router.get('/ai-providers', requireAuth, (_req, res) => {
    const providers = db.prepare(`SELECT * FROM ai_providers ORDER BY is_primary DESC, priority ASC`).all() as any[];
    for (const p of providers) {
      // Mask keys strictly — never send encrypted or raw key values to frontend
      p.keys = db.prepare(`
        SELECT id, label, key_masked, is_active, failure_count, last_used_at, created_at
        FROM ai_provider_keys WHERE provider_id = ? ORDER BY id DESC
      `).all(p.id);
      const envKeyMap: Record<string, boolean> = {
        gemini: Boolean(process.env.GEMINI_API_KEY),
        openai: Boolean(process.env.OPENAI_API_KEY),
        anthropic: Boolean(process.env.ANTHROPIC_API_KEY),
        openrouter: Boolean(process.env.OPENROUTER_API_KEY),
      };
      p.envKeyConfigured = envKeyMap[p.slug] ?? false;
    }
    const taskRouting = db.prepare(`SELECT * FROM ai_model_configs ORDER BY id ASC`).all();
    const usageLogs = db.prepare(`SELECT * FROM ai_usage_logs ORDER BY id DESC LIMIT 30`).all();
    res.json({ providers, taskRouting, usageLogs });
  });

  router.post('/ai-providers/:slug/keys', requireAuth, (req: AuthenticatedRequest, res) => {
    const provider = db.prepare(`SELECT * FROM ai_providers WHERE slug = ?`).get(req.params.slug) as any;
    if (!provider) {
      res.status(404).json({ error: 'Unknown provider' });
      return;
    }
    const label = String(req.body?.label || 'Primary Key').trim().slice(0, 60);
    const apiKey = String(req.body?.apiKey || '').trim();
    if (apiKey.length < 10) {
      res.status(400).json({ error: 'API key looks too short.' });
      return;
    }
    const r = db.prepare(`
      INSERT INTO ai_provider_keys (provider_id, label, key_enc, key_masked)
      VALUES (?, ?, ?, ?)
    `).run(provider.id, label, encryptSecret(apiKey), maskSecret(apiKey));
    logAudit(db, req.authUser!.id, 'ai_key_added', 'ai_provider', String(req.params.slug), label, req.ip);
    res.status(201).json({ id: Number(r.lastInsertRowid), label, key_masked: maskSecret(apiKey) });
  });

  router.delete('/ai-providers/:slug/keys/:keyId', requireAuth, (req: AuthenticatedRequest, res) => {
    db.prepare(`DELETE FROM ai_provider_keys WHERE id = ?`).run(req.params.keyId);
    logAudit(db, req.authUser!.id, 'ai_key_removed', 'ai_provider', String(req.params.slug), String(req.params.keyId), req.ip);
    res.json({ ok: true });
  });

  router.put('/ai-providers/:slug', requireAuth, (req: AuthenticatedRequest, res) => {
    const b = req.body || {};
    if (b.isPrimary) {
      db.prepare(`UPDATE ai_providers SET is_primary = 0`).run();
    }
    db.prepare(`
      UPDATE ai_providers
      SET enabled = COALESCE(?, enabled),
          priority = COALESCE(?, priority),
          is_primary = COALESCE(?, is_primary),
          updated_at = datetime('now')
      WHERE slug = ?
    `).run(
      b.enabled !== undefined ? (b.enabled ? 1 : 0) : null,
      b.priority !== undefined ? Number(b.priority) : null,
      b.isPrimary !== undefined ? (b.isPrimary ? 1 : 0) : null,
      req.params.slug
    );
    res.json({ ok: true });
  });

  router.put('/ai-providers/routing/:taskType', requireAuth, (req: AuthenticatedRequest, res) => {
    const b = req.body || {};
    db.prepare(`
      UPDATE ai_model_configs
      SET provider_slug = ?, model_id = ?, backup_provider_slug = ?, backup_model_id = ?, updated_at = datetime('now')
      WHERE task_type = ?
    `).run(
      String(b.providerSlug),
      String(b.modelId),
      b.backupProviderSlug ? String(b.backupProviderSlug) : null,
      b.backupModelId ? String(b.backupModelId) : null,
      req.params.taskType
    );
    res.json({ ok: true });
  });

  router.post('/ai-providers/:slug/test', requireAuth, async (req: AuthenticatedRequest, res) => {
    const slug = String(req.params.slug);
    const modelMap: Record<string, string> = {
      gemini: 'gemini-3.1-flash-lite',
      openai: 'gpt-4o-mini',
      anthropic: 'claude-3-5-haiku-latest',
      openrouter: 'openai/gpt-4o-mini',
    };
    try {
      const started = Date.now();
      const out = await runWithAiFailover(db, {
        taskType: 'daily_reports',
        userId: req.authUser!.id,
        preferredModel: slug === 'gemini' ? 'gemini-3.1-flash-lite' : undefined,
        prompt: 'Respond with exactly: OK',
      });
      res.json({
        ok: true,
        providerUsed: out.providerUsed,
        modelUsed: out.modelUsed || modelMap[slug],
        latencyMs: Date.now() - started,
        failovers: out.failovers,
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Provider test failed' });
    }
  });

  // Settings, Schedules, Audit Logs & Backup / Deployment Export
  router.get('/settings', requireAuth, (req: AuthenticatedRequest, res) => {
    const settingsRows = db.prepare(`SELECT key, value FROM system_settings`).all() as Array<{ key: string; value: string }>;
    const settings: Record<string, string> = {};
    for (const r of settingsRows) settings[r.key] = r.value;
    const auditLogs = db.prepare(`SELECT * FROM audit_logs ORDER BY id DESC LIMIT 40`).all();
    const user = db.prepare(`SELECT id, email, name, preferred_language, timezone, two_factor_enabled FROM users WHERE id = ?`).get(req.authUser!.id);
    res.json({ settings, auditLogs, user });
  });

  router.put('/settings', requireAuth, (req: AuthenticatedRequest, res) => {
    const updates = req.body?.settings as Record<string, string> | undefined;
    if (updates && typeof updates === 'object') {
      const upsert = db.prepare(`
        INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
      `);
      for (const [k, v] of Object.entries(updates)) {
        if (/^[a-z0-9_]+$/i.test(k)) {
          upsert.run(k, String(v));
        }
      }
      startBackgroundScheduler(db);
    }
    if (req.body?.preferredLanguage || req.body?.name) {
      db.prepare(`
        UPDATE users SET preferred_language = COALESCE(?, preferred_language), name = COALESCE(?, name), updated_at = datetime('now')
        WHERE id = ?
      `).run(req.body.preferredLanguage ?? null, req.body.name ?? null, req.authUser!.id);
    }
    logAudit(db, req.authUser!.id, 'settings_updated', 'system_settings', undefined, undefined, req.ip);
    res.json({ ok: true });
  });

  // Safe JSON data backup export (excludes encrypted token/key blobs!)
  router.get('/settings/backup', requireAuth, (req: AuthenticatedRequest, res) => {
    const userId = req.authUser!.id;
    const backup = {
      exportedAt: new Date().toISOString(),
      timezone: 'Asia/Kolkata',
      projects: db.prepare(`SELECT * FROM content_projects WHERE user_id = ?`).all(userId),
      seo: db.prepare(`SELECT s.* FROM seo_metadata s JOIN content_projects p ON p.id = s.project_id WHERE p.user_id = ?`).all(userId),
      analytics: db.prepare(`SELECT * FROM channel_analytics WHERE user_id = ?`).all(userId),
      topics: db.prepare(`SELECT * FROM topic_recommendations WHERE user_id = ?`).all(userId),
      problems: db.prepare(`SELECT * FROM detected_problems WHERE user_id = ?`).all(userId),
      calendar: db.prepare(`SELECT * FROM content_calendar WHERE user_id = ?`).all(userId),
      publishingJobs: db.prepare(`SELECT * FROM publishing_jobs WHERE user_id = ?`).all(userId),
    };
    logAudit(db, userId, 'backup_exported', 'database', undefined, undefined, req.ip);
    res.setHeader('Content-Disposition', `attachment; filename="creator-studio-backup-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json(backup);
  });

  // Complete sanitized project source + deployment ZIP export (excludes .env secrets, node_modules, storage media)
  router.get('/settings/export-zip', requireAuth, async (req: AuthenticatedRequest, res) => {
    const zip = new JSZip();
    const root = process.cwd();
    const excludeTop = new Set(['node_modules', 'dist', 'storage', 'data', '.git', '.env']);

    function addDirToZip(dirPath: string, zipFolder: JSZip) {
      for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
        if (excludeTop.has(entry.name) || entry.name.startsWith('.env.') && entry.name !== '.env.example') continue;
        const full = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
          addDirToZip(full, zipFolder.folder(entry.name)!);
        } else if (entry.isFile()) {
          zipFolder.file(entry.name, fs.readFileSync(full));
        }
      }
    }

    addDirToZip(root, zip);
    const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    logAudit(db, req.authUser!.id, 'project_zip_exported', 'archive', undefined, undefined, req.ip);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="ai-creator-growth-studio.zip"');
    res.send(buffer);
  });

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', timezone: 'Asia/Kolkata', timestamp: new Date().toISOString() });
  });

  // Unused TaskType export silencer check
  const _t: TaskType = 'daily_reports';
  void _t;

  return router;
}
