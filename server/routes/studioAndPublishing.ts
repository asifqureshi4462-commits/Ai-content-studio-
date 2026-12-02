import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import type { DatabaseSync } from 'node:sqlite';
import { STORAGE_DIRS, formatIstDateTime, safeResolveWithin } from '../config.ts';
import { logAudit } from '../db.ts';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import { runWithAiFailover } from '../services/aiRouter.ts';
import {
  extractAudioTrack,
  extractRepresentativeFrames,
  probeVideo,
  validateThumbnailImage,
} from '../services/ffmpeg.ts';
import {
  generateThumbnailImageWithGemini,
  generateWithGemini,
  transcribeAudioWithGemini,
} from '../services/gemini.ts';
import { executePlatformPublish } from '../services/socialPlatforms.ts';

const videoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, STORAGE_DIRS.videos),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.mp4';
      cb(null, `vid_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: 500 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/\.(mp4|mov|webm|mkv|m4v)$/i.test(file.originalname) || file.mimetype.startsWith('video/')) {
      cb(null, true);
    } else {
      cb(new Error('Supported video formats: MP4, MOV, WebM, MKV'));
    }
  },
});

const thumbUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, STORAGE_DIRS.thumbnails),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.png';
      cb(null, `thumb_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/\.(png|jpg|jpeg|webp)$/i.test(file.originalname) || file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Supported thumbnail formats: PNG, JPG, JPEG, WebP'));
    }
  },
});

function parseJsonSafe(raw: string): any {
  const match = raw.match(/```json\s*([\s\S]*?)\s*```/) || raw.match(/([\{\[][\s\S]*[\}\]])/);
  const target = match ? match[1] : raw;
  return JSON.parse(target);
}

export function evaluateSeoQuality(
  platform: 'youtube' | 'instagram' | 'facebook',
  pkg: { title?: string; description: string; tags?: string[]; hashtags?: string[] }
): Array<{ rule: string; passed: boolean; message: string }> {
  const checks: Array<{ rule: string; passed: boolean; message: string }> = [];
  const combined = `${pkg.title || ''} ${pkg.description}`.toLowerCase();
  const hasHypeClaim = /guaranteed viral|100% guaranteed|instant million views/i.test(combined);
  checks.push({
    rule: 'No misleading viral guarantees',
    passed: !hasHypeClaim,
    message: hasHypeClaim ? 'Remove guaranteed viral claims to follow honest SEO rules.' : 'Clean of misleading viral claims.',
  });

  if (platform === 'youtube') {
    const titleLen = (pkg.title || '').length;
    checks.push({
      rule: 'YouTube title length (<= 100 chars)',
      passed: titleLen > 5 && titleLen <= 100,
      message: `${titleLen}/100 characters.`,
    });
    const tagsStr = (pkg.tags || []).join(',');
    checks.push({
      rule: 'YouTube tags limit (<= 500 chars)',
      passed: tagsStr.length <= 500,
      message: `${tagsStr.length}/500 characters across ${(pkg.tags || []).length} tags.`,
    });
    const descLen = pkg.description.length;
    checks.push({
      rule: 'YouTube description length (<= 5000 chars)',
      passed: descLen >= 40 && descLen <= 5000,
      message: `${descLen}/5000 characters.`,
    });
  } else if (platform === 'instagram') {
    const capLen = pkg.description.length;
    checks.push({
      rule: 'Instagram caption limit (<= 2200 chars)',
      passed: capLen > 10 && capLen <= 2200,
      message: `${capLen}/2200 characters.`,
    });
    const hashCount = (pkg.hashtags || []).length;
    checks.push({
      rule: 'Instagram hashtag discipline (3–15 recommended, <= 30 max)',
      passed: hashCount >= 1 && hashCount <= 30,
      message: `${hashCount} hashtags.`,
    });
  } else {
    checks.push({
      rule: 'Facebook caption readability',
      passed: pkg.description.length >= 20 && pkg.description.length <= 63206,
      message: `${pkg.description.length} characters.`,
    });
  }

  return checks;
}

