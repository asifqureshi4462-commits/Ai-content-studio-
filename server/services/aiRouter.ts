import type { DatabaseSync } from 'node:sqlite';
import { decryptSecret } from '../config.ts';
import { generateWithGemini } from './gemini.ts';

export type TaskType =
  | 'video_analysis'
  | 'topic_research'
  | 'seo_generation'
  | 'analytics_interpretation'
  | 'competitor_analysis'
  | 'thumbnail_concepts'
  | 'daily_reports';

export interface ProviderErrorClassification {
  category: 'QUOTA_EXHAUSTED' | 'RATE_LIMIT' | 'TEMPORARY_5XX' | 'AUTH_ERROR' | 'INVALID_REQUEST';
  retryable: boolean;
  retryAfterMs: number;
  message: string;
}

export function classifyProviderError(err: unknown): ProviderErrorClassification {
  const raw = err instanceof Error ? err.message : String(err);
  const status = (err as any)?.status || (err as any)?.code || 0;
  const retryAfterHeader = (err as any)?.headers?.['retry-after'];
  const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : 0;
  const retryAfterMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? Math.min(retryAfterSec * 1000, 15000) : 1200;

  if (/quota|billing|insufficient_quota|credit|RESOURCE_EXHAUSTED/i.test(raw) && !/rate limit/i.test(raw)) {
    return { category: 'QUOTA_EXHAUSTED', retryable: false, retryAfterMs: 0, message: raw };
  }
  if (status === 429 || /429|rate.?limit|too many requests/i.test(raw)) {
    return { category: 'RATE_LIMIT', retryable: true, retryAfterMs, message: raw };
  }
  if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED|invalid.?api.?key|unauthorized/i.test(raw)) {
    return { category: 'AUTH_ERROR', retryable: false, retryAfterMs: 0, message: raw };
  }
  if (Number(status) >= 500 || /500|502|503|504|timeout|ECONNRESET|ETIMEDOUT/i.test(raw)) {
    return { category: 'TEMPORARY_5XX', retryable: true, retryAfterMs, message: raw };
  }
  return { category: 'INVALID_REQUEST', retryable: false, retryAfterMs: 0, message: raw };
}

function getEnvKeyForProvider(slug: string): string | undefined {
  if (slug === 'gemini') return process.env.GEMINI_API_KEY;
  if (slug === 'openai') return process.env.OPENAI_API_KEY;
  if (slug === 'anthropic') return process.env.ANTHROPIC_API_KEY;
  if (slug === 'openrouter') return process.env.OPENROUTER_API_KEY;
  return undefined;
}

export function getProviderKeys(db: DatabaseSync, slug: string): Array<{ id: number | null; apiKey: string }> {
  const rows = db.prepare(`
    SELECT k.id, k.key_enc
    FROM ai_provider_keys k
    JOIN ai_providers p ON p.id = k.provider_id
    WHERE p.slug = ? AND k.is_active = 1
    ORDER BY k.failure_count ASC, k.id ASC
  `).all(slug) as Array<{ id: number; key_enc: string }>;

  const keys: Array<{ id: number | null; apiKey: string }> = [];
  for (const row of rows) {
    try {
      keys.push({ id: row.id, apiKey: decryptSecret(row.key_enc) });
    } catch {
      // Skip undecryptable legacy key
    }
  }
  const envKey = getEnvKeyForProvider(slug);
  if (envKey && envKey.trim().length > 0) {
    keys.push({ id: null, apiKey: envKey.trim() });
  }
  return keys;
}

async function callOpenAICompatible(
  endpoint: string,
  apiKey: string,
  model: string,
  prompt: string,
  systemInstruction?: string,
  extraHeaders: Record<string, string> = {}
): Promise<string> {
  const messages: Array<{ role: string; content: string }> = [];
  if (systemInstruction) messages.push({ role: 'system', content: systemInstruction });
  messages.push({ role: 'user', content: prompt });

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      ...extraHeaders,
    },
    body: JSON.stringify({ model, messages }),
  });

  if (!res.ok) {
    const body = await res.text();
    const err = new Error(`HTTP ${res.status}: ${body.slice(0, 300)}`) as any;
    err.status = res.status;
    err.headers = Object.fromEntries(res.headers.entries());
    throw err;
  }

  const data = (await res.json()) as any;
  return String(data?.choices?.[0]?.message?.content ?? '').trim();
}

