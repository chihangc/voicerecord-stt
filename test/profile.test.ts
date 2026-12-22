import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  findProfileForFile,
  loadProfile,
  outputBaseName,
  profileKeyFromFileName,
} from '../src/profile.js';

function makeProfilesDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'stt-profiles-'));
  const dir = join(root, 'charlie');
  mkdirSync(dir);
  writeFileSync(join(dir, 'prompt.txt'), 'Summarize the meeting.\n');
  writeFileSync(join(dir, 'output-dir-stt.txt'), '/tmp/charlie-stt/\n');
  writeFileSync(join(dir, 'output-dir-summary.txt'), '/tmp/charlie-summary/\n');
  return root;
}

describe('profileKeyFromFileName', () => {
  it('takes the part before the first dash', () => {
    expect(profileKeyFromFileName('charlie-20261215.m4a')).toBe('charlie');
    expect(profileKeyFromFileName('charlie-2026-12-15.m4a')).toBe('charlie');
  });

  it('falls back to the whole base name when there is no dash', () => {
    expect(profileKeyFromFileName('charlie.m4a')).toBe('charlie');
  });

  it('ignores the directory part', () => {
    expect(profileKeyFromFileName('/recordings/charlie-20261215.m4a')).toBe('charlie');
  });
});

describe('outputBaseName', () => {
  it('drops the audio extension only', () => {
    expect(outputBaseName('charlie-20261215.m4a')).toBe('charlie-20261215');
    expect(outputBaseName('/x/y/charlie.m4a')).toBe('charlie');
  });
});

describe('findProfileForFile', () => {
  it('matches a profile case-insensitively', () => {
    const profilesDir = makeProfilesDir();
    const profile = findProfileForFile('/recordings/Charlie-20261215.m4a', profilesDir);
    expect(profile?.name).toBe('charlie');
    expect(profile?.prompt).toBe('Summarize the meeting.');
    expect(profile?.sttOutputDir).toBe('/tmp/charlie-stt');
    expect(profile?.summaryOutputDir).toBe('/tmp/charlie-summary');
  });

  it('returns null when no profile matches', () => {
    const profilesDir = makeProfilesDir();
    expect(findProfileForFile('/recordings/dave-20261215.m4a', profilesDir)).toBeNull();
  });

  it('reads optional profile.json overrides', () => {
    const profilesDir = makeProfilesDir();
    writeFileSync(
      join(profilesDir, 'charlie', 'profile.json'),
      JSON.stringify({ languageCode: 'zh', minDurationSeconds: 300 }),
    );
    const profile = loadProfile('charlie', profilesDir);
    expect(profile.overrides).toEqual({ languageCode: 'zh', minDurationSeconds: 300 });
  });
});
