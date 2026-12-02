import { Router } from 'express';
import fs from 'node:fs';
import multer from 'multer';
import type { DatabaseSync } from 'node:sqlite';
import { STORAGE_DIRS, formatIstDateTime, validatePublicUrl } from '../config.ts';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import { runWithAiFailover } from '../services/aiRouter.ts';
import {
  cosineSimilarity,
  embedContentWithGemini,
  generateWithGemini,
  pollDeepResearchInteraction,
  startDeepResearchInteraction,
} from '../services/gemini.ts';

const docUpload = multer({
  dest: STORAGE_DIRS.docs,
  limits: { fileSize: 15 * 1024 * 1024 }, // 15MB max
  fileFilter: (_req, file, cb) => {
    const allowed = [
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'text/csv',
    ];
    if (allowed.includes(file.mimetype) || /\.(pdf|docx|xlsx|pptx|csv)$/i.test(file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error('Supported file types: .pdf, .docx, .xlsx, .pptx, .csv'));
    }
  },
});

function parseJsonSafe(raw: string): any {
  const match = raw.match(/```json\s*([\s\S]*?)\s*```/) || raw.match(/([\{\[][\s\S]*[\}\]])/);
  const target = match ? match[1] : raw;
  return JSON.parse(target);
}

export function createAnalyticsAndResearchRouter(db: DatabaseSync, requireAuth: any) {
  const router = Router();

  // Analytics query with platform isolation & date ranges (7d, 30d, 90d, custom)
  router.get('/analytics', requireAuth, (req: AuthenticatedRequest, res) => {
    const userId = req.authUser!.id;
    const platform = String(req.query.platform || 'youtube');
    const range = String(req.query.range || '30d');
    const startDate = req.query.startDate ? String(req.query.startDate) : null;
    const endDate = req.query.endDate ? String(req.query.endDate) : null;

    let rows: any[] = [];
    if (range === 'custom' && startDate && endDate) {
      rows = db.prepare(`
        SELECT * FROM channel_analytics
        WHERE user_id = ? AND platform = ? AND metric_date BETWEEN ? AND ?
        ORDER BY metric_date ASC
      `).all(userId, platform, startDate, endDate) as any[];
    } else {
      const days = range === '7d' ? 7 : range === '90d' ? 90 : 30;
      const cutoff = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
      rows = db.prepare(`
        SELECT * FROM channel_analytics
        WHERE user_id = ? AND platform = ? AND metric_date >= ?
        ORDER BY metric_date ASC
      `).all(userId, platform, cutoff) as any[];
    }

    const videoRows = db.prepare(`
      SELECT * FROM video_analytics
      WHERE user_id = ? AND platform = ?
      ORDER BY snapshot_date DESC, views DESC
      LIMIT 30
    `).all(userId, platform) as any[];

    const audience = db.prepare(`
      SELECT * FROM audience_insights WHERE user_id = ? AND platform = ? ORDER BY snapshot_date DESC LIMIT 1
    `).get(userId, platform) as any;

    res.json({
      platform,
      range,
      snapshots: rows,
      videos: videoRows,
      audienceInsights: audience || null,
    });
  });

  // Record a verified analytics snapshot (e.g. from official export)
  router.post('/analytics/snapshot', requireAuth, (req: AuthenticatedRequest, res) => {
    const b = req.body || {};
    const platform = String(b.platform || 'youtube');
    if (!['youtube', 'instagram', 'facebook'].includes(platform)) {
      res.status(400).json({ error: 'Invalid platform' });
      return;
    }
    const metricDate = String(b.metricDate || formatIstDateTime().date);
    db.prepare(`
      INSERT INTO channel_analytics (
        user_id, platform, metric_date, views, reach, impressions, ctr,
        watch_time_minutes, avg_view_duration_sec, retention_pct,
        subscribers_gained, followers_total, likes, comments, shares, saves, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'owner_import')
      ON CONFLICT(user_id, platform, metric_date) DO UPDATE SET
        views = excluded.views, reach = excluded.reach, impressions = excluded.impressions,
        ctr = excluded.ctr, watch_time_minutes = excluded.watch_time_minutes,
        avg_view_duration_sec = excluded.avg_view_duration_sec, retention_pct = excluded.retention_pct,
        subscribers_gained = excluded.subscribers_gained, followers_total = excluded.followers_total,
        likes = excluded.likes, comments = excluded.comments, shares = excluded.shares, saves = excluded.saves
    `).run(
      req.authUser!.id,
      platform,
      metricDate,
      Number(b.views || 0),
      Number(b.reach || 0),
      b.impressions !== undefined && b.impressions !== null ? Number(b.impressions) : null,
      b.ctr !== undefined && b.ctr !== null ? Number(b.ctr) : null,
      b.watchTimeMinutes !== undefined && b.watchTimeMinutes !== null ? Number(b.watchTimeMinutes) : null,
      b.avgViewDurationSec !== undefined && b.avgViewDurationSec !== null ? Number(b.avgViewDurationSec) : null,
      b.retentionPct !== undefined && b.retentionPct !== null ? Number(b.retentionPct) : null,
      Number(b.subscribersGained || 0),
      Number(b.followersTotal || 0),
      Number(b.likes || 0),
      Number(b.comments || 0),
      Number(b.shares || 0),
      Number(b.saves || 0)
    );
    res.status(201).json({ ok: true });
  });

  // Document & File Analyzer (PDF, DOCX, XLSX, PPTX) using gemini-4-hydrogen
  router.post('/analytics/analyze-document', requireAuth, docUpload.single('file'), async (req: AuthenticatedRequest, res) => {
    const file = req.file;
    const question = String(req.body?.question || 'Summarize key creator analytics, performance patterns, and actionable recommendations grounded strictly in this file.');
    if (!file) {
      res.status(400).json({ error: 'Please upload a .pdf, .docx, .xlsx, .pptx, or .csv file.' });
      return;
    }

    try {
      const bytes = fs.readFileSync(file.path);
      const mimeMap: Record<string, string> = {
        '.pdf': 'application/pdf',
        '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        '.csv': 'text/csv',
      };
      const extMatch = file.originalname.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] || '';
      const mimeType = mimeMap[extMatch] || file.mimetype || 'application/pdf';

      const result = await generateWithGemini(
        `${question}\n\nReturn a clear structured summary with: 1) Key Points, 2) Extracted Structured Metrics (JSON or table if present), and 3) Direct Answers grounded strictly in the attached document.`,
        {
          model: 'gemini-4-hydrogen',
          parts: [
            {
              inlineData: {
                mimeType,
                data: bytes.toString('base64'),
              },
            },
          ],
        }
      );

      res.json({
        filename: file.originalname,
        modelUsed: 'gemini-4-hydrogen',
        analysis: result.text,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Document analysis failed',
      });
    } finally {
      if (file?.path && fs.existsSync(file.path)) {
        fs.unlinkSync(file.path);
      }
    }
  });

  // AI Problem Detector (uses gemini-4-carbon with ThinkingLevel.HIGH)
  router.get('/problems', requireAuth, (req: AuthenticatedRequest, res) => {
    const rows = db.prepare(`SELECT * FROM detected_problems WHERE user_id = ? ORDER BY id DESC`).all(req.authUser!.id);
    res.json({ problems: rows });
  });

  router.post('/problems/detect', requireAuth, async (req: AuthenticatedRequest, res) => {
    const userId = req.authUser!.id;
    const platform = String(req.body?.platform || 'all');

    const analytics = platform === 'all'
      ? (db.prepare(`SELECT * FROM channel_analytics WHERE user_id = ? ORDER BY metric_date DESC LIMIT 60`).all(userId) as any[])
      : (db.prepare(`SELECT * FROM channel_analytics WHERE user_id = ? AND platform = ? ORDER BY metric_date DESC LIMIT 60`).all(userId, platform) as any[]);

    const videos = db.prepare(`SELECT * FROM video_analytics WHERE user_id = ? ORDER BY snapshot_date DESC LIMIT 30`).all(userId) as any[];

    if (analytics.length < 2 && videos.length < 2) {
      res.status(400).json({
        error: 'Insufficient historical analytics data (need at least 2 daily snapshots or 2 video records) to diagnose channel problems without guessing.',
      });
      return;
    }

    try {
      const prompt = `You are an evidence-based social media channel diagnostician.
Analyze the following REAL historical analytics snapshots and video metrics.
STRICT RULES:
- Never diagnose a problem without citing exact numbers from the data below.
- Never claim correlation proves causation; explicitly state "possible reason" as a hypothesis.
- Return a JSON array of detected problems. Each object must have:
  "platform", "problem_name", "evidence", "comparison_period", "severity" ("low"|"medium"|"high"|"critical"), "possible_reason", "recommended_solution", "confidence_level", "how_to_measure".

Channel Analytics: ${JSON.stringify(analytics)}
Video Analytics: ${JSON.stringify(videos)}`;

      const aiRes = await runWithAiFailover(db, {
        taskType: 'analytics_interpretation',
        userId,
        useHighThinking: true,
        prompt,
      });

      const parsed = parseJsonSafe(aiRes.text);
      const list = Array.isArray(parsed) ? parsed : [parsed];

      const insert = db.prepare(`
        INSERT INTO detected_problems (
          user_id, platform, problem_name, evidence, comparison_period,
          severity, possible_reason, recommended_solution, confidence_level, how_to_measure
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const saved: any[] = [];
      for (const item of list) {
        if (!item?.problem_name || !item?.evidence) continue;
        const sev = ['low', 'medium', 'high', 'critical'].includes(String(item.severity).toLowerCase())
          ? String(item.severity).toLowerCase()
          : 'medium';
        const r = insert.run(
          userId,
          String(item.platform || platform),
          String(item.problem_name),
          String(item.evidence),
          String(item.comparison_period || 'Latest available window'),
          sev,
          String(item.possible_reason || ''),
          String(item.recommended_solution || ''),
          String(item.confidence_level || 'Moderate'),
          String(item.how_to_measure || '')
        );
        saved.push({ id: Number(r.lastInsertRowid), ...item, severity: sev });
      }

      res.json({
        problems: saved,
        providerUsed: aiRes.providerUsed,
        modelUsed: aiRes.modelUsed,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Problem detection failed' });
    }
  });

  router.patch('/problems/:id/status', requireAuth, (req: AuthenticatedRequest, res) => {
    const status = String(req.body?.status || 'acknowledged');
    if (!['open', 'acknowledged', 'resolved'].includes(status)) {
      res.status(400).json({ error: 'Invalid status' });
      return;
    }
    db.prepare(`UPDATE detected_problems SET status = ? WHERE id = ? AND user_id = ?`).run(status, req.params.id, req.authUser!.id);
    res.json({ ok: true });
  });

  // Daily AI Topic Research + Deep Research + Semantic Embedding Match
  router.get('/topics', requireAuth, (req: AuthenticatedRequest, res) => {
    const topics = db.prepare(`SELECT * FROM topic_recommendations WHERE user_id = ? ORDER BY id DESC LIMIT 40`).all(req.authUser!.id) as any[];
    for (const t of topics) {
      t.sources = db.prepare(`SELECT title, url, published_date FROM topic_sources WHERE topic_id = ?`).all(t.id);
    }
    const researchJobs = db.prepare(`SELECT * FROM deep_research_jobs WHERE user_id = ? ORDER BY id DESC LIMIT 10`).all(req.authUser!.id);
    res.json({ topics, researchJobs });
  });

  router.post('/topics/generate', requireAuth, async (req: AuthenticatedRequest, res) => {
    const userId = req.authUser!.id;
    const niche = String(req.body?.niche || 'Creator Tech, AI Productivity & Digital Growth').trim();
    const language = String(req.body?.language || 'English');
    const platformFocus = String(req.body?.platform || 'YouTube, Instagram & Facebook');

    const recentAnalytics = db.prepare(`SELECT platform, metric_date, views, reach FROM channel_analytics WHERE user_id = ? ORDER BY metric_date DESC LIMIT 14`).all(userId);
    const pastTopics = db.prepare(`SELECT title FROM video_analytics WHERE user_id = ? ORDER BY views DESC LIMIT 10`).all(userId);

    try {
      const prompt = `Perform timely video topic research for a creator in the niche: "${niche}".
Target language: ${language} (if Hinglish, write natural conversational Hindi-English in Latin script).
Target platforms: ${platformFocus}.
Creator historical context: ${JSON.stringify({ recentAnalytics, pastTopics })}.
Use Google Search grounding to find real current topics without inventing trend statistics.
Return JSON array of 4 ranked topic recommendations. Each item MUST have:
- topic_title
- explanation
- why_relevant
- supporting_evidence
- target_audience
- recommended_platform
- recommended_format
- suggested_hook
- suggested_structure
- suggested_duration
- seo_opportunity
- confidence_score (0.1 to 1.0)
- priority ("high" | "medium" | "low")`;

      const aiRes = await runWithAiFailover(db, {
        taskType: 'topic_research',
        userId,
        useGoogleSearch: true,
        prompt,
      });

      const parsed = parseJsonSafe(aiRes.text);
      const list = Array.isArray(parsed) ? parsed : [parsed];

      const insertTopic = db.prepare(`
        INSERT INTO topic_recommendations (
          user_id, topic_title, explanation, why_relevant, supporting_evidence,
          target_audience, recommended_platform, recommended_format, suggested_hook,
          suggested_structure, suggested_duration, seo_opportunity, confidence_score, priority, language
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertSource = db.prepare(`INSERT INTO topic_sources (topic_id, title, url, published_date) VALUES (?, ?, ?, ?)`);

      const created: any[] = [];
      for (const item of list) {
        if (!item?.topic_title) continue;
        const prio = ['low', 'medium', 'high'].includes(String(item.priority).toLowerCase()) ? String(item.priority).toLowerCase() : 'medium';
        const r = insertTopic.run(
          userId,
          String(item.topic_title),
          String(item.explanation || ''),
          String(item.why_relevant || ''),
          String(item.supporting_evidence || ''),
          String(item.target_audience || 'General creator audience'),
          String(item.recommended_platform || 'YouTube'),
          String(item.recommended_format || 'Long-form + Short cut'),
          String(item.suggested_hook || ''),
          String(item.suggested_structure || ''),
          String(item.suggested_duration || '8-10 min'),
          String(item.seo_opportunity || ''),
          Number(item.confidence_score || 0.75),
          prio,
          language
        );
        const topicId = Number(r.lastInsertRowid);
        for (const src of aiRes.groundingChunks.slice(0, 4)) {
          insertSource.run(topicId, src.title, src.uri, formatIstDateTime().date);
        }
        created.push({ id: topicId, ...item, sources: aiRes.groundingChunks.slice(0, 4) });
      }

      res.status(201).json({
        topics: created,
        providerUsed: aiRes.providerUsed,
        modelUsed: aiRes.modelUsed,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Topic research failed' });
    }
  });

  // Autonomous Deep Research (deep-research-preview-04-2026 via Interactions API)
  router.post('/topics/deep-research', requireAuth, async (req: AuthenticatedRequest, res) => {
    const query = String(req.body?.query || '').trim();
    if (!query) {
      res.status(400).json({ error: 'Research query is required.' });
      return;
    }

    try {
      const snapshot = await startDeepResearchInteraction(query);
      const r = db.prepare(`
        INSERT INTO deep_research_jobs (user_id, interaction_id, query, status, steps_json, report_markdown)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        req.authUser!.id,
        snapshot.interactionId,
        query,
        snapshot.status,
        JSON.stringify(snapshot.steps),
        snapshot.fullOutput
      );
      res.status(201).json({
        jobId: Number(r.lastInsertRowid),
        ...snapshot,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to start Deep Research interaction',
      });
    }
  });

  router.get('/topics/deep-research/:jobId', requireAuth, async (req: AuthenticatedRequest, res) => {
    const job = db.prepare(`SELECT * FROM deep_research_jobs WHERE id = ? AND user_id = ?`).get(req.params.jobId, req.authUser!.id) as any;
    if (!job) {
      res.status(404).json({ error: 'Research job not found' });
      return;
    }

    if (job.status === 'completed' || job.status === 'failed') {
      res.json({
        jobId: job.id,
        interactionId: job.interaction_id,
        query: job.query,
        status: job.status,
        steps: job.steps_json ? JSON.parse(job.steps_json) : [],
        fullOutput: job.report_markdown || '',
        error: job.error_message || undefined,
      });
      return;
    }

    try {
      const snapshot = await pollDeepResearchInteraction(job.interaction_id);
      db.prepare(`
        UPDATE deep_research_jobs
        SET status = ?, steps_json = ?, report_markdown = ?, error_message = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(
        snapshot.status,
        JSON.stringify(snapshot.steps),
        snapshot.fullOutput,
        snapshot.error ?? null,
        job.id
      );
      res.json({ jobId: job.id, query: job.query, ...snapshot });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to poll Deep Research' });
    }
  });

  // Semantic Search & Match using gemini-embedding-2
  router.post('/topics/semantic-match', requireAuth, async (req: AuthenticatedRequest, res) => {
    const query = String(req.body?.query || '').trim();
    if (!query) {
      res.status(400).json({ error: 'Search query is required.' });
      return;
    }

    const userId = req.authUser!.id;
    const topics = db.prepare(`SELECT id, topic_title, explanation, recommended_platform FROM topic_recommendations WHERE user_id = ?`).all(userId) as any[];
    const projects = db.prepare(`SELECT id, title, topic, status FROM content_projects WHERE user_id = ?`).all(userId) as any[];
    const competitors = db.prepare(`SELECT id, channel_name, observed_summary FROM competitor_profiles WHERE user_id = ?`).all(userId) as any[];

    const corpus = [
      ...topics.map((t) => ({ sourceType: 'topic', sourceId: t.id, title: t.topic_title, snippet: `${t.recommended_platform}: ${t.explanation}` })),
      ...projects.map((p) => ({ sourceType: 'project', sourceId: p.id, title: p.title, snippet: `${p.status} · ${p.topic || ''}` })),
      ...competitors.map((c) => ({ sourceType: 'competitor', sourceId: c.id, title: c.channel_name, snippet: c.observed_summary || '' })),
    ];

    if (corpus.length === 0) {
      res.json({ matches: [] });
      return;
    }

    try {
      const texts = [query, ...corpus.map((c) => `${c.title}\n${c.snippet}`)];
      const vectors = await embedContentWithGemini(texts);
      const queryVec = vectors[0] || [];

      const ranked = corpus.map((item, idx) => {
        const score = cosineSimilarity(queryVec, vectors[idx + 1] || []);
        return { ...item, similarity: Number(score.toFixed(4)) };
      }).sort((a, b) => b.similarity - a.similarity);

      res.json({ matches: ranked.slice(0, 10), modelUsed: 'gemini-embedding-2' });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Semantic matching failed' });
    }
  });

  // Competitor Analysis (Public URLs only, SSRF protected, Observed Facts vs AI Interpretations)
  router.get('/competitors', requireAuth, (req: AuthenticatedRequest, res) => {
    const profiles = db.prepare(`SELECT * FROM competitor_profiles WHERE user_id = ? ORDER BY id DESC`).all(req.authUser!.id) as any[];
    for (const p of profiles) {
      p.content = db.prepare(`SELECT * FROM competitor_content WHERE competitor_id = ? ORDER BY id DESC LIMIT 10`).all(p.id);
    }
    res.json({ competitors: profiles });
  });

  router.post('/competitors', requireAuth, async (req: AuthenticatedRequest, res) => {
    const rawUrl = String(req.body?.profileUrl || '').trim();
    const platform = String(req.body?.platform || 'youtube');
    const channelName = String(req.body?.channelName || '').trim();

    let validatedUrl: URL;
    try {
      validatedUrl = validatePublicUrl(rawUrl);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid competitor URL' });
      return;
    }

    try {
      const prompt = `Inspect the public creator profile at ${validatedUrl.toString()} (${platform}).
Clearly separate:
1. "observed_facts": Only publicly observable topic themes, visible cadence, and public content patterns. Never fabricate view counts or private data.
2. "ai_interpretation": Strategic topic gaps and opportunities for a competing creator without copying scripts.
3. "channel_name": The public channel/profile name.
Return JSON object with keys: channel_name, observed_summary, ai_interpretation, topics (array of {title, topic_tags}).`;

      const aiRes = await runWithAiFailover(db, {
        taskType: 'competitor_analysis',
        userId: req.authUser!.id,
        useUrlContext: true,
        prompt,
      });

      let parsed: any = {};
      try {
        parsed = parseJsonSafe(aiRes.text);
      } catch {
        parsed = { channel_name: channelName || validatedUrl.hostname, observed_summary: aiRes.text, ai_interpretation: '' };
      }

      const finalName = channelName || String(parsed.channel_name || validatedUrl.hostname);
      const r = db.prepare(`
        INSERT INTO competitor_profiles (user_id, platform, profile_url, channel_name, observed_summary, ai_interpretation, last_checked_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(user_id, profile_url) DO UPDATE SET
          channel_name = excluded.channel_name,
          observed_summary = excluded.observed_summary,
          ai_interpretation = excluded.ai_interpretation,
          last_checked_at = datetime('now')
      `).run(
        req.authUser!.id,
        platform,
        validatedUrl.toString(),
        finalName,
        String(parsed.observed_summary || ''),
        String(parsed.ai_interpretation || '')
      );

      const compId = Number(r.lastInsertRowid) || (db.prepare(`SELECT id FROM competitor_profiles WHERE user_id = ? AND profile_url = ?`).get(req.authUser!.id, validatedUrl.toString()) as any).id;
      if (Array.isArray(parsed.topics)) {
        const insItem = db.prepare(`INSERT INTO competitor_content (competitor_id, title, topic_tags) VALUES (?, ?, ?)`);
        for (const t of parsed.topics.slice(0, 6)) {
          if (t?.title) insItem.run(compId, String(t.title), String(t.topic_tags || ''));
        }
      }

      res.status(201).json({ ok: true, id: compId });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Competitor analysis failed' });
    }
  });

  router.delete('/competitors/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    db.prepare(`DELETE FROM competitor_profiles WHERE id = ? AND user_id = ?`).run(req.params.id, req.authUser!.id);
    res.json({ ok: true });
  });

  return router;
}
