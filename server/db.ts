import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { ensureStorageDirs, STORAGE_DIRS } from './config.ts';

let dbInstance: DatabaseSync | null = null;

export function getDb(customPath?: string): DatabaseSync {
  if (dbInstance && !customPath) return dbInstance;
  ensureStorageDirs();
  const dbPath = customPath || path.join(STORAGE_DIRS.data, 'studio.db');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initializeSchema(db);
  seedDefaults(db);
  if (!customPath) dbInstance = db;
  return db;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL DEFAULT 'Studio Owner',
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'owner',
      two_factor_enabled INTEGER NOT NULL DEFAULT 0,
      two_factor_secret_enc TEXT,
      recovery_code_hash TEXT,
      preferred_language TEXT NOT NULL DEFAULT 'English',
      timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL,
      user_agent TEXT,
      ip_address TEXT,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id);

    CREATE TABLE IF NOT EXISTS social_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      platform TEXT NOT NULL CHECK(platform IN ('youtube', 'instagram', 'facebook')),
      account_external_id TEXT NOT NULL,
      account_name TEXT NOT NULL,
      handle TEXT,
      avatar_url TEXT,
      follower_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'connected' CHECK(status IN ('connected', 'expired', 'disconnected', 'error')),
      health_message TEXT,
      last_synced_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, platform)
    );

    CREATE TABLE IF NOT EXISTS oauth_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      social_account_id INTEGER NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
      access_token_enc TEXT NOT NULL,
      refresh_token_enc TEXT,
      scopes TEXT,
      expires_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(social_account_id)
    );

    CREATE TABLE IF NOT EXISTS oauth_states (
      state TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_providers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE CHECK(slug IN ('gemini', 'openai', 'anthropic', 'openrouter')),
      display_name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      priority INTEGER NOT NULL DEFAULT 1,
      is_primary INTEGER NOT NULL DEFAULT 0,
      health_status TEXT NOT NULL DEFAULT 'untested',
      last_error TEXT,
      last_latency_ms INTEGER,
      last_checked_at TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_provider_keys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider_id INTEGER NOT NULL REFERENCES ai_providers(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      key_enc TEXT NOT NULL,
      key_masked TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      failure_count INTEGER NOT NULL DEFAULT 0,
      last_used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_model_configs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_type TEXT NOT NULL UNIQUE,
      provider_slug TEXT NOT NULL,
      model_id TEXT NOT NULL,
      backup_provider_slug TEXT,
      backup_model_id TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_usage_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider_slug TEXT NOT NULL,
      model_id TEXT NOT NULL,
      task_type TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('success', 'failover', 'failed')),
      latency_ms INTEGER NOT NULL DEFAULT 0,
      estimated_tokens INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      error_type TEXT,
      error_message TEXT,
      fallback_to TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON ai_usage_logs(created_at);

    CREATE TABLE IF NOT EXISTS channel_analytics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      platform TEXT NOT NULL CHECK(platform IN ('youtube', 'instagram', 'facebook')),
      metric_date TEXT NOT NULL,
      views INTEGER NOT NULL DEFAULT 0,
      reach INTEGER NOT NULL DEFAULT 0,
      impressions INTEGER,
      ctr REAL,
      watch_time_minutes REAL,
      avg_view_duration_sec REAL,
      retention_pct REAL,
      subscribers_gained INTEGER NOT NULL DEFAULT 0,
      followers_total INTEGER NOT NULL DEFAULT 0,
      likes INTEGER NOT NULL DEFAULT 0,
      comments INTEGER NOT NULL DEFAULT 0,
      shares INTEGER NOT NULL DEFAULT 0,
      saves INTEGER NOT NULL DEFAULT 0,
      engagement_rate REAL,
      extra_json TEXT,
      source TEXT NOT NULL DEFAULT 'api',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, platform, metric_date)
    );
    CREATE INDEX IF NOT EXISTS idx_channel_analytics_date ON channel_analytics(user_id, platform, metric_date);

    CREATE TABLE IF NOT EXISTS video_analytics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      external_video_id TEXT NOT NULL,
      title TEXT NOT NULL,
      published_at TEXT,
      views INTEGER NOT NULL DEFAULT 0,
      reach INTEGER NOT NULL DEFAULT 0,
      impressions INTEGER,
      ctr REAL,
      avg_view_duration_sec REAL,
      retention_pct REAL,
      likes INTEGER NOT NULL DEFAULT 0,
      comments INTEGER NOT NULL DEFAULT 0,
      shares INTEGER NOT NULL DEFAULT 0,
      saves INTEGER NOT NULL DEFAULT 0,
      traffic_sources_json TEXT,
      snapshot_date TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, platform, external_video_id, snapshot_date)
    );

    CREATE TABLE IF NOT EXISTS audience_insights (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      snapshot_date TEXT NOT NULL,
      peak_days_json TEXT,
      peak_hours_json TEXT,
      top_regions_json TEXT,
      age_gender_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, platform, snapshot_date)
    );

    CREATE TABLE IF NOT EXISTS detected_problems (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      problem_name TEXT NOT NULL,
      evidence TEXT NOT NULL,
      comparison_period TEXT NOT NULL,
      severity TEXT NOT NULL CHECK(severity IN ('low', 'medium', 'high', 'critical')),
      possible_reason TEXT NOT NULL,
      recommended_solution TEXT NOT NULL,
      confidence_level TEXT NOT NULL,
      how_to_measure TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'acknowledged', 'resolved')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS competitor_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      profile_url TEXT NOT NULL,
      channel_name TEXT NOT NULL,
      observed_summary TEXT,
      ai_interpretation TEXT,
      last_checked_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, profile_url)
    );

    CREATE TABLE IF NOT EXISTS competitor_content (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      competitor_id INTEGER NOT NULL REFERENCES competitor_profiles(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      content_url TEXT,
      published_at TEXT,
      observed_views INTEGER,
      observed_engagement TEXT,
      topic_tags TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS topic_recommendations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      topic_title TEXT NOT NULL,
      explanation TEXT NOT NULL,
      why_relevant TEXT NOT NULL,
      supporting_evidence TEXT NOT NULL,
      target_audience TEXT NOT NULL,
      recommended_platform TEXT NOT NULL,
      recommended_format TEXT NOT NULL,
      suggested_hook TEXT NOT NULL,
      suggested_structure TEXT NOT NULL,
      suggested_duration TEXT NOT NULL,
      seo_opportunity TEXT NOT NULL,
      confidence_score REAL NOT NULL DEFAULT 0.7,
      priority TEXT NOT NULL DEFAULT 'medium' CHECK(priority IN ('low', 'medium', 'high')),
      language TEXT NOT NULL DEFAULT 'English',
      status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new', 'saved', 'in_production', 'dismissed')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS topic_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      topic_id INTEGER NOT NULL REFERENCES topic_recommendations(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      url TEXT NOT NULL,
      published_date TEXT
    );

    CREATE TABLE IF NOT EXISTS deep_research_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      interaction_id TEXT NOT NULL,
      query TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'in_progress',
      steps_json TEXT,
      report_markdown TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS content_projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      topic TEXT,
      language TEXT NOT NULL DEFAULT 'English',
      target_platforms TEXT NOT NULL DEFAULT 'youtube,instagram,facebook',
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'processing', 'awaiting_approval', 'approved', 'scheduled', 'uploading', 'publishing', 'published', 'failed', 'needs_reconnection')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS video_assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES content_projects(id) ON DELETE CASCADE,
      original_filename TEXT NOT NULL,
      stored_filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_size_bytes INTEGER NOT NULL,
      duration_sec REAL,
      width INTEGER,
      height INTEGER,
      fps REAL,
      codec TEXT,
      audio_filename TEXT,
      frames_json TEXT,
      thumbnail_filename TEXT,
      thumbnail_width INTEGER,
      thumbnail_height INTEGER,
      thumbnail_alt_text TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS video_analysis (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES content_projects(id) ON DELETE CASCADE,
      video_asset_id INTEGER REFERENCES video_assets(id) ON DELETE SET NULL,
      transcript TEXT,
      actual_topic TEXT,
      spoken_summary TEXT,
      hook_quality TEXT,
      content_structure TEXT,
      main_value TEXT,
      ending_cta TEXT,
      audience_relevance TEXT,
      thumbnail_relevance TEXT,
      quick_feedback TEXT,
      model_used TEXT,
      file_hash TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS seo_metadata (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES content_projects(id) ON DELETE CASCADE,
      platform TEXT NOT NULL CHECK(platform IN ('youtube', 'instagram', 'facebook')),
      language TEXT NOT NULL DEFAULT 'English',
      title TEXT,
      description TEXT NOT NULL,
      keywords_json TEXT,
      tags_json TEXT,
      hashtags_json TEXT,
      pinned_comment TEXT,
      cta TEXT,
      thumbnail_suggestion TEXT,
      social_links TEXT,
      engagement_suggestion TEXT,
      quality_checks_json TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(project_id, platform)
    );

    CREATE TABLE IF NOT EXISTS seo_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      seo_metadata_id INTEGER NOT NULL REFERENCES seo_metadata(id) ON DELETE CASCADE,
      title TEXT,
      description TEXT NOT NULL,
      tags_json TEXT,
      hashtags_json TEXT,
      revision_note TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS content_calendar (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id INTEGER NOT NULL REFERENCES content_projects(id) ON DELETE CASCADE,
      platform TEXT NOT NULL CHECK(platform IN ('youtube', 'instagram', 'facebook')),
      scheduled_date TEXT NOT NULL,
      scheduled_time TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
      is_ai_recommended INTEGER NOT NULL DEFAULT 0,
      recommendation_basis TEXT,
      is_experimental INTEGER NOT NULL DEFAULT 1,
      approved_by_owner INTEGER NOT NULL DEFAULT 0,
      approved_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS publishing_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id INTEGER NOT NULL REFERENCES content_projects(id) ON DELETE CASCADE,
      calendar_id INTEGER REFERENCES content_calendar(id) ON DELETE SET NULL,
      platform TEXT NOT NULL CHECK(platform IN ('youtube', 'instagram', 'facebook')),
      idempotency_key TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'awaiting_approval' CHECK(status IN ('draft', 'processing', 'awaiting_approval', 'approved', 'scheduled', 'uploading', 'publishing', 'published', 'failed', 'needs_reconnection')),
      approved_title TEXT,
      approved_description TEXT,
      approved_tags_json TEXT,
      approved_thumbnail TEXT,
      scheduled_for_iso TEXT,
      locked_at TEXT,
      locked_by TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      remote_post_id TEXT,
      remote_post_url TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS publishing_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      publishing_job_id INTEGER NOT NULL REFERENCES publishing_jobs(id) ON DELETE CASCADE,
      level TEXT NOT NULL DEFAULT 'info',
      message TEXT NOT NULL,
      details_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      is_read INTEGER NOT NULL DEFAULT 0,
      metadata_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, is_read);

    CREATE TABLE IF NOT EXISTS notification_preferences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      in_app_enabled INTEGER NOT NULL DEFAULT 1,
      web_push_enabled INTEGER NOT NULL DEFAULT 0,
      telegram_enabled INTEGER NOT NULL DEFAULT 0,
      daily_report_time TEXT NOT NULL DEFAULT '08:15',
      notify_failures INTEGER NOT NULL DEFAULT 1,
      notify_approvals INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      keys_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      resource_type TEXT,
      resource_id TEXT,
      details TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS embeddings_index (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      source_type TEXT NOT NULL,
      source_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      snippet TEXT NOT NULL,
      vector_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, source_type, source_id)
    );
  `);
}

function seedDefaults(db: DatabaseSync): void {
  const providers = [
    { slug: 'gemini', display_name: 'Google Gemini', enabled: 1, priority: 1, is_primary: 1 },
    { slug: 'openrouter', display_name: 'OpenRouter', enabled: 1, priority: 2, is_primary: 0 },
    { slug: 'openai', display_name: 'OpenAI', enabled: 1, priority: 3, is_primary: 0 },
    { slug: 'anthropic', display_name: 'Anthropic Claude', enabled: 1, priority: 4, is_primary: 0 },
  ];
  const insertProv = db.prepare(`
    INSERT OR IGNORE INTO ai_providers (slug, display_name, enabled, priority, is_primary)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const p of providers) {
    insertProv.run(p.slug, p.display_name, p.enabled, p.priority, p.is_primary);
  }

  const taskModels = [
    { task_type: 'video_analysis', provider_slug: 'gemini', model_id: 'gemini-4-neon', backup_provider_slug: 'openai', backup_model_id: 'gpt-4o' },
    { task_type: 'topic_research', provider_slug: 'gemini', model_id: 'gemini-4-hydrogen', backup_provider_slug: 'openrouter', backup_model_id: 'google/gemini-2.5-flash' },
    { task_type: 'seo_generation', provider_slug: 'gemini', model_id: 'gemini-4-hydrogen', backup_provider_slug: 'anthropic', backup_model_id: 'claude-3-5-sonnet-latest' },
    { task_type: 'analytics_interpretation', provider_slug: 'gemini', model_id: 'gemini-4-carbon', backup_provider_slug: 'openai', backup_model_id: 'gpt-4o' },
    { task_type: 'competitor_analysis', provider_slug: 'gemini', model_id: 'gemini-4-hydrogen', backup_provider_slug: 'openrouter', backup_model_id: 'anthropic/claude-3.5-sonnet' },
    { task_type: 'thumbnail_concepts', provider_slug: 'gemini', model_id: 'gemini-3.1-flash-lite-image', backup_provider_slug: 'gemini', backup_model_id: 'gemini-4-hydrogen' },
    { task_type: 'daily_reports', provider_slug: 'gemini', model_id: 'gemini-3.1-flash-lite', backup_provider_slug: 'openrouter', backup_model_id: 'openai/gpt-4o-mini' },
  ];
  const insertCfg = db.prepare(`
    INSERT OR IGNORE INTO ai_model_configs (task_type, provider_slug, model_id, backup_provider_slug, backup_model_id)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const cfg of taskModels) {
    insertCfg.run(cfg.task_type, cfg.provider_slug, cfg.model_id, cfg.backup_provider_slug, cfg.backup_model_id);
  }

  const defaults: Array<[string, string]> = [
    ['timezone', 'Asia/Kolkata'],
    ['default_language', 'English'],
    ['cron_analytics_sync', '0 7 * * *'],
    ['cron_problem_detector', '30 7 * * *'],
    ['cron_topic_research', '0 8 * * *'],
    ['cron_daily_report', '15 8 * * *'],
    ['cron_publishing_queue', '*/30 * * * *'],
    ['cron_analytics_refresh', '0 */6 * * *'],
    ['cron_nightly_summary', '0 23 * * *'],
    ['retention_days', '180'],
    ['require_explicit_approval', 'true'],
    ['storage_mode', 'local_private'],
  ];
  const insertSetting = db.prepare(`INSERT OR IGNORE INTO system_settings (key, value) VALUES (?, ?)`);
  for (const [k, v] of defaults) {
    insertSetting.run(k, v);
  }
}

export function logAudit(db: DatabaseSync, userId: number | null, action: string, resourceType?: string, resourceId?: string, details?: string, ipAddress?: string): void {
  db.prepare(`
    INSERT INTO audit_logs (user_id, action, resource_type, resource_id, details, ip_address)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(userId, action, resourceType ?? null, resourceId ?? null, details ?? null, ipAddress ?? null);
}