async function callAnthropic(
  apiKey: string,
  model: string,
  prompt: string,
  systemInstruction?: string
): Promise<string> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 2048,
      system: systemInstruction || undefined,
      messages: [{ role: 'user', content: prompt }],
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    const err = new Error(`HTTP ${res.status}: ${body.slice(0, 300)}`) as any;
    err.status = res.status;
    err.headers = Object.fromEntries(res.headers.entries());
    throw err;
  }

  const data = (await res.json()) as any;
  const textBlock = (data?.content ?? []).find((b: any) => b.type === 'text');
  return String(textBlock?.text ?? '').trim();
}

export interface RoutedRunOptions {
  taskType: TaskType;
  prompt: string;
  systemInstruction?: string;
  userId?: number | null;
  preferredModel?: string;
  useHighThinking?: boolean;
  useLowThinking?: boolean;
  useGoogleSearch?: boolean;
  useUrlContext?: boolean;
  responseSchema?: Record<string, unknown>;
  parts?: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>;
  // Test hook for automated failover verification
  customInvoke?: (providerSlug: string, modelId: string, apiKey: string) => Promise<string>;
}

export interface RoutedRunResult {
  text: string;
  providerUsed: string;
  modelUsed: string;
  latencyMs: number;
  failovers: string[];
  groundingChunks: Array<{ title: string; uri: string }>;
}

function estimateCostUsd(modelId: string, chars: number): number {
  const approxTokens = Math.ceil(chars / 4);
  if (/lite|mini|haiku/i.test(modelId)) return Number(((approxTokens / 1_000_000) * 0.15).toFixed(6));
  if (/carbon|pro|opus|sonnet|4o/i.test(modelId)) return Number(((approxTokens / 1_000_000) * 2.5).toFixed(6));
  return Number(((approxTokens / 1_000_000) * 0.5).toFixed(6));
}

