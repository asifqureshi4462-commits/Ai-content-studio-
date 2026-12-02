import type { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { decryptSecret, encryptSecret, formatIstDateTime, safeResolveWithin, STORAGE_DIRS } from '../config.ts';

export type SocialPlatform = 'youtube' | 'instagram' | 'facebook';

export interface PlatformCredentialsStatus {
  platform: SocialPlatform;
  configured: boolean;
  missingEnvVars: string[];
  redirectUri: string;
}

export function getPlatformRedirectUri(platform: SocialPlatform, baseUrl: string): string {
  const cleanBase = baseUrl.replace(/\/$/, '');
  return `${cleanBase}/api/v1/social-accounts/${platform}/callback`;
}

export function getPlatformCredentialsStatus(platform: SocialPlatform, baseUrl: string): PlatformCredentialsStatus {
  const redirectUri = getPlatformRedirectUri(platform, baseUrl);
  if (platform === 'youtube') {
    const missing: string[] = [];
    if (!process.env.GOOGLE_CLIENT_ID) missing.push('GOOGLE_CLIENT_ID');
    if (!process.env.GOOGLE_CLIENT_SECRET) missing.push('GOOGLE_CLIENT_SECRET');
    return { platform, configured: missing.length === 0, missingEnvVars: missing, redirectUri };
  }
  const missing: string[] = [];
  if (!process.env.META_APP_ID) missing.push('META_APP_ID');
  if (!process.env.META_APP_SECRET) missing.push('META_APP_SECRET');
  return { platform, configured: missing.length === 0, missingEnvVars: missing, redirectUri };
}

export function buildOAuthAuthorizeUrl(platform: SocialPlatform, state: string, baseUrl: string): string {
  const status = getPlatformCredentialsStatus(platform, baseUrl);
  if (!status.configured) {
    throw new Error(`Missing required environment credentials: ${status.missingEnvVars.join(', ')}`);
  }

  if (platform === 'youtube') {
    const params = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID!,
      redirect_uri: status.redirectUri,
      response_type: 'code',
      access_type: 'offline',
      prompt: 'consent',
      state,
      scope: [
        'https://www.googleapis.com/auth/youtube.readonly',
        'https://www.googleapis.com/auth/youtube.upload',
        'https://www.googleapis.com/auth/yt-analytics.readonly',
      ].join(' '),
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  const scopes =
    platform === 'instagram'
      ? 'instagram_basic,instagram_content_publish,instagram_manage_insights,pages_show_list'
      : 'pages_show_list,pages_read_engagement,pages_manage_posts,read_insights';

  const params = new URLSearchParams({
    client_id: process.env.META_APP_ID!,
    redirect_uri: status.redirectUri,
    state,
    scope: scopes,
    response_type: 'code',
  });
  return `https://www.facebook.com/v20.0/dialog/oauth?${params.toString()}`;
}

export interface ExchangeResult {
  accessToken: string;
  refreshToken?: string;
  expiresInSec?: number;
  scopes?: string;
  accountExternalId: string;
  accountName: string;
  handle?: string;
  followerCount?: number;
}

export async function exchangeOAuthCode(
  platform: SocialPlatform,
  code: string,
  baseUrl: string
): Promise<ExchangeResult> {
  const redirectUri = getPlatformRedirectUri(platform, baseUrl);

  if (platform === 'youtube') {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID!,
        client_secret: process.env.GOOGLE_CLIENT_SECRET!,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    const tokenJson = (await tokenRes.json()) as any;
    if (!tokenRes.ok || !tokenJson.access_token) {
      throw new Error(tokenJson.error_description || tokenJson.error || 'Google OAuth token exchange failed');
    }

    const chRes = await fetch(
      'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true',
      { headers: { Authorization: `Bearer ${tokenJson.access_token}` } }
    );
    const chJson = (await chRes.json()) as any;
    const ch = chJson?.items?.[0];
    if (!ch) throw new Error('No YouTube channel found on authorized Google account');

    return {
      accessToken: tokenJson.access_token,
      refreshToken: tokenJson.refresh_token,
      expiresInSec: Number(tokenJson.expires_in || 3600),
      scopes: tokenJson.scope,
      accountExternalId: ch.id,
      accountName: ch.snippet?.title || 'YouTube Channel',
      handle: ch.snippet?.customUrl || undefined,
      followerCount: Number(ch.statistics?.subscriberCount || 0),
    };
  }

  // Meta (Instagram & Facebook)
  const tokenParams = new URLSearchParams({
    client_id: process.env.META_APP_ID!,
    client_secret: process.env.META_APP_SECRET!,
    redirect_uri: redirectUri,
    code,
  });
  const tokenRes = await fetch(`https://graph.facebook.com/v20.0/oauth/access_token?${tokenParams.toString()}`);
  const tokenJson = (await tokenRes.json()) as any;
  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new Error(tokenJson?.error?.message || 'Meta OAuth token exchange failed');
  }

  const pagesRes = await fetch(
    `https://graph.facebook.com/v20.0/me/accounts?fields=id,name,fan_count,instagram_business_account{id,username,followers_count}&access_token=${encodeURIComponent(tokenJson.access_token)}`
  );
  const pagesJson = (await pagesRes.json()) as any;
  const firstPage = pagesJson?.data?.[0];
  if (!firstPage) {
    throw new Error('No connected Facebook Page found for this Meta account.');
  }

  if (platform === 'instagram') {
    const ig = firstPage.instagram_business_account;
    if (!ig?.id) {
      throw new Error('Selected Facebook Page has no linked Instagram Business/Creator account.');
    }
    return {
      accessToken: tokenJson.access_token,
      expiresInSec: Number(tokenJson.expires_in || 5184000),
      accountExternalId: ig.id,
      accountName: ig.username || firstPage.name,
      handle: ig.username ? `@${ig.username}` : undefined,
      followerCount: Number(ig.followers_count || 0),
    };
  }

  return {
    accessToken: tokenJson.access_token,
    expiresInSec: Number(tokenJson.expires_in || 5184000),
    accountExternalId: firstPage.id,
    accountName: firstPage.name,
    followerCount: Number(firstPage.fan_count || 0),
  };
}

export async function refreshPlatformToken(
  db: DatabaseSync,
  socialAccountId: number,
  customFetcher?: typeof fetch
): Promise<string> {
  const fetcher = customFetcher || fetch;
  const account = db.prepare(`SELECT * FROM social_accounts WHERE id = ?`).get(socialAccountId) as any;
  const tokenRow = db.prepare(`SELECT * FROM oauth_tokens WHERE social_account_id = ?`).get(socialAccountId) as any;
  if (!account || !tokenRow) {
    throw new Error('Social account or token record not found');
  }

  const currentAccess = decryptSecret(tokenRow.access_token_enc);
  if (account.platform === 'youtube') {
    if (!tokenRow.refresh_token_enc) {
      throw new Error('No refresh token stored; reconnect YouTube account.');
    }
    const refreshToken = decryptSecret(tokenRow.refresh_token_enc);
    const res = await fetcher('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID || '',
        client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }),
    });
    const data = (await res.json()) as any;
    if (!res.ok || !data.access_token) {
      db.prepare(`UPDATE social_accounts SET status = 'expired', health_message = ? WHERE id = ?`).run(
        data.error_description || 'Token refresh failed; reconnect required',
        socialAccountId
      );
      throw new Error(data.error_description || 'YouTube token refresh failed');
    }
    const expiresAt = new Date(Date.now() + Number(data.expires_in || 3600) * 1000).toISOString();
    db.prepare(`
      UPDATE oauth_tokens SET access_token_enc = ?, expires_at = ?, updated_at = datetime('now') WHERE social_account_id = ?
    `).run(encryptSecret(data.access_token), expiresAt, socialAccountId);
    db.prepare(`UPDATE social_accounts SET status = 'connected', health_message = 'Token refreshed', updated_at = datetime('now') WHERE id = ?`).run(socialAccountId);
    return data.access_token;
  }

  // Meta long-lived token exchange
  if (process.env.META_APP_ID && process.env.META_APP_SECRET) {
    const params = new URLSearchParams({
      grant_type: 'fb_exchange_token',
      client_id: process.env.META_APP_ID,
      client_secret: process.env.META_APP_SECRET,
      fb_exchange_token: currentAccess,
    });
    const res = await fetcher(`https://graph.facebook.com/v20.0/oauth/access_token?${params.toString()}`);
    const data = (await res.json()) as any;
    if (!res.ok || !data.access_token) {
      db.prepare(`UPDATE social_accounts SET status = 'expired', health_message = ? WHERE id = ?`).run(
        data?.error?.message || 'Meta token refresh failed',
        socialAccountId
      );
      throw new Error(data?.error?.message || 'Meta token refresh failed');
    }
    const expiresAt = new Date(Date.now() + Number(data.expires_in || 5184000) * 1000).toISOString();
    db.prepare(`UPDATE oauth_tokens SET access_token_enc = ?, expires_at = ?, updated_at = datetime('now') WHERE social_account_id = ?`).run(
      encryptSecret(data.access_token),
      expiresAt,
      socialAccountId
    );
    return data.access_token;
  }

  return currentAccess;
}

