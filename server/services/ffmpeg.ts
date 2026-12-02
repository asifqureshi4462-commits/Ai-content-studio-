import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { STORAGE_DIRS, safeResolveWithin } from '../config.ts';

const execFileAsync = promisify(execFile);

export interface VideoProbeInfo {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  codec: string;
  hasAudio: boolean;
}

export async function probeVideo(videoPath: string): Promise<VideoProbeInfo> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    videoPath,
  ], { timeout: 20000 });

  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      r_frame_rate?: string;
    }>;
  };

  const videoStream = (parsed.streams ?? []).find((s) => s.codec_type === 'video');
  const audioStream = (parsed.streams ?? []).find((s) => s.codec_type === 'audio');
  let fps = 30;
  if (videoStream?.r_frame_rate && videoStream.r_frame_rate.includes('/')) {
    const [num, den] = videoStream.r_frame_rate.split('/').map(Number);
    if (den > 0 && Number.isFinite(num / den)) {
      fps = Number((num / den).toFixed(2));
    }
  }

  return {
    durationSec: Number(Number(parsed.format?.duration ?? 0).toFixed(2)),
    width: videoStream?.width ?? 0,
    height: videoStream?.height ?? 0,
    fps,
    codec: videoStream?.codec_name ?? 'unknown',
    hasAudio: Boolean(audioStream),
  };
}

export async function extractAudioTrack(videoPath: string, outputFilename: string): Promise<string> {
  const outPath = safeResolveWithin(STORAGE_DIRS.audio, outputFilename);
  await execFileAsync('ffmpeg', [
    '-y',
    '-i', videoPath,
    '-vn',
    '-acodec', 'libmp3lame',
    '-q:a', '4',
    outPath,
  ], { timeout: 60000 });
  return path.basename(outPath);
}

export async function extractRepresentativeFrames(
  videoPath: string,
  prefix: string,
  durationSec: number
): Promise<string[]> {
  const safeDuration = Math.max(durationSec, 1);
  const timestamps = [
    Math.min(0.5, safeDuration * 0.1),
    safeDuration * 0.25,
    safeDuration * 0.5,
    safeDuration * 0.8,
  ];
  const uniqueTimestamps = Array.from(new Set(timestamps.map((t) => Number(t.toFixed(2)))));
  const extracted: string[] = [];

  for (let i = 0; i < uniqueTimestamps.length; i++) {
    const frameName = `${prefix}_frame_${i + 1}.jpg`;
    const framePath = safeResolveWithin(STORAGE_DIRS.frames, frameName);
    try {
      await execFileAsync('ffmpeg', [
        '-y',
        '-ss', String(uniqueTimestamps[i]),
        '-i', videoPath,
        '-vframes', '1',
        '-vf', 'scale=640:-2',
        '-q:v', '3',
        framePath,
      ], { timeout: 20000 });
      if (fs.existsSync(framePath)) {
        extracted.push(path.basename(framePath));
      }
    } catch {
      // Skip frame if timestamp past EOF
    }
  }
  return extracted;
}

export interface ThumbnailValidation {
  width: number;
  height: number;
  format: string;
  fileSizeBytes: number;
  aspectRatio: string;
  youtubeCompliant: boolean;
  warnings: string[];
}

export async function validateThumbnailImage(imagePath: string): Promise<ThumbnailValidation> {
  const stats = fs.statSync(imagePath);
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_streams',
    imagePath,
  ], { timeout: 10000 });

  const parsed = JSON.parse(stdout) as {
    streams?: Array<{ width?: number; height?: number; codec_name?: string }>;
  };
  const stream = parsed.streams?.[0] ?? {};
  const width = stream.width ?? 0;
  const height = stream.height ?? 0;
  const format = stream.codec_name ?? 'unknown';

  const warnings: string[] = [];
  if (width < 640) warnings.push('Width is below YouTube minimum of 640px.');
  if (width < 1280 || height < 720) warnings.push('Recommended YouTube HD resolution is 1280x720.');
  if (stats.size > 2 * 1024 * 1024) warnings.push('File size exceeds YouTube 2MB thumbnail limit.');
  const ratio = height > 0 ? width / height : 0;
  const aspectLabel = ratio > 0 ? `${ratio.toFixed(2)}:1` : 'unknown';
  if (ratio > 0 && Math.abs(ratio - 16 / 9) > 0.15) {
    warnings.push(`Aspect ratio (${aspectLabel}) differs from standard 16:9 (1.78:1) for YouTube.`);
  }

  return {
    width,
    height,
    format,
    fileSizeBytes: stats.size,
    aspectRatio: aspectLabel,
    youtubeCompliant: width >= 640 && stats.size <= 2 * 1024 * 1024 && ['mjpeg', 'png', 'webp'].includes(format),
    warnings,
  };
}
