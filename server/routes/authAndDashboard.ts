import { Router } from 'express';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  decryptSecret,
  encryptSecret,
  generateTotpSecret,
  getTotpOtpAuthUri,
  hashPassword,
  signSessionToken,
  verifyPassword,
  verifyTotpCode,
} from '../config.ts';
import { logAudit } from '../db.ts';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import {
  buildOAuthAuthorizeUrl,
  checkAccountHealth,
  exchangeOAuthCode,
  getPlatformCredentialsStatus,
  refreshPlatformToken,
  syncConnectedAccountAnalytics,
  type SocialPlatform,
} from '../services/socialPlatforms.ts';

export function createAuthAndDashboardRouter(db: DatabaseSync, requireAuth: any) {
  const router = Router();

  function issueSession(user: any, req: any, res: any): string {
    const sessionId = crypto.randomUUID();
    const expMs = Date.now() + 7 * 24 * 60 * 60 * 1000;
    const token = signSessionToken({
      userId: user.id,
      email: user.email,
      sessionId,
      exp: expMs,
    });
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    db.prepare(`
      INSERT INTO user_sessions (id, user_id, token_hash, user_agent, ip_address, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      sessionId,
      user.id,
      tokenHash,
      String(req.headers['user-agent'] || '').slice(0, 200),
      req.ip || null,
      new Date(expMs).toISOString()
    );

    res.cookie('studio_session', token, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    return token;
  }

  // Public auth status check (never exposes sensitive user data)
  router.get('/auth/status', (_req, res) => {
    const owner = db.prepare(`SELECT id, two_factor_enabled FROM users ORDER BY id ASC LIMIT 1`).get() as any;
    const envPasscodeConfigured = Boolean(process.env.OWNER_PASSCODE && process.env.OWNER_PASSCODE.trim().length > 0);
    res.json({
      ownerClaimed: Boolean(owner),
      envPasscodeConfigured,
      registrationOpen: !owner,
      twoFactorRequired: Boolean(owner?.two_factor_enabled),
    });
  });

  // First-run owner claim (locks permanently once claimed)
  router.post('/auth/setup', (req, res) => {
    const existing = db.prepare(`SELECT id FROM users LIMIT 1`).get();
    if (existing) {
      res.status(403).json({ error: 'Owner account is already claimed. Public registration is disabled.' });
      return;
    }

    const email = String(req.body?.email || '').trim().toLowerCase();
    const name = String(req.body?.name || 'Studio Owner').trim().slice(0, 80);
    const password = String(req.body?.password || '');

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }

    const recoveryCode = crypto.randomBytes(6).toString('hex').toUpperCase();
    const passwordHash = hashPassword(password);
    const recoveryHash = hashPassword(recoveryCode);

    const insertRes = db.prepare(`
      INSERT INTO users (email, name, password_hash, role, recovery_code_hash)
      VALUES (?, ?, ?, 'owner', ?)
    `).run(email, name, passwordHash, recoveryHash);

    const userId = Number(insertRes.lastInsertRowid);
    db.prepare(`INSERT OR IGNORE INTO notification_preferences (user_id) VALUES (?)`).run(userId);
    const user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as any;

    const token = issueSession(user, req, res);
    logAudit(db, userId, 'owner_setup_completed', 'user', String(userId), 'Owner account claimed', req.ip);

    res.status(201).json({
      token,
      recoveryCode,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        twoFactorEnabled: Boolean(user.two_factor_enabled),
        preferredLanguage: user.preferred_language,
        timezone: user.timezone,
      },
    });
  });

  router.post('/auth/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const totpCode = String(req.body?.totpCode || '').trim();

    let user = db.prepare(`SELECT * FROM users WHERE email = ?`).get(email) as any;
    const envPasscode = process.env.OWNER_PASSCODE?.trim();

    if (!user && envPasscode && password === envPasscode) {
      // Auto-bootstrap owner from env passcode if not yet claimed
      const hash = hashPassword(password);
      const r = db.prepare(`INSERT INTO users (email, name, password_hash, role) VALUES (?, 'Studio Owner', ?, 'owner')`).run(
        email || 'owner@creatorgrowth.local',
        hash
      );
      const userId = Number(r.lastInsertRowid);
      db.prepare(`INSERT OR IGNORE INTO notification_preferences (user_id) VALUES (?)`).run(userId);
      user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as any;
    }

    if (!user) {
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    const envMatches = Boolean(envPasscode && password.length > 0 && password === envPasscode);
    const dbMatches = verifyPassword(password, user.password_hash);
    if (!envMatches && !dbMatches) {
      logAudit(db, user.id, 'login_failed', 'user', String(user.id), 'Invalid password', req.ip);
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    if (user.two_factor_enabled && user.two_factor_secret_enc) {
      if (!totpCode) {
        res.status(200).json({ requiresTwoFactor: true });
        return;
      }
      const secret = decryptSecret(user.two_factor_secret_enc);
      if (!verifyTotpCode(secret, totpCode)) {
        res.status(401).json({ error: 'Invalid two-factor authentication code.' });
        return;
      }
    }

    const token = issueSession(user, req, res);
    logAudit(db, user.id, 'login_success', 'user', String(user.id), undefined, req.ip);

    res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        twoFactorEnabled: Boolean(user.two_factor_enabled),
        preferredLanguage: user.preferred_language,
        timezone: user.timezone,
      },
    });
  });

  router.post('/auth/reset-password', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const recoveryCode = String(req.body?.recoveryCode || '').trim().toUpperCase();
    const newPassword = String(req.body?.newPassword || '');

    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }

    const user = db.prepare(`SELECT * FROM users WHERE email = ?`).get(email) as any;
    if (!user || !user.recovery_code_hash || !verifyPassword(recoveryCode, user.recovery_code_hash)) {
      res.status(401).json({ error: 'Invalid email or recovery code.' });
      return;
    }

    const newRecoveryCode = crypto.randomBytes(6).toString('hex').toUpperCase();
    db.prepare(`
      UPDATE users SET password_hash = ?, recovery_code_hash = ?, updated_at = datetime('now') WHERE id = ?
    `).run(hashPassword(newPassword), hashPassword(newRecoveryCode), user.id);

    db.prepare(`UPDATE user_sessions SET revoked_at = datetime('now') WHERE user_id = ?`).run(user.id);
    logAudit(db, user.id, 'password_reset', 'user', String(user.id), undefined, req.ip);

    res.json({ ok: true, newRecoveryCode });
  });

  router.post('/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    db.prepare(`UPDATE user_sessions SET revoked_at = datetime('now') WHERE id = ?`).run(req.authUser!.sessionId);
    res.clearCookie('studio_session', { httpOnly: true, secure: true, sameSite: 'none', partitioned: true });
    logAudit(db, req.authUser!.id, 'logout', 'session', req.authUser!.sessionId, undefined, req.ip);
    res.json({ ok: true });
  });

  router.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = db.prepare(`SELECT id, email, name, role, two_factor_enabled, preferred_language, timezone FROM users WHERE id = ?`).get(req.authUser!.id) as any;
    res.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        twoFactorEnabled: Boolean(user.two_factor_enabled),
        preferredLanguage: user.preferred_language,
        timezone: user.timezone,
      },
    });
  });

  router.post('/auth/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }
    const user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(req.authUser!.id) as any;
    if (!verifyPassword(currentPassword, user.password_hash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }
    db.prepare(`UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`).run(hashPassword(newPassword), user.id);
    logAudit(db, user.id, 'password_changed', 'user', String(user.id), undefined, req.ip);
    res.json({ ok: true });
  });

  router.post('/auth/2fa/setup', requireAuth, (req: AuthenticatedRequest, res) => {
    const secret = generateTotpSecret();
    const uri = getTotpOtpAuthUri(secret, req.authUser!.email);
    db.prepare(`UPDATE users SET two_factor_secret_enc = ?, updated_at = datetime('now') WHERE id = ?`).run(
      encryptSecret(secret),
      req.authUser!.id
    );
    res.json({ secret, otpauthUri: uri });
  });

  router.post('/auth/2fa/enable', requireAuth, (req: AuthenticatedRequest, res) => {
    const code = String(req.body?.code || '').trim();
    const user = db.prepare(`SELECT two_factor_secret_enc FROM users WHERE id = ?`).get(req.authUser!.id) as any;
    if (!user?.two_factor_secret_enc) {
      res.status(400).json({ error: 'Run 2FA setup first.' });
      return;
    }
    const secret = decryptSecret(user.two_factor_secret_enc);
    if (!verifyTotpCode(secret, code)) {
      res.status(400).json({ error: 'Invalid 6-digit verification code.' });
      return;
    }
    db.prepare(`UPDATE users SET two_factor_enabled = 1, updated_at = datetime('now') WHERE id = ?`).run(req.authUser!.id);
    logAudit(db, req.authUser!.id, '2fa_enabled', 'user', String(req.authUser!.id), undefined, req.ip);
    res.json({ ok: true });
  });

  router.post('/auth/2fa/disable', requireAuth, (req: AuthenticatedRequest, res) => {
    db.prepare(`UPDATE users SET two_factor_enabled = 0, two_factor_secret_enc = NULL, updated_at = datetime('now') WHERE id = ?`).run(req.authUser!.id);
    logAudit(db, req.authUser!.id, '2fa_disabled', 'user', String(req.authUser!.id), undefined, req.ip);
    res.json({ ok: true });
  });

  // Dashboard aggregated real data
  router.get('/dashboard', requireAuth, (req: AuthenticatedRequest, res) => {
    const userId = req.authUser!.id;
    const accounts = db.prepare(`
      SELECT id, platform, account_name, handle, follower_count, status, health_message, last_synced_at
      FROM social_accounts WHERE user_id = ?
    `).all(userId) as any[];

    const latestByPlatform = (platform: string) =>
      db.prepare(`
        SELECT * FROM channel_analytics WHERE user_id = ? AND platform = ? ORDER BY metric_date DESC LIMIT 1
      `).get(userId, platform) as any;

    const ytLatest = latestByPlatform('youtube');
    const igLatest = latestByPlatform('instagram');
    const fbLatest = latestByPlatform('facebook');

    const ytHistory = db.prepare(`
      SELECT metric_date, views, reach, followers_total, likes, comments
      FROM channel_analytics WHERE user_id = ? ORDER BY metric_date ASC LIMIT 60
    `).all(userId) as any[];

    const recentVideos = db.prepare(`
      SELECT * FROM video_analytics WHERE user_id = ? ORDER BY snapshot_date DESC, views DESC LIMIT 5
    `).all(userId) as any[];

    const scheduledVideos = db.prepare(`
      SELECT j.*, p.title AS project_title FROM publishing_jobs j
      JOIN content_projects p ON p.id = j.project_id
      WHERE j.user_id = ? AND j.status IN ('approved', 'scheduled')
      ORDER BY j.scheduled_for_iso ASC LIMIT 5
    `).all(userId) as any[];

    const pendingApprovals = (db.prepare(`
      SELECT COUNT(*) AS c FROM publishing_jobs WHERE user_id = ? AND status = 'awaiting_approval'
    `).get(userId) as any)?.c ?? 0;

    const aiProviders = db.prepare(`
      SELECT slug, display_name, enabled, is_primary, health_status, last_latency_ms, last_error
      FROM ai_providers ORDER BY is_primary DESC, priority ASC
    `).all() as any[];

    const latestNotifications = db.prepare(`
      SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 5
    `).all(userId) as any[];

    const openProblemsCount = (db.prepare(`
      SELECT COUNT(*) AS c FROM detected_problems WHERE user_id = ? AND status = 'open'
    `).get(userId) as any)?.c ?? 0;

    res.json({
      kpis: {
        youtubeViews: ytLatest?.views ?? null,
        instagramReach: igLatest?.reach ?? null,
        facebookViews: fbLatest?.views ?? null,
        totalFollowers: accounts.reduce((acc, a) => acc + Number(a.follower_count || 0), 0),
        pendingApprovals,
        scheduledCount: scheduledVideos.length,
        openProblemsCount,
      },
      accounts,
      growthSeries: ytHistory,
      recentVideos,
      scheduledVideos,
      aiProviders,
      latestNotifications,
    });
  });

  // Social Account Manager + per-platform routes (/youtube, /instagram, /facebook)
  router.get('/social-accounts', requireAuth, (req: AuthenticatedRequest, res) => {
    const baseUrl = process.env.APP_URL || process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
    const connected = db.prepare(`SELECT * FROM social_accounts WHERE user_id = ?`).all(req.authUser!.id) as any[];
    const platforms: SocialPlatform[] = ['youtube', 'instagram', 'facebook'];

    const result = platforms.map((platform) => {
      const account = connected.find((c) => c.platform === platform) || null;
      const credStatus = getPlatformCredentialsStatus(platform, baseUrl);
      return {
        platform,
        credentialsConfigured: credStatus.configured,
        missingEnvVars: credStatus.missingEnvVars,
        redirectUri: credStatus.redirectUri,
        account,
      };
    });

    res.json({ platforms: result });
  });

  router.post('/social-accounts/:platform/connect-url', requireAuth, (req: AuthenticatedRequest, res) => {
    const platform = req.params.platform as SocialPlatform;
    if (!['youtube', 'instagram', 'facebook'].includes(platform)) {
      res.status(400).json({ error: 'Unsupported platform' });
      return;
    }
    const baseUrl = process.env.APP_URL || process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
    const state = crypto.randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    db.prepare(`INSERT INTO oauth_states (state, user_id, platform, expires_at) VALUES (?, ?, ?, ?)`).run(
      state,
      req.authUser!.id,
      platform,
      expiresAt
    );

    try {
      const authUrl = buildOAuthAuthorizeUrl(platform, state, baseUrl);
      res.json({ authUrl, state });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'OAuth credentials not configured',
        credentialsRequired: true,
      });
    }
  });

  router.get('/social-accounts/:platform/callback', async (req, res) => {
    const platform = req.params.platform as SocialPlatform;
    const code = String(req.query.code || '');
    const state = String(req.query.state || '');
    if (!code || !state) {
      res.status(400).send('Missing OAuth code or state');
      return;
    }

    const stateRow = db.prepare(`
      SELECT * FROM oauth_states WHERE state = ? AND platform = ? AND datetime(expires_at) > datetime('now')
    `).get(state, platform) as any;

    if (!stateRow) {
      res.status(400).send('Invalid or expired OAuth state parameter.');
      return;
    }
    db.prepare(`DELETE FROM oauth_states WHERE state = ?`).run(state);

    const baseUrl = process.env.APP_URL || process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
    try {
      const exchange = await exchangeOAuthCode(platform, code, baseUrl);
      db.prepare(`
        INSERT INTO social_accounts (user_id, platform, account_external_id, account_name, handle, follower_count, status, health_message, last_synced_at)
        VALUES (?, ?, ?, ?, ?, ?, 'connected', 'Connected via official OAuth', datetime('now'))
        ON CONFLICT(user_id, platform) DO UPDATE SET
          account_external_id = excluded.account_external_id,
          account_name = excluded.account_name,
          handle = excluded.handle,
          follower_count = excluded.follower_count,
          status = 'connected',
          health_message = 'Reconnected via official OAuth',
          updated_at = datetime('now')
      `).run(
        stateRow.user_id,
        platform,
        exchange.accountExternalId,
        exchange.accountName,
        exchange.handle ?? null,
        exchange.followerCount ?? 0
      );

      const acc = db.prepare(`SELECT id FROM social_accounts WHERE user_id = ? AND platform = ?`).get(stateRow.user_id, platform) as any;
      const expiresAt = exchange.expiresInSec ? new Date(Date.now() + exchange.expiresInSec * 1000).toISOString() : null;
      db.prepare(`
        INSERT INTO oauth_tokens (social_account_id, access_token_enc, refresh_token_enc, scopes, expires_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(social_account_id) DO UPDATE SET
          access_token_enc = excluded.access_token_enc,
          refresh_token_enc = COALESCE(excluded.refresh_token_enc, oauth_tokens.refresh_token_enc),
          scopes = excluded.scopes,
          expires_at = excluded.expires_at,
          updated_at = datetime('now')
      `).run(
        acc.id,
        encryptSecret(exchange.accessToken),
        exchange.refreshToken ? encryptSecret(exchange.refreshToken) : null,
        exchange.scopes ?? null,
        expiresAt
      );

      logAudit(db, stateRow.user_id, 'oauth_connected', 'social_account', String(acc.id), platform);
      res.redirect(`/?connected=${platform}`);
    } catch (err) {
      res.status(400).send(`OAuth connection failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  router.post('/social-accounts/:platform/health', requireAuth, async (req: AuthenticatedRequest, res) => {
    const acc = db.prepare(`SELECT * FROM social_accounts WHERE user_id = ? AND platform = ?`).get(req.authUser!.id, req.params.platform) as any;
    if (!acc) {
      res.json({ healthy: false, status: 'disconnected', message: 'Account not connected' });
      return;
    }
    const result = await checkAccountHealth(db, acc.id);
    res.json(result);
  });

  router.post('/social-accounts/:platform/refresh', requireAuth, async (req: AuthenticatedRequest, res) => {
    const acc = db.prepare(`SELECT * FROM social_accounts WHERE user_id = ? AND platform = ?`).get(req.authUser!.id, req.params.platform) as any;
    if (!acc) {
      res.status(404).json({ error: 'Account not connected' });
      return;
    }
    try {
      await refreshPlatformToken(db, acc.id);
      res.json({ ok: true, message: 'Token refreshed' });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Refresh failed' });
    }
  });

  router.post('/social-accounts/:platform/sync', requireAuth, async (req: AuthenticatedRequest, res) => {
    const acc = db.prepare(`SELECT * FROM social_accounts WHERE user_id = ? AND platform = ?`).get(req.authUser!.id, req.params.platform) as any;
    if (!acc) {
      res.status(404).json({ error: 'Connect this account first to sync live platform analytics.' });
      return;
    }
    try {
      const result = await syncConnectedAccountAnalytics(db, req.authUser!.id, acc);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Sync failed' });
    }
  });

  router.delete('/social-accounts/:platform', requireAuth, (req: AuthenticatedRequest, res) => {
    db.prepare(`DELETE FROM social_accounts WHERE user_id = ? AND platform = ?`).run(req.authUser!.id, req.params.platform);
    logAudit(db, req.authUser!.id, 'oauth_disconnected', 'social_account', String(req.params.platform), undefined, req.ip);
    res.json({ ok: true });
  });

  // Dedicated platform summary endpoints requested in API spec
  for (const platform of ['youtube', 'instagram', 'facebook'] as const) {
    router.get(`/${platform}/overview`, requireAuth, (req: AuthenticatedRequest, res) => {
      const account = db.prepare(`SELECT * FROM social_accounts WHERE user_id = ? AND platform = ?`).get(req.authUser!.id, platform);
      const metrics = db.prepare(`SELECT * FROM channel_analytics WHERE user_id = ? AND platform = ? ORDER BY metric_date DESC LIMIT 30`).all(req.authUser!.id, platform);
      const videos = db.prepare(`SELECT * FROM video_analytics WHERE user_id = ? AND platform = ? ORDER BY snapshot_date DESC LIMIT 20`).all(req.authUser!.id, platform);
      res.json({ platform, account: account || null, metrics, videos });
    });
  }

  // Global Studio Search across projects, topics, tasks, and competitors
  router.get('/search', requireAuth, (req: AuthenticatedRequest, res) => {
    const userId = req.authUser!.id;
    const rawQ = String(req.query.q || '').trim().slice(0, 120);
    const escaped = rawQ.replace(/[\\%_]/g, (m) => `\\${m}`);
    const like = `%${escaped}%`;
    const hasQuery = rawQ.length > 0;

    const projects = hasQuery
      ? db.prepare(`
          SELECT id, title, topic, language, target_platforms, status, updated_at
          FROM content_projects
          WHERE user_id = ?
            AND (title LIKE ? ESCAPE '\\' OR COALESCE(topic, '') LIKE ? ESCAPE '\\' OR status LIKE ? ESCAPE '\\' OR language LIKE ? ESCAPE '\\')
          ORDER BY updated_at DESC, id DESC
          LIMIT 8
        `).all(userId, like, like, like, like)
      : db.prepare(`
          SELECT id, title, topic, language, target_platforms, status, updated_at
          FROM content_projects
          WHERE user_id = ?
          ORDER BY updated_at DESC, id DESC
          LIMIT 5
        `).all(userId);

    const recTopics = hasQuery
      ? db.prepare(`
          SELECT id, topic_title AS title, recommended_platform AS platform, priority, status, language, explanation AS summary, created_at
          FROM topic_recommendations
          WHERE user_id = ?
            AND (topic_title LIKE ? ESCAPE '\\' OR explanation LIKE ? ESCAPE '\\' OR recommended_platform LIKE ? ESCAPE '\\' OR seo_opportunity LIKE ? ESCAPE '\\')
          ORDER BY id DESC
          LIMIT 6
        `).all(userId, like, like, like, like)
      : db.prepare(`
          SELECT id, topic_title AS title, recommended_platform AS platform, priority, status, language, explanation AS summary, created_at
          FROM topic_recommendations
          WHERE user_id = ?
          ORDER BY id DESC
          LIMIT 4
        `).all(userId);

    const deepJobs = hasQuery
      ? db.prepare(`
          SELECT id, query AS title, status, created_at
          FROM deep_research_jobs
          WHERE user_id = ? AND query LIKE ? ESCAPE '\\'
          ORDER BY id DESC
          LIMIT 3
        `).all(userId, like)
      : [];

    const topics = [
      ...(recTopics as any[]).map((t) => ({ ...t, topicKind: 'recommendation' })),
      ...(deepJobs as any[]).map((d) => ({
        id: d.id,
        title: d.title,
        platform: 'Deep Research',
        priority: 'high',
        status: d.status,
        language: 'Research',
        summary: 'Autonomous research briefing',
        created_at: d.created_at,
        topicKind: 'deep_research',
      })),
    ];

    const publishJobs = hasQuery
      ? db.prepare(`
          SELECT j.id, j.project_id, COALESCE(NULLIF(j.approved_title, ''), p.title) AS title,
                 j.platform, j.status, j.scheduled_for_iso AS scheduled_at
          FROM publishing_jobs j
          JOIN content_projects p ON p.id = j.project_id
          WHERE j.user_id = ?
            AND (COALESCE(j.approved_title, '') LIKE ? ESCAPE '\\' OR p.title LIKE ? ESCAPE '\\' OR j.platform LIKE ? ESCAPE '\\' OR j.status LIKE ? ESCAPE '\\')
          ORDER BY j.id DESC
          LIMIT 6
        `).all(userId, like, like, like, like)
      : db.prepare(`
          SELECT j.id, j.project_id, COALESCE(NULLIF(j.approved_title, ''), p.title) AS title,
                 j.platform, j.status, j.scheduled_for_iso AS scheduled_at
          FROM publishing_jobs j
          JOIN content_projects p ON p.id = j.project_id
          WHERE j.user_id = ?
          ORDER BY j.id DESC
          LIMIT 4
        `).all(userId);

    const calendarSlots = hasQuery
      ? db.prepare(`
          SELECT c.id, c.project_id, p.title, c.platform, c.scheduled_date, c.scheduled_time, c.approved_by_owner
          FROM content_calendar c
          JOIN content_projects p ON p.id = c.project_id
          WHERE c.user_id = ?
            AND (p.title LIKE ? ESCAPE '\\' OR c.platform LIKE ? ESCAPE '\\' OR c.scheduled_date LIKE ? ESCAPE '\\')
          ORDER BY c.scheduled_date DESC, c.id DESC
          LIMIT 5
        `).all(userId, like, like, like)
      : db.prepare(`
          SELECT c.id, c.project_id, p.title, c.platform, c.scheduled_date, c.scheduled_time, c.approved_by_owner
          FROM content_calendar c
          JOIN content_projects p ON p.id = c.project_id
          WHERE c.user_id = ?
          ORDER BY c.scheduled_date DESC, c.id DESC
          LIMIT 3
        `).all(userId);

    const problems = hasQuery
      ? db.prepare(`
          SELECT id, problem_name AS title, platform, severity, status, created_at
          FROM detected_problems
          WHERE user_id = ?
            AND (problem_name LIKE ? ESCAPE '\\' OR platform LIKE ? ESCAPE '\\' OR recommended_solution LIKE ? ESCAPE '\\')
          ORDER BY id DESC
          LIMIT 5
        `).all(userId, like, like, like)
      : db.prepare(`
          SELECT id, problem_name AS title, platform, severity, status, created_at
          FROM detected_problems
          WHERE user_id = ? AND status = 'open'
          ORDER BY id DESC
          LIMIT 3
        `).all(userId);

    const tasks = [
      ...(publishJobs as any[]).map((j) => ({
        id: `pub-${j.id}`,
        taskKind: 'publish_job',
        targetSection: 'publishing',
        projectId: j.project_id,
        title: j.title,
        subtitle: `${j.platform} · ${j.scheduled_at || 'Manual trigger'}`,
        status: j.status,
      })),
      ...(calendarSlots as any[]).map((c) => ({
        id: `cal-${c.id}`,
        taskKind: 'calendar_slot',
        targetSection: 'calendar',
        projectId: c.project_id,
        title: c.title,
        subtitle: `${c.platform} · ${c.scheduled_date} ${c.scheduled_time} IST`,
        status: c.approved_by_owner ? 'approved' : 'pending_approval',
      })),
      ...(problems as any[]).map((pr) => ({
        id: `prob-${pr.id}`,
        taskKind: 'problem',
        targetSection: 'problems',
        projectId: null,
        title: pr.title,
        subtitle: `${pr.platform} · ${pr.severity} severity`,
        status: pr.status,
      })),
    ];

    const competitors = hasQuery
      ? db.prepare(`
          SELECT id, channel_name, platform, profile_url
          FROM competitor_profiles
          WHERE user_id = ? AND (channel_name LIKE ? ESCAPE '\\' OR platform LIKE ? ESCAPE '\\' OR COALESCE(observed_summary, '') LIKE ? ESCAPE '\\')
          ORDER BY id DESC
          LIMIT 4
        `).all(userId, like, like, like)
      : [];

    res.json({
      query: rawQ,
      projects,
      topics,
      tasks,
      competitors,
    });
  });

  return router;
}