export async function checkAccountHealth(
  db: DatabaseSync,
  socialAccountId: number,
  customFetcher?: typeof fetch
): Promise<{ healthy: boolean; status: string; message: string }> {
  const fetcher = customFetcher || fetch;
  const account = db.prepare(`SELECT * FROM social_accounts WHERE id = ?`).get(socialAccountId) as any;
  const tokenRow = db.prepare(`SELECT * FROM oauth_tokens WHERE social_account_id = ?`).get(socialAccountId) as any;
  if (!account || !tokenRow) return { healthy: false, status: 'disconnected', message: 'Not connected' };

  const accessToken = decryptSecret(tokenRow.access_token_enc);
  if (tokenRow.expires_at && new Date(tokenRow.expires_at).getTime() < Date.now()) {
    try {
      await refreshPlatformToken(db, socialAccountId, fetcher);
    } catch (err) {
      return {
        healthy: false,
        status: 'expired',
        message: err instanceof Error ? err.message : 'Token expired',
      };
    }
  }

  try {
    const endpoint =
      account.platform === 'youtube'
        ? 'https://www.googleapis.com/youtube/v3/channels?part=id&mine=true'
        : `https://graph.facebook.com/v20.0/${encodeURIComponent(account.account_external_id)}?fields=id&access_token=${encodeURIComponent(accessToken)}`;

    const res = await fetcher(endpoint, {
      headers: account.platform === 'youtube' ? { Authorization: `Bearer ${accessToken}` } : undefined,
    });

    if (res.status === 401 || res.status === 403) {
      db.prepare(`UPDATE social_accounts SET status = 'expired', health_message = 'Permissions expired or revoked' WHERE id = ?`).run(socialAccountId);
      return { healthy: false, status: 'expired', message: 'Permissions expired or revoked (HTTP ' + res.status + ')' };
    }
    if (!res.ok) {
      db.prepare(`UPDATE social_accounts SET status = 'error', health_message = ? WHERE id = ?`).run(`HTTP ${res.status}`, socialAccountId);
      return { healthy: false, status: 'error', message: `Platform API returned HTTP ${res.status}` };
    }

    db.prepare(`UPDATE social_accounts SET status = 'connected', health_message = 'Healthy', last_synced_at = datetime('now') WHERE id = ?`).run(socialAccountId);
    return { healthy: true, status: 'connected', message: 'Healthy' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    db.prepare(`UPDATE social_accounts SET status = 'error', health_message = ? WHERE id = ?`).run(msg, socialAccountId);
    return { healthy: false, status: 'error', message: msg };
  }
}

export async function syncConnectedAccountAnalytics(
  db: DatabaseSync,
  userId: number,
  account: any,
  customFetcher?: typeof fetch
): Promise<{ synced: boolean; message: string }> {
  const fetcher = customFetcher || fetch;
  const tokenRow = db.prepare(`SELECT * FROM oauth_tokens WHERE social_account_id = ?`).get(account.id) as any;
  if (!tokenRow) return { synced: false, message: 'No OAuth token available' };

  const accessToken = decryptSecret(tokenRow.access_token_enc);
  const { date } = formatIstDateTime();

  if (account.platform === 'youtube') {
    const res = await fetcher(
      'https://www.googleapis.com/youtube/v3/channels?part=statistics&mine=true',
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const data = (await res.json()) as any;
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        db.prepare(`UPDATE social_accounts SET status = 'expired', health_message = 'Permission expired' WHERE id = ?`).run(account.id);
      }
      return { synced: false, message: data?.error?.message || `YouTube API HTTP ${res.status}` };
    }
    const stats = data?.items?.[0]?.statistics ?? {};
    const views = Number(stats.viewCount || 0);
    const subs = Number(stats.subscriberCount || 0);
    db.prepare(`
      INSERT INTO channel_analytics (user_id, platform, metric_date, views, reach, followers_total, source)
      VALUES (?, 'youtube', ?, ?, 0, ?, 'youtube_api')
      ON CONFLICT(user_id, platform, metric_date) DO UPDATE SET
        views = excluded.views, followers_total = excluded.followers_total
    `).run(userId, date, views, subs);
    db.prepare(`UPDATE social_accounts SET follower_count = ?, last_synced_at = datetime('now'), status = 'connected' WHERE id = ?`).run(subs, account.id);
    return { synced: true, message: 'Synced YouTube channel statistics' };
  }

  if (account.platform === 'instagram') {
    const res = await fetcher(
      `https://graph.facebook.com/v20.0/${encodeURIComponent(account.account_external_id)}?fields=followers_count,media_count&access_token=${encodeURIComponent(accessToken)}`
    );
    const data = (await res.json()) as any;
    if (!res.ok) return { synced: false, message: data?.error?.message || `Instagram API HTTP ${res.status}` };
    const followers = Number(data.followers_count || 0);
    db.prepare(`
      INSERT INTO channel_analytics (user_id, platform, metric_date, views, reach, followers_total, source)
      VALUES (?, 'instagram', ?, 0, 0, ?, 'instagram_graph')
      ON CONFLICT(user_id, platform, metric_date) DO UPDATE SET followers_total = excluded.followers_total
    `).run(userId, date, followers);
    db.prepare(`UPDATE social_accounts SET follower_count = ?, last_synced_at = datetime('now'), status = 'connected' WHERE id = ?`).run(followers, account.id);
    return { synced: true, message: 'Synced Instagram profile statistics' };
  }

  const res = await fetcher(
    `https://graph.facebook.com/v20.0/${encodeURIComponent(account.account_external_id)}?fields=fan_count&access_token=${encodeURIComponent(accessToken)}`
  );
  const data = (await res.json()) as any;
  if (!res.ok) return { synced: false, message: data?.error?.message || `Facebook API HTTP ${res.status}` };
  const fans = Number(data.fan_count || 0);
  db.prepare(`
    INSERT INTO channel_analytics (user_id, platform, metric_date, views, reach, followers_total, source)
    VALUES (?, 'facebook', ?, 0, 0, ?, 'facebook_graph')
    ON CONFLICT(user_id, platform, metric_date) DO UPDATE SET followers_total = excluded.followers_total
  `).run(userId, date, fans);
  db.prepare(`UPDATE social_accounts SET follower_count = ?, last_synced_at = datetime('now'), status = 'connected' WHERE id = ?`).run(fans, account.id);
  return { synced: true, message: 'Synced Facebook Page statistics' };
}

