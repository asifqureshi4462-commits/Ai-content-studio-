import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

import {
  computeTotpCode,
  decryptSecret,
  encryptSecret,
  formatIstDateTime,
  generateTotpSecret,
  maskSecret,
  safeResolveWithin,
  STORAGE_DIRS,
  validatePublicUrl,
  verifyTotpCode,
} from '../server/config.ts';
import { getDb } from '../server/db.ts';
import { evaluateSeoQuality } from '../server/routes/studioAndPublishing.ts';
import { classifyProviderError, runWithAiFailover } from '../server/services/aiRouter.ts';
import { probeVideo, validateThumbnailImage } from '../server/services/ffmpeg.ts';
import { dispatchNotification } from '../server/services/notifications.ts';
import { processApprovedPublishingQueue, runWithJobLock } from '../server/services/scheduler.ts';
import { checkAccountHealth, executePlatformPublish, refreshPlatformToken } from '../server/services/socialPlatforms.ts';
import { createApp } from '../server.ts';

let tempDir = '';
let db: DatabaseSync;
let server: http.Server;
let baseUrl = '';
let ownerToken = '';
let recoveryCode = '';
let uploadedProjectId = 0;

before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-studio-test-'));
  const testDbPath = path.join(tempDir, 'test-studio.db');
  db = getDb(testDbPath);
  const { app } = createApp(db);

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  if (uploadedProjectId && ownerToken) {
    await api(`/videos/${uploadedProjectId}`, { method: 'DELETE', token: ownerToken }).catch(() => {});
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

async function api(
  urlPath: string,
  opts: RequestInit & { token?: string; cookie?: string } = {}
): Promise<{ status: number; headers: Headers; json: any }> {
  const headers = new Headers(opts.headers || {});
  if (opts.token) headers.set('Authorization', `Bearer ${opts.token}`);
  if (opts.cookie) headers.set('Cookie', opts.cookie);
  if (opts.body && !(opts.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(`${baseUrl}/api/v1${urlPath}`, { ...opts, headers });
  const text = await res.text();
  let json: any = text;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, headers: res.headers, json };
}

describe('1. Authentication, Registration Lock & TOTP 2FA', () => {
  it('claims owner once and permanently blocks second public registration', async () => {
    const statusBefore = await api('/auth/status');
    assert.equal(statusBefore.status, 200);
    assert.equal(statusBefore.json.ownerClaimed, false);

    const setup = await api('/auth/setup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'owner@nexora.test',
        name: 'Studio Owner',
        password: 'StrongPassword123!',
      }),
    });
    assert.equal(setup.status, 201);
    assert.ok(setup.json.token);
    assert.ok(setup.json.recoveryCode);
    ownerToken = setup.json.token;
    recoveryCode = setup.json.recoveryCode;

    const secondAttempt = await api('/auth/setup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'attacker@nexora.test',
        password: 'AnotherPassword123!',
      }),
    });
    assert.equal(secondAttempt.status, 403);
  });

  it('supports TOTP 2FA setup, verification, and password reset via recovery code', async () => {
    const setup2fa = await api('/auth/2fa/setup', { method: 'POST', token: ownerToken });
    assert.equal(setup2fa.status, 200);
    const code = computeTotpCode(setup2fa.json.secret);
    assert.equal(verifyTotpCode(setup2fa.json.secret, code), true);

    const enable = await api('/auth/2fa/enable', {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({ code }),
    });
    assert.equal(enable.status, 200);

    // Login without TOTP asks for 2FA
    const step1 = await api('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'owner@nexora.test', password: 'StrongPassword123!' }),
    });
    assert.equal(step1.json.requiresTwoFactor, true);

    // Login with TOTP succeeds
    const step2 = await api('/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'owner@nexora.test',
        password: 'StrongPassword123!',
        totpCode: computeTotpCode(setup2fa.json.secret),
      }),
    });
    assert.equal(step2.status, 200);
    assert.ok(step2.json.token);
    ownerToken = step2.json.token;

    // Disable 2FA cleanly
    const disable = await api('/auth/2fa/disable', { method: 'POST', token: ownerToken });
    assert.equal(disable.status, 200);

    // Reset password using recovery code
    const reset = await api('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({
        email: 'owner@nexora.test',
        recoveryCode,
        newPassword: 'UpdatedPassword999!',
      }),
    });
    assert.equal(reset.status, 200);
    assert.ok(reset.json.newRecoveryCode);

    const relogin = await api('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'owner@nexora.test', password: 'UpdatedPassword999!' }),
    });
    assert.equal(relogin.status, 200);
    ownerToken = relogin.json.token;
  });
});

