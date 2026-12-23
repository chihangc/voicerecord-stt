import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import { readFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { log } from './logger.js';
import { probeDuration } from './media.js';
import { findProfileForFile, outputBaseName, type Profile } from './profile.js';
import { transcribe } from './elevenlabs.js';
import { summarize } from './gemini.js';
import { renderTranscript } from './transcript.js';
import { loadState, markProcessed, saveState, type StateFile } from './state.js';
import type { Config } from './config.js';

export type ProcessOutcome =
  | { status: 'processed'; transcriptPath: string; summaryPath: string }
  | { status: 'skipped'; reason: string }
  | { status: 'failed'; reason: string };
/** Write a file atomically: temp file first, then rename. */
export async function writeAtomic(filePath: string, content: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, content, 'utf8');
  await rename(tmp, filePath);
}

export function hasExtension(filePath: string, extensions: string[]): boolean {
  const ext = extname(filePath).toLowerCase().replace(/^\./, '');
  return extensions.includes(ext);
}

export function outputPaths(profile: Profile, filePath: string): { transcriptPath: string; summaryPath: string } {
  const base = outputBaseName(filePath);
  return {
    transcriptPath: join(profile.sttOutputDir, `${base}.md`),
    summaryPath: join(profile.summaryOutputDir, `${base}.md`),
  };
}

/**
 * Summarise an existing transcript file (no re-transcription).
 * Used to (re)generate a summary without paying for the STT call again.
 */
export async function summarizeTranscriptFile(
  transcriptPath: string,
  config: Config,
  options: { force?: boolean } = {},
): Promise<ProcessOutcome> {
  const profile = findProfileForFile(transcriptPath, config.profilesDir);
  if (!profile) {
    log.warn('No profile matches this transcript — skipping', { file: basename(transcriptPath) });
    return { status: 'skipped', reason: 'no matching profile' };
  }

  const base = outputBaseName(transcriptPath);
  const summaryPath = join(profile.summaryOutputDir, `${base}.md`);

  if (!options.force) {
    const existing = await stat(summaryPath).catch(() => null);
    if (existing) {
      log.info('Summary already exists — skipping', { file: base, summary: summaryPath });
      return { status: 'skipped', reason: 'summary already exists' };
    }
  }

  const transcript = await readFile(transcriptPath, 'utf8');
  const geminiInput = `${profile.prompt}\n\n${transcript.trim()}\n`;
  const summary = await summarize(geminiInput, config, { model: profile.overrides.geminiModel });
  await writeAtomic(summaryPath, `${summary.trim()}\n`);
  log.info('Summary written', { path: summaryPath });

  return { status: 'processed', transcriptPath, summaryPath };
}

/**
 * Full pipeline for one recording: transcribe -> render transcript -> summarise -> write outputs.
 */
export async function processFile(
  filePath: string,
  config: Config,
  state: StateFile,
  options: { force?: boolean } = {},
): Promise<ProcessOutcome> {
  const fileStat = await stat(filePath);
  const base = basename(filePath);

  if (!hasExtension(filePath, config.audioExtensions)) {
    return { status: 'skipped', reason: 'unsupported extension' };
  }

  const profile = findProfileForFile(filePath, config.profilesDir);
  if (!profile) {
    log.warn('No profile matches this recording — skipping', { file: base });
    return { status: 'skipped', reason: 'no matching profile' };
  }

  const { transcriptPath, summaryPath } = outputPaths(profile, filePath);

  if (!options.force) {
    const existing = await stat(summaryPath).catch(() => null);
    if (existing) {
      log.info('Summary already exists — skipping', { file: base, summary: summaryPath });
      return { status: 'skipped', reason: 'summary already exists' };
    }
  }

  const duration = await probeDuration(filePath);
  const minDuration = profile.overrides.minDurationSeconds ?? config.minDurationSeconds;
  if (duration <= minDuration) {
    log.info('Recording is not longer than the minimum duration — skipping', {
      file: base,
      durationSeconds: Math.round(duration),
      minDurationSeconds: minDuration,
    });
    return { status: 'skipped', reason: `duration ${Math.round(duration)}s <= ${minDuration}s` };
  }
  if (duration > config.maxDurationSeconds) {
    log.warn('Recording exceeds the maximum duration — skipping', {
      file: base,
      durationSeconds: Math.round(duration),
      maxDurationSeconds: config.maxDurationSeconds,
    });
    return { status: 'skipped', reason: 'exceeds max duration' };
  }

  log.info('Transcribing', { file: base, durationSeconds: Math.round(duration), profile: profile.name });
  const transcription = await transcribe(filePath, config, {
    model: profile.overrides.sttModel,
    languageCode: profile.overrides.languageCode,
  });

  const transcriptMarkdown = renderTranscript(transcription, {
    sourceFile: base,
    model: profile.overrides.sttModel ?? config.stt.model,
  });
  await writeAtomic(transcriptPath, transcriptMarkdown);
  log.info('Transcript written', { path: transcriptPath });

  const geminiInput = `${profile.prompt}\n\n${transcriptMarkdown.trim()}\n`;
  const summary = await summarize(geminiInput, config, { model: profile.overrides.geminiModel });
  await writeAtomic(summaryPath, `${summary.trim()}\n`);
  log.info('Summary written', { path: summaryPath });

  markProcessed(filePath, state, {
    path: filePath,
    size: fileStat.size,
    mtimeMs: fileStat.mtimeMs,
    transcript: transcriptPath,
    summary: summaryPath,
    processedAt: new Date().toISOString(),
  });
  saveState(config.stateFile, state);

  return { status: 'processed', transcriptPath, summaryPath };
}