export function createStudioAndPublishingRouter(db: DatabaseSync, requireAuth: any) {
  const router = Router();

  // List video projects
  router.get('/videos', requireAuth, (req: AuthenticatedRequest, res) => {
    const projects = db.prepare(`SELECT * FROM content_projects WHERE user_id = ? ORDER BY id DESC`).all(req.authUser!.id) as any[];
    for (const p of projects) {
      p.asset = db.prepare(`SELECT * FROM video_assets WHERE project_id = ? ORDER BY id DESC LIMIT 1`).get(p.id) || null;
      p.analysis = db.prepare(`SELECT * FROM video_analysis WHERE project_id = ? ORDER BY id DESC LIMIT 1`).get(p.id) || null;
      p.seo = db.prepare(`SELECT * FROM seo_metadata WHERE project_id = ?`).all(p.id);
    }
    res.json({ projects });
  });

  // Create project + upload video
  router.post('/videos/upload', requireAuth, videoUpload.single('video'), async (req: AuthenticatedRequest, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Please select an MP4, MOV, or WebM video file.' });
      return;
    }

    const title = String(req.body?.title || file.originalname.replace(/\.[^.]+$/, '')).trim().slice(0, 120);
    const topic = String(req.body?.topic || '').trim();
    const language = String(req.body?.language || 'English');
    const targetPlatforms = String(req.body?.targetPlatforms || 'youtube,instagram,facebook');

    try {
      const probe = await probeVideo(file.path);
      const projRes = db.prepare(`
        INSERT INTO content_projects (user_id, title, topic, language, target_platforms, status)
        VALUES (?, ?, ?, ?, ?, 'draft')
      `).run(req.authUser!.id, title, topic || null, language, targetPlatforms);
      const projectId = Number(projRes.lastInsertRowid);

      const assetRes = db.prepare(`
        INSERT INTO video_assets (
          project_id, original_filename, stored_filename, mime_type, file_size_bytes,
          duration_sec, width, height, fps, codec
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        projectId,
        file.originalname,
        file.filename,
        file.mimetype || 'video/mp4',
        file.size,
        probe.durationSec,
        probe.width,
        probe.height,
        probe.fps,
        probe.codec
      );

      logAudit(db, req.authUser!.id, 'video_uploaded', 'content_project', String(projectId), file.originalname, req.ip);

      res.status(201).json({
        projectId,
        assetId: Number(assetRes.lastInsertRowid),
        probe,
      });
    } catch (err) {
      if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Video upload failed' });
    }
  });

  // Replace video file on existing project
  router.put('/videos/:projectId/replace', requireAuth, videoUpload.single('video'), async (req: AuthenticatedRequest, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Video file required' });
      return;
    }
    const project = db.prepare(`SELECT * FROM content_projects WHERE id = ? AND user_id = ?`).get(req.params.projectId, req.authUser!.id) as any;
    if (!project) {
      if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
      res.status(404).json({ error: 'Project not found' });
      return;
    }

    const oldAsset = db.prepare(`SELECT * FROM video_assets WHERE project_id = ?`).get(project.id) as any;
    if (oldAsset?.stored_filename) {
      try {
        const oldPath = safeResolveWithin(STORAGE_DIRS.videos, oldAsset.stored_filename);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      } catch {}
    }

    const probe = await probeVideo(file.path);
    db.prepare(`
      UPDATE video_assets
      SET original_filename = ?, stored_filename = ?, mime_type = ?, file_size_bytes = ?,
          duration_sec = ?, width = ?, height = ?, fps = ?, codec = ?, audio_filename = NULL, frames_json = NULL
      WHERE project_id = ?
    `).run(
      file.originalname,
      file.filename,
      file.mimetype || 'video/mp4',
      file.size,
      probe.durationSec,
      probe.width,
      probe.height,
      probe.fps,
      probe.codec,
      project.id
    );
    db.prepare(`UPDATE content_projects SET status = 'draft', updated_at = datetime('now') WHERE id = ?`).run(project.id);
    res.json({ ok: true, probe });
  });

  // Delete draft project & private media
  router.delete('/videos/:projectId', requireAuth, (req: AuthenticatedRequest, res) => {
    const project = db.prepare(`SELECT * FROM content_projects WHERE id = ? AND user_id = ?`).get(req.params.projectId, req.authUser!.id) as any;
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    const asset = db.prepare(`SELECT * FROM video_assets WHERE project_id = ?`).get(project.id) as any;
    if (asset) {
      try {
        if (asset.stored_filename) {
          const vp = safeResolveWithin(STORAGE_DIRS.videos, asset.stored_filename);
          if (fs.existsSync(vp)) fs.unlinkSync(vp);
        }
        if (asset.audio_filename) {
          const ap = safeResolveWithin(STORAGE_DIRS.audio, asset.audio_filename);
          if (fs.existsSync(ap)) fs.unlinkSync(ap);
        }
        if (asset.thumbnail_filename) {
          const tp = safeResolveWithin(STORAGE_DIRS.thumbnails, asset.thumbnail_filename);
          if (fs.existsSync(tp)) fs.unlinkSync(tp);
        }
      } catch {}
    }
    db.prepare(`DELETE FROM content_projects WHERE id = ? AND user_id = ?`).run(project.id, req.authUser!.id);
    res.json({ ok: true });
  });

  // Private authenticated video stream (never expose storage publicly)
  router.get('/videos/:projectId/stream', requireAuth, (req: AuthenticatedRequest, res) => {
    const project = db.prepare(`SELECT id FROM content_projects WHERE id = ? AND user_id = ?`).get(req.params.projectId, req.authUser!.id) as any;
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    const asset = db.prepare(`SELECT * FROM video_assets WHERE project_id = ?`).get(project.id) as any;
    if (!asset?.stored_filename) {
      res.status(404).json({ error: 'No video uploaded' });
      return;
    }

    const filePath = safeResolveWithin(STORAGE_DIRS.videos, asset.stored_filename);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'File missing' });
      return;
    }

    const stat = fs.statSync(filePath);
    const range = req.headers.range;
    if (range) {
      const [startStr, endStr] = range.replace(/bytes=/, '').split('-');
      const start = parseInt(startStr, 10);
      const end = endStr ? parseInt(endStr, 10) : stat.size - 1;
      const chunkSize = end - start + 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': asset.mime_type || 'video/mp4',
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': stat.size,
        'Content-Type': asset.mime_type || 'video/mp4',
      });
      fs.createReadStream(filePath).pipe(res);
    }
  });

  // Serve extracted keyframe safely
  router.get('/videos/:projectId/frame/:frameName', requireAuth, (req: AuthenticatedRequest, res) => {
    const project = db.prepare(`SELECT id FROM content_projects WHERE id = ? AND user_id = ?`).get(req.params.projectId, req.authUser!.id);
    if (!project) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const framePath = safeResolveWithin(STORAGE_DIRS.frames, String(req.params.frameName));
    if (!fs.existsSync(framePath)) {
      res.status(404).json({ error: 'Frame not found' });
      return;
    }
    res.sendFile(framePath);
  });

  // Full FFmpeg + Gemini 3.5 Transcribe + Gemini 4 Neon Video Analysis
  router.post('/video-analysis/:projectId/analyze', requireAuth, async (req: AuthenticatedRequest, res) => {
    const project = db.prepare(`SELECT * FROM content_projects WHERE id = ? AND user_id = ?`).get(req.params.projectId, req.authUser!.id) as any;
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    const asset = db.prepare(`SELECT * FROM video_assets WHERE project_id = ? ORDER BY id DESC LIMIT 1`).get(project.id) as any;
    if (!asset?.stored_filename) {
      res.status(400).json({ error: 'Upload a video first.' });
      return;
    }

    const videoPath = safeResolveWithin(STORAGE_DIRS.videos, asset.stored_filename);
    const fileBuf = fs.readFileSync(videoPath);
    const fileHash = crypto.createHash('sha256').update(fileBuf).digest('hex');

    // Cache check to save AI credits on unchanged video
    if (!req.body?.force) {
      const cached = db.prepare(`SELECT * FROM video_analysis WHERE project_id = ? AND file_hash = ? ORDER BY id DESC LIMIT 1`).get(project.id, fileHash) as any;
      if (cached) {
        res.json({ analysis: cached, cached: true });
        return;
      }
    }

    db.prepare(`UPDATE content_projects SET status = 'processing', updated_at = datetime('now') WHERE id = ?`).run(project.id);

    try {
      let audioFilename = asset.audio_filename;
      let transcript = '';
      if (!audioFilename) {
        try {
          audioFilename = await extractAudioTrack(videoPath, `aud_${project.id}_${Date.now()}.mp3`);
          db.prepare(`UPDATE video_assets SET audio_filename = ? WHERE id = ?`).run(audioFilename, asset.id);
        } catch {
          // Video may not contain an audio track
        }
      }

      if (audioFilename) {
        const audioPath = safeResolveWithin(STORAGE_DIRS.audio, audioFilename);
        if (fs.existsSync(audioPath)) {
          const audioB64 = fs.readFileSync(audioPath).toString('base64');
          transcript = await transcribeAudioWithGemini(audioB64, 'audio/mpeg').catch(() => '');
        }
      }

      let frames: string[] = asset.frames_json ? JSON.parse(asset.frames_json) : [];
      if (frames.length === 0) {
        frames = await extractRepresentativeFrames(videoPath, `p${project.id}_${Date.now()}`, Number(asset.duration_sec || 10));
        db.prepare(`UPDATE video_assets SET frames_json = ? WHERE id = ?`).run(JSON.stringify(frames), asset.id);
      }

      const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
      for (const f of frames.slice(0, 4)) {
        const fp = safeResolveWithin(STORAGE_DIRS.frames, f);
        if (fs.existsSync(fp)) {
          imageParts.push({
            inlineData: { mimeType: 'image/jpeg', data: fs.readFileSync(fp).toString('base64') },
          });
        }
      }

      if (asset.thumbnail_filename) {
        const tp = safeResolveWithin(STORAGE_DIRS.thumbnails, asset.thumbnail_filename);
        if (fs.existsSync(tp)) {
          imageParts.push({
            inlineData: { mimeType: 'image/png', data: fs.readFileSync(tp).toString('base64') },
          });
        }
      }

      const prompt = `Analyze this creator video strictly using the provided extracted frames and spoken transcript.
Do NOT claim to have observed scenes that are not in these ${frames.length} extracted frames or transcript.
Project Title: "${project.title}"
Optional Topic: "${project.topic || 'Not specified'}"
Target Language: "${project.language}"
Video Duration: ${asset.duration_sec}s, Resolution: ${asset.width}x${asset.height}, FPS: ${asset.fps}
Transcript:
"""
${transcript || '(No spoken audio detected)'}
"""
Return JSON object with exact keys:
- actual_topic
- spoken_summary
- hook_quality
- content_structure
- main_value
- ending_cta
- audience_relevance
- thumbnail_relevance`;

      const aiRes = await runWithAiFailover(db, {
        taskType: 'video_analysis',
        userId: req.authUser!.id,
        preferredModel: 'gemini-4-neon',
        parts: imageParts,
        prompt,
      });

      let parsed: any = {};
      try {
        parsed = parseJsonSafe(aiRes.text);
      } catch {
        parsed = { actual_topic: project.title, spoken_summary: aiRes.text };
      }

      const ins = db.prepare(`
        INSERT INTO video_analysis (
          project_id, video_asset_id, transcript, actual_topic, spoken_summary,
          hook_quality, content_structure, main_value, ending_cta,
          audience_relevance, thumbnail_relevance, model_used, file_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        project.id,
        asset.id,
        transcript,
        String(parsed.actual_topic || ''),
        String(parsed.spoken_summary || ''),
        String(parsed.hook_quality || ''),
        String(parsed.content_structure || ''),
        String(parsed.main_value || ''),
        String(parsed.ending_cta || ''),
        String(parsed.audience_relevance || ''),
        String(parsed.thumbnail_relevance || ''),
        aiRes.modelUsed,
        fileHash
      );

      db.prepare(`UPDATE content_projects SET status = 'awaiting_approval', updated_at = datetime('now') WHERE id = ?`).run(project.id);
      const saved = db.prepare(`SELECT * FROM video_analysis WHERE id = ?`).get(Number(ins.lastInsertRowid));
      res.json({ analysis: saved, frames, cached: false, providerUsed: aiRes.providerUsed });
    } catch (err) {
      db.prepare(`UPDATE content_projects SET status = 'draft', updated_at = datetime('now') WHERE id = ?`).run(project.id);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Video analysis failed' });
    }
  });

  // Low-latency fast feedback using gemini-3.1-flash-lite
  router.post('/video-analysis/:projectId/quick-feedback', requireAuth, async (req: AuthenticatedRequest, res) => {
    const project = db.prepare(`SELECT * FROM content_projects WHERE id = ? AND user_id = ?`).get(req.params.projectId, req.authUser!.id) as any;
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    const draftHook = String(req.body?.hookOrTitle || project.title).trim();
    const started = Date.now();
    try {
      const result = await generateWithGemini(
        `Give 3 crisp, actionable improvements for this creator video hook/title in ${project.language} without clickbait:\n"${draftHook}"`,
        { model: 'gemini-3.1-flash-lite' }
      );
      res.json({
        feedback: result.text,
        modelUsed: 'gemini-3.1-flash-lite',
        latencyMs: Date.now() - started,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Quick feedback failed' });
    }
  });

  // SEO Studio (3 independent platform packages + deterministic checks + revision history)
  router.get('/seo/:projectId', requireAuth, (req: AuthenticatedRequest, res) => {
    const project = db.prepare(`SELECT id FROM content_projects WHERE id = ? AND user_id = ?`).get(req.params.projectId, req.authUser!.id);
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    const items = db.prepare(`SELECT * FROM seo_metadata WHERE project_id = ?`).all(req.params.projectId) as any[];
    for (const item of items) {
      item.revisions = db.prepare(`SELECT * FROM seo_revisions WHERE seo_metadata_id = ? ORDER BY id DESC LIMIT 10`).all(item.id);
    }
    res.json({ seo: items });
  });

  router.post('/seo/:projectId/generate', requireAuth, async (req: AuthenticatedRequest, res) => {
    const project = db.prepare(`SELECT * FROM content_projects WHERE id = ? AND user_id = ?`).get(req.params.projectId, req.authUser!.id) as any;
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    const language = String(req.body?.language || project.language || 'English');
    const analysis = db.prepare(`SELECT * FROM video_analysis WHERE project_id = ? ORDER BY id DESC LIMIT 1`).get(project.id) as any;

    const prompt = `Generate THREE completely separate, platform-native SEO metadata packages in ${language} (if Hinglish, use natural conversational Hindi-English in Latin script) grounded ONLY in this video's real content:
Title: ${project.title}
Topic: ${project.topic || analysis?.actual_topic || project.title}
Summary: ${analysis?.spoken_summary || 'Not analyzed yet — stick strictly to title and topic'}
Transcript excerpt: ${(analysis?.transcript || '').slice(0, 1500)}

Strict SEO rules: No misleading clickbait, no guaranteed viral claims, no irrelevant tags, no keyword stuffing.
Return JSON object with keys "youtube", "instagram", "facebook":
- youtube: { title (<=100 chars), description, keywords (array), tags (array), hashtags (array), thumbnail_suggestion, pinned_comment, cta, social_links }
- instagram: { description (Reel caption <=2200 chars), hashtags (array), keywords (array), cta, thumbnail_suggestion (Cover recommendation), engagement_suggestion }
- facebook: { title, description, hashtags (array), cta, thumbnail_suggestion }`;

    try {
      const aiRes = await runWithAiFailover(db, {
        taskType: 'seo_generation',
        userId: req.authUser!.id,
        prompt,
      });
      const parsed = parseJsonSafe(aiRes.text);
      const platforms: Array<'youtube' | 'instagram' | 'facebook'> = ['youtube', 'instagram', 'facebook'];
      const results: any[] = [];

      for (const plat of platforms) {
        const pkg = parsed[plat] || {};
        const title = pkg.title ? String(pkg.title) : null;
        const description = String(pkg.description || '');
        const keywords = Array.isArray(pkg.keywords) ? pkg.keywords.map(String) : [];
        const tags = Array.isArray(pkg.tags) ? pkg.tags.map(String) : [];
        const hashtags = Array.isArray(pkg.hashtags) ? pkg.hashtags.map(String) : [];
        const qualityChecks = evaluateSeoQuality(plat, { title: title || undefined, description, tags, hashtags });

        db.prepare(`
          INSERT INTO seo_metadata (
            project_id, platform, language, title, description, keywords_json, tags_json, hashtags_json,
            pinned_comment, cta, thumbnail_suggestion, social_links, engagement_suggestion, quality_checks_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(project_id, platform) DO UPDATE SET
            language = excluded.language, title = excluded.title, description = excluded.description,
            keywords_json = excluded.keywords_json, tags_json = excluded.tags_json, hashtags_json = excluded.hashtags_json,
            pinned_comment = excluded.pinned_comment, cta = excluded.cta, thumbnail_suggestion = excluded.thumbnail_suggestion,
            social_links = excluded.social_links, engagement_suggestion = excluded.engagement_suggestion,
            quality_checks_json = excluded.quality_checks_json, updated_at = datetime('now')
        `).run(
          project.id,
          plat,
          language,
          title,
          description,
          JSON.stringify(keywords),
          JSON.stringify(tags),
          JSON.stringify(hashtags),
          pkg.pinned_comment ? String(pkg.pinned_comment) : null,
          pkg.cta ? String(pkg.cta) : null,
          pkg.thumbnail_suggestion ? String(pkg.thumbnail_suggestion) : null,
          pkg.social_links ? String(pkg.social_links) : null,
          pkg.engagement_suggestion ? String(pkg.engagement_suggestion) : null,
          JSON.stringify(qualityChecks)
        );

        const row = db.prepare(`SELECT * FROM seo_metadata WHERE project_id = ? AND platform = ?`).get(project.id, plat) as any;
        db.prepare(`
          INSERT INTO seo_revisions (seo_metadata_id, title, description, tags_json, hashtags_json, revision_note)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(row.id, title, description, JSON.stringify(tags), JSON.stringify(hashtags), `AI generated (${aiRes.modelUsed})`);
        results.push(row);
      }

      res.json({ seo: results, providerUsed: aiRes.providerUsed, modelUsed: aiRes.modelUsed });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'SEO generation failed' });
    }
  });

  router.put('/seo/:projectId/:platform', requireAuth, (req: AuthenticatedRequest, res) => {
    const plat = req.params.platform as 'youtube' | 'instagram' | 'facebook';
    if (!['youtube', 'instagram', 'facebook'].includes(plat)) {
      res.status(400).json({ error: 'Invalid platform' });
      return;
    }
    const project = db.prepare(`SELECT id FROM content_projects WHERE id = ? AND user_id = ?`).get(req.params.projectId, req.authUser!.id);
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }

    const b = req.body || {};
    const title = b.title ? String(b.title) : null;
    const description = String(b.description || '');
    const tags = Array.isArray(b.tags) ? b.tags.map(String) : [];
    const hashtags = Array.isArray(b.hashtags) ? b.hashtags.map(String) : [];
    const keywords = Array.isArray(b.keywords) ? b.keywords.map(String) : [];
    const qualityChecks = evaluateSeoQuality(plat, { title: title || undefined, description, tags, hashtags });

    db.prepare(`
      INSERT INTO seo_metadata (
        project_id, platform, language, title, description, keywords_json, tags_json, hashtags_json,
        pinned_comment, cta, thumbnail_suggestion, social_links, engagement_suggestion, quality_checks_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_id, platform) DO UPDATE SET
        title = excluded.title, description = excluded.description, keywords_json = excluded.keywords_json,
        tags_json = excluded.tags_json, hashtags_json = excluded.hashtags_json, pinned_comment = excluded.pinned_comment,
        cta = excluded.cta, thumbnail_suggestion = excluded.thumbnail_suggestion, social_links = excluded.social_links,
        engagement_suggestion = excluded.engagement_suggestion, quality_checks_json = excluded.quality_checks_json,
        updated_at = datetime('now')
    `).run(
      req.params.projectId,
      plat,
      String(b.language || 'English'),
      title,
      description,
      JSON.stringify(keywords),
      JSON.stringify(tags),
      JSON.stringify(hashtags),
      b.pinnedComment ? String(b.pinnedComment) : null,
      b.cta ? String(b.cta) : null,
      b.thumbnailSuggestion ? String(b.thumbnailSuggestion) : null,
      b.socialLinks ? String(b.socialLinks) : null,
      b.engagementSuggestion ? String(b.engagementSuggestion) : null,
      JSON.stringify(qualityChecks)
    );

    const row = db.prepare(`SELECT * FROM seo_metadata WHERE project_id = ? AND platform = ?`).get(req.params.projectId, plat) as any;
    db.prepare(`
      INSERT INTO seo_revisions (seo_metadata_id, title, description, tags_json, hashtags_json, revision_note)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(row.id, title, description, JSON.stringify(tags), JSON.stringify(hashtags), String(b.revisionNote || 'Manual owner edit'));

    res.json({ seo: row, qualityChecks });
  });

  // Thumbnail Studio
  router.post('/thumbnails/:projectId/upload', requireAuth, thumbUpload.single('thumbnail'), async (req: AuthenticatedRequest, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Thumbnail image file required' });
      return;
    }
    const project = db.prepare(`SELECT id FROM content_projects WHERE id = ? AND user_id = ?`).get(req.params.projectId, req.authUser!.id);
    if (!project) {
      if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
      res.status(404).json({ error: 'Project not found' });
      return;
    }

    try {
      const validation = await validateThumbnailImage(file.path);
      db.prepare(`
        UPDATE video_assets SET thumbnail_filename = ?, thumbnail_width = ?, thumbnail_height = ?
        WHERE project_id = ?
      `).run(file.filename, validation.width, validation.height, req.params.projectId);
      res.json({ filename: file.filename, validation });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Thumbnail validation failed' });
    }
  });

  router.get('/thumbnails/:projectId/image', requireAuth, (req: AuthenticatedRequest, res) => {
    const project = db.prepare(`SELECT id FROM content_projects WHERE id = ? AND user_id = ?`).get(req.params.projectId, req.authUser!.id);
    if (!project) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const asset = db.prepare(`SELECT thumbnail_filename FROM video_assets WHERE project_id = ?`).get(req.params.projectId) as any;
    if (!asset?.thumbnail_filename) {
      res.status(404).json({ error: 'No thumbnail uploaded' });
      return;
    }
    const imgPath = safeResolveWithin(STORAGE_DIRS.thumbnails, asset.thumbnail_filename);
    if (!fs.existsSync(imgPath)) {
      res.status(404).json({ error: 'Image missing' });
      return;
    }
    res.sendFile(imgPath);
  });

  router.post('/thumbnails/:projectId/evaluate', requireAuth, async (req: AuthenticatedRequest, res) => {
    const project = db.prepare(`SELECT * FROM content_projects WHERE id = ? AND user_id = ?`).get(req.params.projectId, req.authUser!.id) as any;
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    const asset = db.prepare(`SELECT * FROM video_assets WHERE project_id = ?`).get(project.id) as any;
    const parts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
    if (asset?.thumbnail_filename) {
      const imgPath = safeResolveWithin(STORAGE_DIRS.thumbnails, asset.thumbnail_filename);
      if (fs.existsSync(imgPath)) {
        parts.push({ inlineData: { mimeType: 'image/png', data: fs.readFileSync(imgPath).toString('base64') } });
      }
    }

    try {
      const aiRes = await runWithAiFailover(db, {
        taskType: 'thumbnail_concepts',
        userId: req.authUser!.id,
        preferredModel: 'gemini-4-hydrogen',
        parts,
        prompt: `Evaluate thumbnail alignment for video "${project.title}" (topic: "${project.topic || project.title}").
Provide:
1. Accessibility Alt Text (concise descriptive sentence).
2. Topic & Visual Alignment Score/Notes (honest visual review if an image was attached, or concept advice if none attached).
3. Three distinct high-contrast thumbnail concepts suitable for YouTube & Instagram mobile feeds.
Return JSON: { alt_text, alignment_review, concepts: [{ title, visual_layout, text_overlay }] }`,
      });
      const parsed = parseJsonSafe(aiRes.text);
      if (parsed.alt_text && asset) {
        db.prepare(`UPDATE video_assets SET thumbnail_alt_text = ? WHERE id = ?`).run(String(parsed.alt_text), asset.id);
      }
      res.json({ evaluation: parsed, modelUsed: aiRes.modelUsed });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Thumbnail evaluation failed' });
    }
  });

  router.post('/thumbnails/:projectId/generate-concept', requireAuth, async (req: AuthenticatedRequest, res) => {
    const prompt = String(req.body?.prompt || '').trim();
    const aspectRatio = (req.body?.aspectRatio || '16:9') as '16:9' | '9:16' | '1:1' | '4:3';
    if (!prompt) {
      res.status(400).json({ error: 'Concept image prompt is required.' });
      return;
    }
    try {
      const generated = await generateThumbnailImageWithGemini(prompt, aspectRatio);
      // Returned for preview only — never auto-replaces owner's uploaded thumbnail!
      res.json({
        dataUrl: `data:${generated.mimeType};base64,${generated.base64}`,
        notes: generated.notes,
        modelUsed: 'gemini-3.1-flash-lite-image',
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Concept image generation failed' });
    }
  });

  // Smart Publishing Scheduler & Calendar (Asia/Kolkata)
  router.get('/calendar', requireAuth, (req: AuthenticatedRequest, res) => {
    const events = db.prepare(`
      SELECT c.*, p.title AS project_title, p.status AS project_status
      FROM content_calendar c
      JOIN content_projects p ON p.id = c.project_id
      WHERE c.user_id = ?
      ORDER BY c.scheduled_date ASC, c.scheduled_time ASC
    `).all(req.authUser!.id);
    res.json({ events });
  });

  router.get('/calendar/recommend-time', requireAuth, (req: AuthenticatedRequest, res) => {
    const platform = String(req.query.platform || 'youtube');
    const historyCount = (db.prepare(`SELECT COUNT(*) AS c FROM channel_analytics WHERE user_id = ? AND platform = ?`).get(req.authUser!.id, platform) as any)?.c ?? 0;
    const istNow = formatIstDateTime();

    const defaultSlots: Record<string, { time: string; reason: string }> = {
      youtube: { time: '18:30', reason: 'Evening IST window (18:30 Asia/Kolkata) aligned with post-work mobile viewing.' },
      instagram: { time: '19:30', reason: 'Prime evening Reels browsing window in Asia/Kolkata.' },
      facebook: { time: '20:00', reason: 'Evening social feed activity window in Asia/Kolkata.' },
    };

    const slot = defaultSlots[platform] || defaultSlots.youtube;
    const isExperimental = historyCount < 10;

    res.json({
      platform,
      timezone: 'Asia/Kolkata',
      recommendedDate: istNow.date,
      recommendedTime: slot.time,
      sampleSize: historyCount,
      isExperimental,
      disclaimer: isExperimental
        ? `Experimental recommendation (only ${historyCount} historical snapshots recorded — insufficient data for statistical certainty, not guaranteed to increase views).`
        : `Based on ${historyCount} recorded historical snapshots (correlation does not guarantee future view counts).`,
      reason: slot.reason,
    });
  });

  // Explicit owner approval gate before any publishing job enters queue
  router.post('/publishing/approve', requireAuth, (req: AuthenticatedRequest, res) => {
    const b = req.body || {};
    const projectId = Number(b.projectId);
    const platform = String(b.platform || '');
    const scheduledDate = String(b.scheduledDate || formatIstDateTime().date);
    const scheduledTime = String(b.scheduledTime || '18:30');
    const approvedTitle = String(b.approvedTitle || '').trim();
    const approvedDescription = String(b.approvedDescription || '').trim();
    const approvedTags = Array.isArray(b.approvedTags) ? b.approvedTags.map(String) : [];

    if (!['youtube', 'instagram', 'facebook'].includes(platform)) {
      res.status(400).json({ error: 'Invalid platform' });
      return;
    }

    const project = db.prepare(`SELECT * FROM content_projects WHERE id = ? AND user_id = ?`).get(projectId, req.authUser!.id) as any;
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    const asset = db.prepare(`SELECT * FROM video_assets WHERE project_id = ?`).get(projectId) as any;
    if (!asset?.stored_filename) {
      res.status(400).json({ error: 'Cannot approve for publishing without an uploaded video file.' });
      return;
    }

    if (!b.ownerConfirmed) {
      res.status(400).json({ error: 'Explicit owner approval confirmation is required before entering publishing queue.' });
      return;
    }

    const scheduledIso = `${scheduledDate}T${scheduledTime}:00+05:30`;
    const idempotencyKey = crypto
      .createHash('sha256')
      .update(`${req.authUser!.id}:${projectId}:${platform}:${scheduledIso}`)
      .digest('hex')
      .slice(0, 32);

    const calRes = db.prepare(`
      INSERT INTO content_calendar (
        user_id, project_id, platform, scheduled_date, scheduled_time, timezone,
        is_ai_recommended, is_experimental, approved_by_owner, approved_at
      ) VALUES (?, ?, ?, ?, ?, 'Asia/Kolkata', ?, ?, 1, datetime('now'))
    `).run(req.authUser!.id, projectId, platform, scheduledDate, scheduledTime, b.isAiRecommended ? 1 : 0, b.isExperimental ? 1 : 0);

    const calendarId = Number(calRes.lastInsertRowid);

    try {
      const jobRes = db.prepare(`
        INSERT INTO publishing_jobs (
          user_id, project_id, calendar_id, platform, idempotency_key, status,
          approved_title, approved_description, approved_tags_json, approved_thumbnail, scheduled_for_iso
        ) VALUES (?, ?, ?, ?, ?, 'scheduled', ?, ?, ?, ?, ?)
      `).run(
        req.authUser!.id,
        projectId,
        calendarId,
        platform,
        idempotencyKey,
        approvedTitle || project.title,
        approvedDescription,
        JSON.stringify(approvedTags),
        asset.thumbnail_filename || null,
        scheduledIso
      );

      const jobId = Number(jobRes.lastInsertRowid);
      db.prepare(`UPDATE content_projects SET status = 'scheduled', updated_at = datetime('now') WHERE id = ?`).run(projectId);
      db.prepare(`INSERT INTO publishing_logs (publishing_job_id, level, message) VALUES (?, 'info', 'Owner explicitly approved & scheduled job')`).run(jobId);
      logAudit(db, req.authUser!.id, 'publishing_approved', 'publishing_job', String(jobId), `${platform} @ ${scheduledIso}`, req.ip);

      res.status(201).json({ jobId, calendarId, idempotencyKey, status: 'scheduled' });
    } catch (err) {
      res.status(409).json({
        error: 'A publishing job with this exact idempotency key (project + platform + slot) already exists.',
      });
    }
  });

  // Publishing Queue & Logs
  router.get('/publishing', requireAuth, (req: AuthenticatedRequest, res) => {
    const jobs = db.prepare(`
      SELECT j.*, p.title AS project_title
      FROM publishing_jobs j
      JOIN content_projects p ON p.id = j.project_id
      WHERE j.user_id = ?
      ORDER BY j.id DESC
    `).all(req.authUser!.id) as any[];
    for (const j of jobs) {
      j.logs = db.prepare(`SELECT * FROM publishing_logs WHERE publishing_job_id = ? ORDER BY id DESC LIMIT 10`).all(j.id);
    }
    res.json({ jobs });
  });

  router.post('/publishing/:jobId/execute', requireAuth, async (req: AuthenticatedRequest, res) => {
    const job = db.prepare(`SELECT * FROM publishing_jobs WHERE id = ? AND user_id = ?`).get(req.params.jobId, req.authUser!.id) as any;
    if (!job) {
      res.status(404).json({ error: 'Publishing job not found' });
      return;
    }
    if (job.status === 'published') {
      res.status(409).json({ error: 'Already published (duplicate prevention active).', remotePostUrl: job.remote_post_url });
      return;
    }
    if (!['approved', 'scheduled', 'failed'].includes(job.status)) {
      res.status(400).json({ error: `Cannot execute job in status "${job.status}". Owner approval required.` });
      return;
    }

    const lockRes = db.prepare(`
      UPDATE publishing_jobs SET locked_at = datetime('now'), locked_by = 'manual_trigger', status = 'uploading', updated_at = datetime('now')
      WHERE id = ? AND locked_at IS NULL
    `).run(job.id);
    if (lockRes.changes === 0) {
      res.status(409).json({ error: 'Job is currently locked by another publishing worker.' });
      return;
    }

    const asset = db.prepare(`SELECT * FROM video_assets WHERE project_id = ?`).get(job.project_id) as any;
    try {
      const result = await executePlatformPublish(db, { ...job, status: 'uploading' }, asset);
      db.prepare(`
        UPDATE publishing_jobs
        SET status = 'published', remote_post_id = ?, remote_post_url = ?, locked_at = NULL, locked_by = NULL, error_message = NULL, updated_at = datetime('now')
        WHERE id = ?
      `).run(result.remotePostId, result.remotePostUrl, job.id);
      db.prepare(`UPDATE content_projects SET status = 'published', updated_at = datetime('now') WHERE id = ?`).run(job.project_id);
      db.prepare(`INSERT INTO publishing_logs (publishing_job_id, level, message, details_json) VALUES (?, 'info', 'Published to platform', ?)`).run(job.id, JSON.stringify(result));
      res.json({ ok: true, status: 'published', ...result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const nextStatus = /reconnect|not connected|expired/i.test(msg) ? 'needs_reconnection' : 'failed';
      db.prepare(`
        UPDATE publishing_jobs
        SET status = ?, error_message = ?, retry_count = retry_count + 1, locked_at = NULL, locked_by = NULL, updated_at = datetime('now')
        WHERE id = ?
      `).run(nextStatus, msg, job.id);
      db.prepare(`INSERT INTO publishing_logs (publishing_job_id, level, message) VALUES (?, 'error', ?)`).run(job.id, msg);
      res.status(400).json({ error: msg, status: nextStatus });
    }
  });

  // Scoped ephemeral media handoff strictly while an Instagram publishing job is actively uploading
  router.get('/publishing/media-handoff/:idempotencyKey', (req, res) => {
    const key = String(req.params.idempotencyKey || '');
    if (!/^[a-f0-9]{32}$/.test(key)) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const job = db.prepare(`
      SELECT * FROM publishing_jobs WHERE idempotency_key = ? AND status IN ('uploading', 'publishing')
    `).get(key) as any;
    if (!job) {
      res.status(403).json({ error: 'Media handoff unavailable outside active publishing window.' });
      return;
    }
    const asset = db.prepare(`SELECT * FROM video_assets WHERE project_id = ?`).get(job.project_id) as any;
    if (!asset?.stored_filename) {
      res.status(404).json({ error: 'Video asset missing' });
      return;
    }
    const filePath = safeResolveWithin(STORAGE_DIRS.videos, asset.stored_filename);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Video file missing' });
      return;
    }
    res.setHeader('Content-Type', asset.mime_type || 'video/mp4');
    fs.createReadStream(filePath).pipe(res);
  });

  return router;
}
