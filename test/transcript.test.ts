import { describe, expect, it } from 'vitest';
import {
  buildSpeakerLabels,
  formatTimestamp,
  groupIntoTurns,
  renderTranscript,
  type SttResponse,
} from '../src/transcript.js';

const response: SttResponse = {
  language_code: 'yue',
  language_probability: 0.98,
  audio_duration_secs: 61,
  speaker_names: { speaker_0: 'Chihang' },
  words: [
    { text: 'Hello', start: 0, end: 0.5, type: 'word', speaker_id: 'speaker_0' },
    { text: ' there', start: 0.5, end: 1, type: 'word', speaker_id: 'speaker_0' },
    { text: 'Hi', start: 2, end: 2.4, type: 'word', speaker_id: 'speaker_1' },
    { text: '[background noise]', start: 3, end: 3.2, type: 'audio_event', speaker_id: 'speaker_1' },
  ],
};

describe('formatTimestamp', () => {
  it('formats as hh:mm:ss', () => {
    expect(formatTimestamp(0)).toBe('00:00:00');
    expect(formatTimestamp(61)).toBe('00:01:01');
    expect(formatTimestamp(3661)).toBe('01:01:01');
  });
});

describe('buildSpeakerLabels', () => {
  it('prefers inferred names and numbers the rest', () => {
    const labels = buildSpeakerLabels(response.words ?? [], response.speaker_names);
    expect(labels.get('speaker_0')).toBe('Chihang');
    expect(labels.get('speaker_1')).toBe('Speaker 2');
  });
});

describe('groupIntoTurns', () => {
  it('merges consecutive words of the same speaker', () => {
    const labels = buildSpeakerLabels(response.words ?? [], response.speaker_names);
    const turns = groupIntoTurns(response.words ?? [], labels);
    expect(turns).toHaveLength(2);
    expect(turns[0]?.text).toBe('Hello there');
    expect(turns[1]?.text).toBe('Hi[background noise]');
    expect(turns[0]?.start).toBe(0);
  });
});

describe('renderTranscript', () => {
  it('renders a markdown transcript with speaker labels and timestamps', () => {
    const markdown = renderTranscript(response, {
      sourceFile: 'charlie-20261215.m4a',
      model: 'scribe_v3',
      generatedAt: new Date('2026-12-15T00:00:00Z'),
    });

    expect(markdown).toContain('# Transcript — charlie-20261215');
    expect(markdown).toContain('- Speakers: 2 (Chihang, Speaker 2)');
    expect(markdown).toContain('[00:00:00] **Chihang**: Hello there');
    expect(markdown).toContain('[00:00:02] **Speaker 2**: Hi[background noise]');
    expect(markdown).toContain('- Transcription model: scribe_v3');
  });
});