export interface PublishAdapterResult {
  remotePostId: string;
  remotePostUrl: string;
}

export async function executePlatformPublish(
  db: DatabaseSync,
  job: any,
  videoAsset: any,
  customFetcher?: typeof fetch
): Promise<PublishAdapterResult> {
  const fetcher = customFetcher || fetch;

  // Enforce human approval gate strictly before publishing
  if (!['approved', 'scheduled', 'uploading', 'publishing'].includes(job.status)) {
    throw new Error(`Publishing blocked: job status is "${job.status}", explicit owner approval is required.`);
  }

  const account = db.prepare(`SELECT * FROM social_accounts WHERE user_id = ? AND platform = ?`).get(job.user_id, job.platform) as any;
  if (!account || account.status !== 'connected') {
    db.prepare(`UPDATE publishing_jobs SET status = 'needs_reconnection', error_message = ? WHERE id = ?`).run(
      `Account for ${job.platform} is not connected or needs reconnection.`,
      job.id
    );
    throw new Error(`Account for ${job.platform} is not connected (${account?.status || 'missing'}).`);
  }

  const tokenRow = db.prepare(`SELECT * FROM oauth_tokens WHERE social_account_id = ?`).get(account.id) as any;
  if (!tokenRow) {
    throw new Error(`Missing OAuth token for ${job.platform}`);
  }
  const accessToken = decryptSecret(tokenRow.access_token_enc);

  if (!videoAsset?.stored_filename) {
    throw new Error('No video file attached to this publishing job.');
  }
  const videoPath = safeResolveWithin(STORAGE_DIRS.videos, videoAsset.stored_filename);
  if (!fs.existsSync(videoPath)) {
    throw new Error('Stored video file missing from private storage.');
  }

  if (job.platform === 'youtube') {
    const metadata = {
      snippet: {
        title: job.approved_title || 'Untitled Video',
        description: job.approved_description || '',
        tags: job.approved_tags_json ? JSON.parse(job.approved_tags_json) : [],
      },
      status: {
        privacyStatus: 'private', // Safe default unless explicitly changed on YouTube
        publishAt: job.scheduled_for_iso || undefined,
      },
    };
    const initRes = await fetcher(
      'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          'X-Upload-Content-Type': videoAsset.mime_type || 'video/mp4',
          'X-Upload-Content-Length': String(videoAsset.file_size_bytes),
        },
        body: JSON.stringify(metadata),
      }
    );
    if (!initRes.ok) {
      const errText = await initRes.text();
      if (initRes.status === 401 || initRes.status === 403) {
        db.prepare(`UPDATE social_accounts SET status = 'expired' WHERE id = ?`).run(account.id);
      }
      throw new Error(`YouTube upload init failed (${initRes.status}): ${errText.slice(0, 200)}`);
    }
    const uploadUrl = initRes.headers.get('location');
    if (!uploadUrl) throw new Error('YouTube did not return a resumable upload location.');
    const videoBytes = fs.readFileSync(videoPath);
    const upRes = await fetcher(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': videoAsset.mime_type || 'video/mp4',
      },
      body: videoBytes,
    });
    const upJson = (await upRes.json()) as any;
    if (!upRes.ok || !upJson.id) {
      throw new Error(`YouTube video upload failed (${upRes.status}): ${JSON.stringify(upJson).slice(0, 200)}`);
    }
    return {
      remotePostId: upJson.id,
      remotePostUrl: `https://studio.youtube.com/video/${upJson.id}/edit`,
    };
  }

  // Instagram / Facebook Graph API publishing requires publicly reachable signed media URL or chunked upload
  if (job.platform === 'facebook') {
    const form = new FormData();
    form.append('title', job.approved_title || '');
    form.append('description', job.approved_description || '');
    form.append('access_token', accessToken);
    form.append('source', new Blob([fs.readFileSync(videoPath)]), videoAsset.original_filename);
    const res = await fetcher(`https://graph-video.facebook.com/v20.0/${encodeURIComponent(account.account_external_id)}/videos`, {
      method: 'POST',
      body: form,
    });
    const data = (await res.json()) as any;
    if (!res.ok || !data.id) {
      throw new Error(data?.error?.message || `Facebook publish failed (${res.status})`);
    }
    return {
      remotePostId: data.id,
      remotePostUrl: `https://www.facebook.com/${account.account_external_id}/videos/${data.id}`,
    };
  }

  // Instagram Reels container publish
  const publicBase = process.env.PUBLIC_BASE_URL || process.env.APP_URL;
  if (!publicBase) {
    throw new Error('Instagram Graph API Reels publishing requires PUBLIC_BASE_URL configured for signed container ingestion.');
  }
  const createRes = await fetcher(
    `https://graph.facebook.com/v20.0/${encodeURIComponent(account.account_external_id)}/media`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        media_type: 'REELS',
        caption: job.approved_description || '',
        video_url: `${publicBase.replace(/\/$/, '')}/api/v1/publishing/media-handoff/${job.idempotency_key}`,
        access_token: accessToken,
      }),
    }
  );
  const createData = (await createRes.json()) as any;
  if (!createRes.ok || !createData.id) {
    throw new Error(createData?.error?.message || 'Instagram media container creation failed');
  }

  const pubRes = await fetcher(
    `https://graph.facebook.com/v20.0/${encodeURIComponent(account.account_external_id)}/media_publish`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        creation_id: createData.id,
        access_token: accessToken,
      }),
    }
  );
  const pubData = (await pubRes.json()) as any;
  if (!pubRes.ok || !pubData.id) {
    throw new Error(pubData?.error?.message || 'Instagram media publish failed');
  }
  return {
    remotePostId: pubData.id,
    remotePostUrl: `https://www.instagram.com/reel/${pubData.id}/`,
  };
}
