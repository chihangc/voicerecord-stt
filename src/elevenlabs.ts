import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { requestWithRetry, extractApiError, HttpError } from './http.js';
import type { Config } from './config.js';
import type { SttResponse } from './transcript.js';

export class TranscriptionError extends Error {}

const EXTENSION_CONTENT_TYPES: Record<string, string> = {
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.mov': 'video/quicktime',
  '.webm': 'audio/webm',
  '.mp4': 'video/mp4',
};

export interface TranscribeOptions {
  model?: string;
  languageCode?: string;
  diarize?: boolean;
  numSpeakers?: number | null;
  diarizationThreshold?: number | null;
  inferSpeakerNames?: boolean;
  tagAudioEvents?: boolean;
  /** Injectable fetch implementation (tests). */
  fetchImpl?: typeof fetch;
}

/**
 * Transcribe an audio file with ElevenLabs Scribe, including speaker diarization.
 */
export async function transcribe(
  filePath: string,
  config: Config,
  overrides: TranscribeOptions = {},
): Promise<SttResponse> {
  const stt = config.stt;
  const model = overrides.model ?? stt.model;
  const languageCode = overrides.languageCode ?? stt.languageCode;
  const diarize = overrides.diarize ?? stt.diarize;
  const numSpeakers = overrides.numSpeakers ?? stt.numSpeakers;
  const threshold = overrides.diarizationThreshold ?? stt.diarizationThreshold;
  const inferNames = overrides.inferSpeakerNames ?? stt.inferSpeakerNames;
  const tagEvents = overrides.tagAudioEvents ?? stt.tagAudioEvents;

  const buffer = await readFile(filePath);
  const form = new FormData();
  form.set('model_id', model);
  if (languageCode && languageCode.toLowerCase() !== 'auto') form.set('language_code', languageCode);
  form.set('timestamps_granularity', 'word');
  form.set('diarize', String(diarize));
  if (diarize && numSpeakers !== null && numSpeakers !== undefined) {
    form.set('num_speakers', String(numSpeakers));
  }
  // The API only accepts a threshold when the speaker count is left to the model.
  if (diarize && threshold !== null && threshold !== undefined && numSpeakers === null) {
    form.set('diarization_threshold', String(threshold));
  }
  if (diarize && inferNames) form.set('infer_speaker_names', 'true');
  form.set('tag_audio_events', String(tagEvents));

  const contentType = EXTENSION_CONTENT_TYPES[filePath.slice(filePath.lastIndexOf('.')).toLowerCase()];
  form.set(
    'file',
    new Blob([new Uint8Array(buffer)], { type: contentType ?? 'application/octet-stream' }),
    basename(filePath),
  );

  const response = await requestWithRetry(
    'https://api.elevenlabs.io/v1/speech-to-text',
    {
      method: 'POST',
      headers: { 'xi-api-key': stt.apiKey },
      body: form,
    },
    {
      retries: stt.maxRetries,
      timeoutMs: stt.timeoutMs,
      proxyUrl: stt.proxyUrl,
      fetchImpl: overrides.fetchImpl,
      onRetry: (attempt, error) => {
        console.warn(`[elevenlabs] retry ${attempt} after: ${error}`);
      },
    },
  );

  const body = await response.text();
  if (!response.ok) {
    throw new TranscriptionError(
      `ElevenLabs transcription failed (HTTP ${response.status}): ${extractApiError(body)}`,
    );
  }

  try {
    return JSON.parse(body) as SttResponse;
  } catch (error) {
    throw new TranscriptionError(`Invalid JSON from ElevenLabs: ${(error as Error).message}`);
  }
}

export { HttpError };