describe('2. Encryption Vault, SSRF, Path Traversal & CSRF Guards', () => {
  it('encrypts & decrypts API secrets via AES-256-GCM and never returns raw keys over API', async () => {
    const raw = 'sk-test-secret-value-987654321';
    const encrypted = encryptSecret(raw);
    assert.notEqual(encrypted, raw);
    assert.equal(decryptSecret(encrypted), raw);

    const add = await api('/ai-providers/openai/keys', {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({ label: 'Unit Key', apiKey: raw }),
    });
    assert.equal(add.status, 201);
    assert.equal(add.json.key_masked, maskSecret(raw));

    const list = await api('/ai-providers', { token: ownerToken });
    assert.equal(JSON.stringify(list.json).includes(raw), false);
  });

  it('blocks private/loopback SSRF URLs and directory traversal filenames', () => {
    assert.throws(() => validatePublicUrl('http://127.0.0.1:8080/admin'));
    assert.throws(() => validatePublicUrl('http://169.254.169.254/latest/meta-data/'));
    assert.throws(() => validatePublicUrl('http://localhost:3000'));
    assert.throws(() => validatePublicUrl('file:///etc/passwd'));
    assert.equal(validatePublicUrl('https://www.youtube.com/@creator').hostname, 'www.youtube.com');

    const resolved = safeResolveWithin(STORAGE_DIRS.videos, '../../etc/passwd');
    assert.ok(resolved.startsWith(STORAGE_DIRS.videos + path.sep));
    assert.equal(path.basename(resolved), 'passwd');
  });

  it('rejects unauthenticated requests and CSRF-missing cookie mutations', async () => {
    const unauth = await api('/dashboard');
    assert.equal(unauth.status, 401);

    // Cookie-authenticated POST without X-Requested-With / matching Origin must fail CSRF guard
    const csrfFail = await api('/settings', {
      method: 'PUT',
      cookie: `studio_session=${ownerToken}`,
      body: JSON.stringify({ preferredLanguage: 'Hindi' }),
    });
    assert.equal(csrfFail.status, 403);
  });
});

describe('3. OAuth Token Refresh & Permission Expiry Handling', () => {
  it('refreshes YouTube OAuth tokens and marks expired accounts on 401/403', async () => {
    const owner = db.prepare(`SELECT id FROM users LIMIT 1`).get() as { id: number };
    const insAcc = db.prepare(`
      INSERT INTO social_accounts (user_id, platform, account_external_id, account_name, status)
      VALUES (?, 'youtube', 'UC_TEST_123', 'Creator Channel', 'connected')
    `).run(owner.id);
    const accId = Number(insAcc.lastInsertRowid);

    db.prepare(`
      INSERT INTO oauth_tokens (social_account_id, access_token_enc, refresh_token_enc, expires_at)
      VALUES (?, ?, ?, ?)
    `).run(
      accId,
      encryptSecret('old-access-token'),
      encryptSecret('valid-refresh-token'),
      new Date(Date.now() - 60000).toISOString()
    );

    const newAccess = await refreshPlatformToken(db, accId, (async () =>
      new Response(JSON.stringify({ access_token: 'fresh-access-token', expires_in: 3600 }), {
        status: 200,
      })) as typeof fetch);
    assert.equal(newAccess, 'fresh-access-token');

    const healthRevoked = await checkAccountHealth(db, accId, (async () =>
      new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 })) as typeof fetch);
    assert.equal(healthRevoked.healthy, false);
    assert.equal(healthRevoked.status, 'expired');
  });
});