export async function runWithAiFailover(db: DatabaseSync, options: RoutedRunOptions): Promise<RoutedRunResult> {
  const taskCfg = db.prepare(`SELECT * FROM ai_model_configs WHERE task_type = ?`).get(options.taskType) as any;
  const activeProviders = db.prepare(`
    SELECT * FROM ai_providers WHERE enabled = 1 ORDER BY is_primary DESC, priority ASC
  `).all() as Array<{ id: number; slug: string; display_name: string; priority: number }>;

  // Build ordered candidate chain: task primary -> task backup -> remaining enabled providers
  const candidates: Array<{ slug: string; modelId: string }> = [];
  const pushCandidate = (slug?: string | null, modelId?: string | null) => {
    if (!slug || !modelId) return;
    if (!activeProviders.some((p) => p.slug === slug)) return;
    if (!candidates.some((c) => c.slug === slug && c.modelId === modelId)) {
      candidates.push({ slug, modelId });
    }
  };

  if (options.preferredModel) {
    pushCandidate('gemini', options.preferredModel);
  }
  if (taskCfg) {
    pushCandidate(taskCfg.provider_slug, taskCfg.model_id);
    pushCandidate(taskCfg.backup_provider_slug, taskCfg.backup_model_id);
  }
  for (const p of activeProviders) {
    if (candidates.some((c) => c.slug === p.slug)) continue;
    const defaultModel =
      p.slug === 'gemini' ? 'gemini-4-hydrogen' :
      p.slug === 'openai' ? 'gpt-4o-mini' :
      p.slug === 'anthropic' ? 'claude-3-5-sonnet-latest' :
      'google/gemini-2.5-flash';
    pushCandidate(p.slug, defaultModel);
  }

  const failovers: string[] = [];
  const errors: string[] = [];
  const exhaustedSlugs = new Set<string>();

  for (const candidate of candidates) {
    if (exhaustedSlugs.has(candidate.slug)) continue;
    const keys = getProviderKeys(db, candidate.slug);
    if (keys.length === 0) {
      errors.push(`${candidate.slug}: no configured API key`);
      continue;
    }

    for (const keyEntry of keys) {
      if (exhaustedSlugs.has(candidate.slug)) break;
      let attempt = 0;
      const maxAttempts = 2; // Bounded retry on temporary failures only

      while (attempt < maxAttempts) {
        attempt++;
        const started = Date.now();
        try {
          let text = '';
          let groundingChunks: Array<{ title: string; uri: string }> = [];

          if (options.customInvoke) {
            text = await options.customInvoke(candidate.slug, candidate.modelId, keyEntry.apiKey);
          } else if (candidate.slug === 'gemini') {
            const res = await generateWithGemini(options.prompt, {
              model: candidate.modelId,
              systemInstruction: options.systemInstruction,
              useHighThinking: options.useHighThinking,
              useLowThinking: options.useLowThinking,
              useGoogleSearch: options.useGoogleSearch,
              useUrlContext: options.useUrlContext,
              responseSchema: options.responseSchema,
              parts: options.parts,
              apiKeyOverride: keyEntry.apiKey,
            });
            text = res.text;
            groundingChunks = res.groundingChunks;
          } else if (candidate.slug === 'openai') {
            text = await callOpenAICompatible(
              'https://api.openai.com/v1/chat/completions',
              keyEntry.apiKey,
              candidate.modelId,
              options.prompt,
              options.systemInstruction
            );
          } else if (candidate.slug === 'openrouter') {
            text = await callOpenAICompatible(
              'https://openrouter.ai/api/v1/chat/completions',
              keyEntry.apiKey,
              candidate.modelId,
              options.prompt,
              options.systemInstruction,
              { 'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000', 'X-Title': 'AI Creator Growth Studio' }
            );
          } else if (candidate.slug === 'anthropic') {
            text = await callAnthropic(
              keyEntry.apiKey,
              candidate.modelId,
              options.prompt,
              options.systemInstruction
            );
          }

          const latencyMs = Date.now() - started;
          const totalChars = options.prompt.length + text.length;
          db.prepare(`
            UPDATE ai_providers SET health_status = 'healthy', last_error = NULL, last_latency_ms = ?, last_checked_at = datetime('now') WHERE slug = ?
          `).run(latencyMs, candidate.slug);

          if (keyEntry.id !== null) {
            db.prepare(`UPDATE ai_provider_keys SET last_used_at = datetime('now') WHERE id = ?`).run(keyEntry.id);
          }

          db.prepare(`
            INSERT INTO ai_usage_logs (provider_slug, model_id, task_type, status, latency_ms, estimated_tokens, estimated_cost_usd, fallback_to)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            candidate.slug,
            candidate.modelId,
            options.taskType,
            failovers.length > 0 ? 'failover' : 'success',
            latencyMs,
            Math.ceil(totalChars / 4),
            estimateCostUsd(candidate.modelId, totalChars),
            failovers.length > 0 ? failovers.join(' -> ') : null
          );

          return {
            text,
            providerUsed: candidate.slug,
            modelUsed: candidate.modelId,
            latencyMs,
            failovers,
            groundingChunks,
          };
        } catch (err) {
          const latencyMs = Date.now() - started;
          const classified = classifyProviderError(err);

          db.prepare(`
            UPDATE ai_providers SET health_status = ?, last_error = ?, last_latency_ms = ?, last_checked_at = datetime('now') WHERE slug = ?
          `).run(
            classified.category === 'AUTH_ERROR' ? 'auth_error' : 'degraded',
            classified.message.slice(0, 300),
            latencyMs,
            candidate.slug
          );

          if (keyEntry.id !== null) {
            db.prepare(`UPDATE ai_provider_keys SET failure_count = failure_count + 1 WHERE id = ?`).run(keyEntry.id);
          }

          db.prepare(`
            INSERT INTO ai_usage_logs (provider_slug, model_id, task_type, status, latency_ms, error_type, error_message)
            VALUES (?, ?, ?, 'failed', ?, ?, ?)
          `).run(candidate.slug, candidate.modelId, options.taskType, latencyMs, classified.category, classified.message.slice(0, 300));

          errors.push(`${candidate.slug}(${candidate.modelId}): ${classified.category} - ${classified.message.slice(0, 120)}`);

          // Never retry quota exhaustion or auth error; immediately fail over
          if (!classified.retryable || attempt >= maxAttempts) {
            if (classified.category === 'QUOTA_EXHAUSTED') {
              exhaustedSlugs.add(candidate.slug);
            }
            failovers.push(`${candidate.slug}:${classified.category}`);
            break;
          }

          await new Promise((r) => setTimeout(r, classified.retryAfterMs));
        }
      }
    }
  }

  // All configured providers failed — notify owner in-app
  if (options.userId) {
    db.prepare(`
      INSERT INTO notifications (user_id, category, title, body, severity)
      VALUES (?, 'ai_provider', ?, ?, 'error')
    `).run(
      options.userId,
      'All AI Providers Failed',
      `Task "${options.taskType}" failed across all configured providers. Details: ${errors.join(' | ').slice(0, 500)}`
    );
  }

  throw new Error(`All AI providers failed for ${options.taskType}: ${errors.join('; ')}`);
}
