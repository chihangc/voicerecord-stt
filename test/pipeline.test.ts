import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const transcribeMock = vi.fn();
const summarizeMock = vi.fn();
const probeDurationMock = vi.fn();

vi.mock('../src/elevenlabs.js', () => ({
  transcribe: (...args: unknown[]) => transcribeMock(...args),
}));
vi.mock('../src/gemini.js', () => ({
  summarize: (...args: unknown[]) => summarizeMock(...args),
}));
vi.mock('../src/media.js', () => ({
  probeDuration: (...args: unknown[]) => probeDurationMock(...args),
}));

const { processFile, outputPaths, hasExtension, writeAtomic, summarizeTranscriptFile } = await import('../src/pipeline.js');
const { loadProfile } = await import('../src/profile.js');
const { emptyState } = await import('../src/state.js');
const { makeConfig } = await import('./helpers.js');

interface Fixture {
  root: string;
  inputDir: string;
  profilesDir: string;
  sttDir: string;
  summaryDir: string;
  config: ReturnType<typeof makeConfig>;
}

let fixture: Fixture;

function setup(): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'stt-pipeline-'));
  const inputDir = join(root, 'recordings');
  const profilesDir = join(root, 'profiles');
  const sttDir = join(root, 'stt');
  const summaryDir = join(root, 'summary');
  mkdirSync(inputDir);
  mkdirSync(join(profilesDir, 'charlie'), { recursive: true });
  mkdirSync(sttDir);
  mkdirSync(summaryDir);

  writeFileSync(join(profilesDir, 'charlie', 'prompt.txt'), 'Summarize the meeting.');
  writeFileSync(join(profilesDir, 'charlie', 'output-dir-stt.txt'), `${sttDir}\n`);
  writeFileSync(join(profilesDir, 'charlie', 'output-dir-summary.txt'), `${summaryDir}\n`);

  const audio = join(inputDir, 'charlie-20261215.m4a');
  writeFileSync(audio, Buffer.from([0, 1, 2, 3]));

  const config = makeConfig({
    root,
    inputDir,
    profilesDir,
    stateFile: join(root, 'state', 'processed.json'),
    minDurationSeconds: 600,
  });

  return { root, inputDir, profilesDir, sttDir, summaryDir, config };
}

beforeEach(() => {
  fixture = setup();
  transcribeMock.mockReset();
  summarizeMock.mockReset();
  probeDurationMock.mockReset();
  probeDurationMock.mockResolvedValue(1200);
  transcribeMock.mockResolvedValue({
    text: 'hello',
    language_code: 'yue',
    audio_duration_secs: 1200,
    words: [{ text: 'hello', start: 0, end: 0.4, speaker_id: 'speaker_0' }],
  });
  summarizeMock.mockResolvedValue('# Summary\nIt went well.');
});

describe('helpers', () => {
  it('detects supported extensions', () => {
    expect(hasExtension('/x/a.m4a', ['m4a'])).toBe(true);
    expect(hasExtension('/x/a.MP4', ['mp4'])).toBe(true);
    expect(hasExtension('/x/a.txt', ['m4a'])).toBe(false);
  });

  it('derives output paths from the recording name', () => {
    const profile = loadProfile('charlie', fixture.profilesDir);
    const paths = outputPaths(profile, '/recordings/charlie-20261215.m4a');
    expect(paths.transcriptPath).toBe(join(fixture.sttDir, 'charlie-20261215.md'));
    expect(paths.summaryPath).toBe(join(fixture.summaryDir, 'charlie-20261215.md'));
  });

  it('writes files atomically', async () => {
    const target = join(fixture.root, 'out', 'file.md');
    await writeAtomic(target, 'hello\n');
    expect(readFileSync(target, 'utf8')).toBe('hello\n');
    expect(existsSync(`${target}.tmp-${process.pid}-0`)).toBe(false);
  });
});

describe('processFile', () => {
  it('writes a transcript and a summary for a long recording', async () => {
    const outcome = await processFile(
      join(fixture.inputDir, 'charlie-20261215.m4a'),
      fixture.config,
      emptyState(),
    );

    expect(outcome.status).toBe('processed');
    const transcript = readFileSync(join(fixture.sttDir, 'charlie-20261215.md'), 'utf8');
    const summary = readFileSync(join(fixture.summaryDir, 'charlie-20261215.md'), 'utf8');
    expect(transcript).toContain('**Speaker 1**');
    expect(summary).toBe('# Summary\nIt went well.\n');

    const geminiInput = summarizeMock.mock.calls[0]?.[0] as string;
    expect(geminiInput.startsWith('Summarize the meeting.')).toBe(true);
    expect(geminiInput).toContain('hello');
  });

  it('skips recordings that are not longer than the minimum duration', async () => {
    probeDurationMock.mockResolvedValue(300);
    const outcome = await processFile(
      join(fixture.inputDir, 'charlie-20261215.m4a'),
      fixture.config,
      emptyState(),
    );
    expect(outcome.status).toBe('skipped');
    expect(transcribeMock).not.toHaveBeenCalled();
  });

  it('skips recordings without a matching profile', async () => {
    writeFileSync(join(fixture.inputDir, 'dave-20261215.m4a'), Buffer.from([0, 1]));
    const outcome = await processFile(
      join(fixture.inputDir, 'dave-20261215.m4a'),
      fixture.config,
      emptyState(),
    );
    expect(outcome.status).toBe('skipped');
    expect(transcribeMock).not.toHaveBeenCalled();
  });

  it('does not reprocess a recording whose summary already exists', async () => {
    writeFileSync(join(fixture.summaryDir, 'charlie-20261215.md'), 'old summary');
    const outcome = await processFile(
      join(fixture.inputDir, 'charlie-20261215.m4a'),
      fixture.config,
      emptyState(),
    );
    expect(outcome.status).toBe('skipped');
    expect(transcribeMock).not.toHaveBeenCalled();
  });
});

describe('summarizeTranscriptFile', () => {
  it('summarises an existing transcript without transcribing again', async () => {
    const transcriptPath = join(fixture.sttDir, 'charlie-20261215.md');
    writeFileSync(transcriptPath, '# Transcript — charlie-20261215\n\n[00:00:00] **Speaker 1**: hello\n');

    const outcome = await summarizeTranscriptFile(transcriptPath, fixture.config);

    expect(outcome.status).toBe('processed');
    expect(transcribeMock).not.toHaveBeenCalled();
    const summary = readFileSync(join(fixture.summaryDir, 'charlie-20261215.md'), 'utf8');
    expect(summary).toBe('# Summary\nIt went well.\n');

    const geminiInput = summarizeMock.mock.calls[0]?.[0] as string;
    expect(geminiInput.startsWith('Summarize the meeting.')).toBe(true);
    expect(geminiInput).toContain('**Speaker 1**');
  });

  it('does not overwrite an existing summary unless forced', async () => {
    const transcriptPath = join(fixture.sttDir, 'charlie-20261215.md');
    writeFileSync(transcriptPath, 'transcript');
    writeFileSync(join(fixture.summaryDir, 'charlie-20261215.md'), 'old summary');

    const skipped = await summarizeTranscriptFile(transcriptPath, fixture.config);
    expect(skipped.status).toBe('skipped');
    expect(summarizeMock).not.toHaveBeenCalled();

    const forced = await summarizeTranscriptFile(transcriptPath, fixture.config, { force: true });
    expect(forced.status).toBe('processed');
    expect(summarizeMock).toHaveBeenCalled();
  });
});
