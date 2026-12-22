import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';

export interface ProfileOverrides {
  sttModel?: string;
  languageCode?: string;
  minDurationSeconds?: number;
  geminiModel?: string;
}

export interface Profile {
  name: string;
  dir: string;
  prompt: string;
  sttOutputDir: string;
  summaryOutputDir: string;
  overrides: ProfileOverrides;
}

export class ProfileError extends Error {}

/**
 * The profile key of a recording is the part of the file name before the first dash.
 *   charlie-20261215.m4a -> charlie
 *   charlie.m4a          -> charlie
 */
export function profileKeyFromFileName(fileName: string): string {
  const base = basename(fileName, extname(fileName));
  const dash = base.indexOf('-');
  return (dash > 0 ? base.slice(0, dash) : base).trim();
}

/** Output file name: the incoming recording name without its audio extension. */
export function outputBaseName(fileName: string): string {
  return basename(fileName, extname(fileName));
}

function readTrimmed(file: string): string {
  if (!existsSync(file)) throw new ProfileError(`Profile file is missing: ${file}`);
  return readFileSync(file, 'utf8').trim();
}

export function loadProfile(name: string, profilesDir: string): Profile {
  const dir = join(profilesDir, name);
  if (!existsSync(dir)) throw new ProfileError(`Profile directory not found: ${dir}`);

  const prompt = readTrimmed(join(dir, 'prompt.txt'));
  const sttOutputDir = readTrimmed(join(dir, 'output-dir-stt.txt'));
  const summaryOutputDir = readTrimmed(join(dir, 'output-dir-summary.txt'));
  if (!sttOutputDir || !summaryOutputDir) {
    throw new ProfileError(`Profile ${name} must define output-dir-stt.txt and output-dir-summary.txt`);
  }

  let overrides: ProfileOverrides = {};
  const overrideFile = join(dir, 'profile.json');
  if (existsSync(overrideFile)) {
    try {
      overrides = JSON.parse(readFileSync(overrideFile, 'utf8')) as ProfileOverrides;
    } catch (error) {
      throw new ProfileError(`Invalid profile.json in ${dir}: ${(error as Error).message}`);
    }
  }

  return {
    name,
    dir,
    prompt,
    sttOutputDir: resolve(sttOutputDir),
    summaryOutputDir: resolve(summaryOutputDir),
    overrides,
  };
}

/** Find the profile matching a recording, case-insensitively. Returns null when unknown. */
export function findProfileForFile(filePath: string, profilesDir: string): Profile | null {
  if (!existsSync(profilesDir)) return null;
  const key = profileKeyFromFileName(filePath).toLowerCase();
  if (!key) return null;

  const entries = readdirSync(profilesDir, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  const match = entries.find((entry) => entry.name.toLowerCase() === key);
  if (!match) return null;
  return loadProfile(match.name, profilesDir);
}
