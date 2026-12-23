import { resolve } from 'node:path';
import type { LogLevel } from './logger.js';
import { readSecretFile } from './secrets.js';
import { parseProxyUrl } from './proxy.js';

export type GeminiApiMode = 'ai-studio' | 'vertex';

export interface Config {
  root: string;
  inputDir: string;
  profilesDir: string;
  stateFile: string;
  minDurationSeconds: number;
  maxDurationSeconds: number;
  stableSeconds: number;
  audioExtensions: string[];
  logLevel: LogLevel;
  stt: {
    apiKeyFile: string;
    apiKey: string;
    model: string;
    languageCode: string;
    diarize: boolean;
    numSpeakers: number | null;
    diarizationThreshold: number | null;
    inferSpeakerNames: boolean;
    tagAudioEvents: boolean;
    timeoutMs: number;
    maxRetries: number;
    proxyUrl: string | null;
  };
  gemini: {
    apiKeyFile: string;
    apiKey: string;
    model: string;
    fallbackModels: string[];
    mode: GeminiApiMode;
    projectId: string;
    location: string;
    baseUrl: string;
    vertexBaseUrl: string;
    temperature: number;
    maxOutputTokens: number;
    timeoutMs: number;
    maxRetries: number;
    proxyUrl: string | null;
  };
}

export class ConfigError extends Error {}

function env(name: string): string | undefined {
  const value = process.env[name];
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function str(name: string, fallback: string): string {
  return env(name) ?? fallback;
}

function num(name: string, fallback: number): number {
  const raw = env(name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new ConfigError(`${name} must be a number, got "${raw}"`);
  return value;
}

function optionalNum(name: string): number | null {
  const raw = env(name);
  if (raw === undefined) return null;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new ConfigError(`${name} must be a number, got "${raw}"`);
  return value;
}

function bool(name: string, fallback: boolean): boolean {
  const raw = env(name);
  if (raw === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase());
}

function list(name: string, fallback: string[]): string[] {
  const raw = env(name);
  if (raw === undefined) return fallback;
  return raw
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

/** Comma separated list, case preserved (model names are case sensitive). */
function stringList(name: string, fallback: string[]): string[] {
  const raw = env(name);
  if (raw === undefined) return fallback;
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function loadConfig(root = process.cwd()): Config {
  const resolvePath = (p: string) => (p.startsWith('/') ? p : resolve(root, p));

  const inputDirRaw = env('INPUT_DIR');
  if (!inputDirRaw) {
    throw new ConfigError('INPUT_DIR is required (set it in .env or the environment)');
  }

  const sttKeyFile = resolvePath(str('ELEVENLABS_API_KEY_FILE', '.secret/elevenlabs.secret'));
  const geminiKeyFile = resolvePath(str('GEMINI_API_KEY_FILE', '.secret/gemini.secret'));

  const mode = str('GEMINI_API_MODE', 'ai-studio').toLowerCase();
  if (mode !== 'ai-studio' && mode !== 'vertex') {
    throw new ConfigError(`GEMINI_API_MODE must be "ai-studio" or "vertex", got "${mode}"`);
  }

  const proxy = env('GEMINI_PROXY') ?? env('HTTPS_PROXY') ?? env('HTTP_PROXY');
  const sttProxy = env('ELEVENLABS_PROXY');
  // Fail fast on a malformed proxy URL instead of at the first API call.
  if (proxy) parseProxyUrl(proxy);
  if (sttProxy) parseProxyUrl(sttProxy);

  return {
    root,
    inputDir: resolvePath(inputDirRaw),
    profilesDir: resolvePath(str('PROFILES_DIR', 'profiles')),
    stateFile: resolvePath(str('STATE_FILE', '.state/processed.json')),
    minDurationSeconds: num('MIN_DURATION_SECONDS', 600),
    maxDurationSeconds: num('MAX_DURATION_SECONDS', 10_800),
    stableSeconds: num('STABLE_SECONDS', 10),
    audioExtensions: list('AUDIO_EXTENSIONS', ['m4a', 'mp3', 'wav', 'mov', 'webm', 'flac']),
    logLevel: str('LOG_LEVEL', 'info') as LogLevel,
    stt: {
      apiKeyFile: sttKeyFile,
      apiKey: readSecretFile(sttKeyFile),
      model: str('STT_MODEL', 'scribe_v3'),
      languageCode: str('STT_LANGUAGE_CODE', 'yue'),
      diarize: bool('STT_DIARIZE', true),
      numSpeakers: optionalNum('STT_NUM_SPEAKERS'),
      diarizationThreshold: optionalNum('STT_DIARIZATION_THRESHOLD'),
      inferSpeakerNames: bool('STT_INFER_SPEAKER_NAMES', true),
      tagAudioEvents: bool('STT_TAG_AUDIO_EVENTS', true),
      timeoutMs: num('STT_TIMEOUT_MS', 900_000),
      maxRetries: num('STT_MAX_RETRIES', 3),
      proxyUrl: sttProxy ?? null,
    },
    gemini: {
      apiKeyFile: geminiKeyFile,
      apiKey: readSecretFile(geminiKeyFile),
      model: str('GEMINI_MODEL', 'gemini-3.8-flash'),
      fallbackModels: stringList('GEMINI_FALLBACK_MODELS', []),
      mode: mode as GeminiApiMode,
      projectId: str('GEMINI_PROJECT_ID', ''),
      location: str('GEMINI_LOCATION', 'global'),
      baseUrl: str('GEMINI_BASE_URL', 'https://generativelanguage.googleapis.com').replace(/\/$/, ''),
      vertexBaseUrl: str('GEMINI_VERTEX_BASE_URL', 'https://aiplatform.googleapis.com').replace(
        /\/$/,
        '',
      ),
      temperature: num('GEMINI_TEMPERATURE', 0.2),
      maxOutputTokens: num('GEMINI_MAX_OUTPUT_TOKENS', 8192),
      timeoutMs: num('GEMINI_TIMEOUT_MS', 300_000),
      maxRetries: num('GEMINI_MAX_RETRIES', 3),
      proxyUrl: proxy ?? null,
    },
  };
}