describe('4. Analytics Normalization, Video Upload, FFmpeg & Thumbnail Validation', () => {
  it('stores platform-isolated snapshots and enforces date-range queries', async () => {
    const snap = await api('/analytics/snapshot', {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        platform: 'youtube',
        metricDate: formatIstDateTime().date,
        views: 14200,
        impressions: 95000,
        ctr: 6.4,
        followersTotal: 5400,
      }),
    });
    assert.equal(snap.status, 201);

    const yt = await api('/analytics?platform=youtube&range=30d', { token: ownerToken });
    const ig = await api('/analytics?platform=instagram&range=30d', { token: ownerToken });
    assert.equal(yt.json.snapshots.length, 1);
    assert.equal(yt.json.snapshots[0].views, 14200);
    assert.equal(ig.json.snapshots.length, 0);
  });

  it('uploads real generated MP4 & PNG thumbnail, runs FFprobe, and protects private video stream', async () => {
    const sampleMp4 = path.join(tempDir, 'sample.mp4');
    const samplePng = path.join(tempDir, 'thumb.png');

    execFileSync('ffmpeg', [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=blue:s=640x360:d=1.2',
      '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono',
      '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
      sampleMp4,
    ], { stdio: 'ignore' });

    execFileSync('ffmpeg', [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=cyan:s=1280x720',
      '-frames:v', '1',
      samplePng,
    ], { stdio: 'ignore' });

    const probe = await probeVideo(sampleMp4);
    assert.equal(probe.width, 640);
    assert.equal(probe.height, 360);
    assert.equal(probe.hasAudio, true);

    const thumbCheck = await validateThumbnailImage(samplePng);
    assert.equal(thumbCheck.width, 1280);
    assert.equal(thumbCheck.height, 720);
    assert.equal(thumbCheck.youtubeCompliant, true);

    const form = new FormData();
    form.append('title', 'Hinglish AI Workflow Test');
    form.append('language', 'Hinglish');
    form.append('video', new Blob([fs.readFileSync(sampleMp4)], { type: 'video/mp4' }), 'sample.mp4');

    const up = await api('/videos/upload', { method: 'POST', token: ownerToken, body: form });
    assert.equal(up.status, 201);
    uploadedProjectId = up.json.projectId;

    // Unauthenticated stream access blocked
    const unauthStream = await api(`/videos/${uploadedProjectId}/stream`);
    assert.equal(unauthStream.status, 401);

    // Authenticated stream works
    const authStream = await fetch(`${baseUrl}/api/v1/videos/${uploadedProjectId}/stream`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(authStream.status, 200);
  });
});

describe('5. SEO Quality Rules, IST Scheduling, Approval Gate & Publishing Lock', () => {
  it('validates platform SEO rules and stores revision history', async () => {
    const cleanChecks = evaluateSeoQuality('youtube', {
      title: 'How We Built a Clean Creator Workflow',
      description: 'Step-by-step walkthrough of automating creator metadata and research honestly.',
      tags: ['creator workflow', 'youtube seo'],
    });
    assert.equal(cleanChecks.every((c) => c.passed), true);

    const hypeChecks = evaluateSeoQuality('youtube', {
      title: '100% Guaranteed Viral Secret',
      description: 'Instant million views',
      tags: [],
    });
    assert.equal(hypeChecks.some((c) => !c.passed), true);

    const saveSeo = await api(`/seo/${uploadedProjectId}/youtube`, {
      method: 'PUT',
      token: ownerToken,
      body: JSON.stringify({
        title: 'Clean Creator SEO Package',
        description: 'Detailed description covering creator workflow steps and analytics verification.',
        tags: ['creator', 'workflow'],
        hashtags: ['#creator'],
      }),
    });
    assert.equal(saveSeo.status, 200);
  });

  it('flags <10 snapshots as Experimental and blocks publishing without explicit owner approval & prevents duplicates', async () => {
    const rec = await api('/calendar/recommend-time?platform=youtube', { token: ownerToken });
    assert.equal(rec.status, 200);
    assert.equal(rec.json.timezone, 'Asia/Kolkata');
    assert.equal(rec.json.isExperimental, true);

    // Without ownerConfirmed = true, scheduling must fail
    const blocked = await api('/publishing/approve', {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        projectId: uploadedProjectId,
        platform: 'youtube',
        scheduledDate: '2026-12-10',
        scheduledTime: '18:30',
        approvedTitle: 'Approved Title',
        ownerConfirmed: false,
      }),
    });
    assert.equal(blocked.status, 400);

    // Approve explicitly
    const approved = await api('/publishing/approve', {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        projectId: uploadedProjectId,
        platform: 'youtube',
        scheduledDate: '2026-12-10',
        scheduledTime: '18:30',
        approvedTitle: 'Approved Title',
        ownerConfirmed: true,
      }),
    });
    assert.equal(approved.status, 201);

    // Duplicate exact slot idempotency conflict (409)
    const duplicate = await api('/publishing/approve', {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        projectId: uploadedProjectId,
        platform: 'youtube',
        scheduledDate: '2026-12-10',
        scheduledTime: '18:30',
        approvedTitle: 'Approved Title',
        ownerConfirmed: true,
      }),
    });
    assert.equal(duplicate.status, 409);

    // Unapproved draft job cannot pass executePlatformPublish
    await assert.rejects(() =>
      executePlatformPublish(db, { id: 999, user_id: 1, platform: 'youtube', status: 'awaiting_approval' }, null)
    );
  });

  it('prevents overlapping cron worker executions with job lock & runs due queue safely', async () => {
    let entered = 0;
    const [r1, r2] = await Promise.all([
      runWithJobLock('test_lock', async () => {
        entered++;
        await new Promise((r) => setTimeout(r, 40));
        return 'ok';
      }),
      runWithJobLock('test_lock', async () => {
        entered++;
        return 'should-skip';
      }),
    ]);
    assert.equal(entered, 1);
    assert.equal(r1.skipped, false);
    assert.equal(r2.skipped, true);

    const queueRes = await processApprovedPublishingQueue(db);
    assert.equal(typeof queueRes.processed, 'number');
  });
});

