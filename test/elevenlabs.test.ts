import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { transcribe } from '../src/elevenlabs.js';
import { makeConfig } from './helpers.js';

function makeAudioFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'stt-audio-'));
  const file = join(dir, 'charlie-20261215.m4a');
  writeFileSync(file, Buffer.from([0, 1, 2, 3, 4, 5]));
  return file;
}

describe('transcribe', () => {
  it('sends the diarization options and returns the parsed response', async () => {
    const file = makeAudioFile();
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      const body = init.body as FormData;
      expect(body.get('model_id')).toBe('scribe_v3');
      expect(body.get('diarize')).toBe('true');
      expect(body.get('language_code')).toBe('yue');
      expect(body.get('infer_speaker_names')).toBe('true');
      expect(body.get('num_speakers')).toBeNull();
      expect((init.headers as Record<string, string>)['xi-api-key']).toBe('test-elevenlabs-key');
      return new Response(
        JSON.stringify({
          text: 'hello',
          language_code: 'yue',
          words: [{ text: 'hello', start: 0, end: 0.4, speaker_id: 'speaker_0' }],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const result = await transcribe(file, makeConfig(), { fetchImpl });
    expect(result.text).toBe('hello');
    expect(result.words?.[0]?.speaker_id).toBe('speaker_0');
  });

  it('sends num_speakers when configured', async () => {
    const file = makeAudioFile();
    const config = makeConfig();
    config.stt.numSpeakers = 3;
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      const body = init.body as FormData;
      expect(body.get('num_speakers')).toBe('3');
      // The threshold may only be sent when the speaker count is left to the model.
      expect(body.get('diarization_threshold')).toBeNull();
      return new Response(JSON.stringify({ text: '' }), { status: 200 });
    }) as unknown as typeof fetch;

    await transcribe(file, config, { fetchImpl });
  });

  it('surfaces API errors', async () => {
    const file = makeAudioFile();
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ detail: { message: 'invalid api key' } }), { status: 401 }),
    ) as unknown as typeof fetch;

    await expect(transcribe(file, makeConfig(), { fetchImpl })).rejects.toThrow(/invalid api key/);
  });
});