describe('6. AI Provider Failover, Error Classification & Notifications', () => {
  it('classifies quota exhaustion as non-retryable and fails over immediately to backup provider', async () => {
    const quota = classifyProviderError(new Error('RESOURCE_EXHAUSTED: quota exceeded'));
    assert.equal(quota.category, 'QUOTA_EXHAUSTED');
    assert.equal(quota.retryable, false);

    const rate = classifyProviderError(Object.assign(new Error('429 Too Many Requests'), { status: 429 }));
    assert.equal(rate.category, 'RATE_LIMIT');
    assert.equal(rate.retryable, true);

    const prevEnvGemini = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;

    // Seed dummy gemini key so both gemini & openai have single keys in test DB
    await api('/ai-providers/gemini/keys', {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({ label: 'Test Gemini Key', apiKey: 'AIzaTestKey123456789' }),
    });

    const calls: string[] = [];
    const result = await runWithAiFailover(db, {
      taskType: 'daily_reports',
      prompt: 'Ping',
      customInvoke: async (slug) => {
        calls.push(slug);
        if (slug === 'gemini') {
          throw new Error('RESOURCE_EXHAUSTED: monthly quota reached');
        }
        return 'Backup OpenAI succeeded';
      },
    });
    if (prevEnvGemini !== undefined) process.env.GEMINI_API_KEY = prevEnvGemini;

    // Ensure Gemini was called ONCE (no wasteful retry on quota exhaustion) and failed over to OpenAI
    assert.equal(calls.filter((c) => c === 'gemini').length, 1);
    assert.equal(result.providerUsed, 'openai');
    assert.equal(result.text, 'Backup OpenAI succeeded');
    assert.ok(result.failovers[0].startsWith('gemini:QUOTA_EXHAUSTED'));
  });

  it('dispatches in-app notifications and marks read', async () => {
    const owner = db.prepare(`SELECT id FROM users LIMIT 1`).get() as { id: number };
    const dispatch = await dispatchNotification(db, owner.id, {
      category: 'system',
      title: 'Test Verification Alert',
      body: 'Automated test alert verified.',
      severity: 'info',
    });
    assert.equal(dispatch.notificationId > 0, true);

    const list = await api('/notifications', { token: ownerToken });
    assert.ok(list.json.notifications.some((n: any) => n.id === dispatch.notificationId));
  });
});

describe('7. Global Studio Search', () => {
  it('requires auth, finds projects/topics/tasks across the studio, and escapes SQL wildcards', async () => {
    const unauth = await api('/search?q=Hinglish');
    assert.equal(unauth.status, 401);

    const owner = db.prepare(`SELECT id FROM users LIMIT 1`).get() as { id: number };
    db.prepare(`
      INSERT INTO topic_recommendations (
        user_id, topic_title, explanation, why_relevant, supporting_evidence,
        target_audience, recommended_platform, recommended_format, suggested_hook,
        suggested_structure, suggested_duration, seo_opportunity, priority, language
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'high', 'Hinglish')
    `).run(
      owner.id,
      'Hinglish Creator Automation Breakdown',
      'Detailed Hinglish breakdown for mobile-first creators.',
      'Strong search demand across India tier-1/2 creators.',
      'Observed retention lift on workflow walkthroughs.',
      'Mobile creators',
      'youtube',
      'Long-form video',
      'Stop editing captions manually every evening.',
      'Hook -> Demo -> Metrics -> CTA',
      '8-10 min',
      'hinglish creator automation'
    );

    const res = await api('/search?q=Hinglish', { token: ownerToken });
    assert.equal(res.status, 200);
    assert.ok(res.json.projects.some((p: any) => p.title === 'Hinglish AI Workflow Test'));
    assert.ok(res.json.topics.some((t: any) => t.title === 'Hinglish Creator Automation Breakdown'));

    const ytRes = await api('/search?q=youtube', { token: ownerToken });
    assert.equal(ytRes.status, 200);
    assert.ok(ytRes.json.tasks.some((t: any) => t.taskKind === 'publish_job' || t.taskKind === 'calendar_slot'));

    // Raw SQL wildcard '%' must be escaped so it does not falsely match unrelated rows
    const wildcardRes = await api('/search?q=%25', { token: ownerToken });
    assert.equal(wildcardRes.status, 200);
    assert.equal(wildcardRes.json.projects.length, 0);
    assert.equal(wildcardRes.json.topics.length, 0);
  });
});

