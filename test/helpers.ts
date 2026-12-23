import type { Config } from '../src/config.js';

export function makeConfig(overrides: Partial<Config> = {}): Config {
  const base: Config = {
    root: '/tmp',
    inputDir: '/tmp/recordings',
    profilesDir: '/tmp/profiles',
    stateFile: '/tmp/state/processed.json',
    minDurationSeconds: 600,
    maxDurationSeconds: 10_800,
    stableSeconds: 10,
    audioExtensions: ['m4a', 'mp3'],
    logLevel: 'info',
    stt: {
      apiKeyFile: '/tmp/elevenlabs.secret',
      apiKey: 'test-elevenlabs-key',
      model: 'scribe_v3',
      languageCode: 'yue',
      diarize: true,
      numSpeakers: null,
      diarizationThreshold: null,
      inferSpeakerNames: true,
      tagAudioEvents: true,
      timeoutMs: 1000,
      maxRetries: 2,
    },
    gemini: {
      apiKeyFile: '/tmp/gemini.secret',
      apiKey: 'test-gemini-key',
      model: 'gemini-3.8-flash',
      fallbackModels: [],
      mode: 'ai-studio',
      projectId: '678608930295',
      location: 'global',
      baseUrl: 'https://generativelanguage.googleapis.com',
      vertexBaseUrl: 'https://aiplatform.googleapis.com',
      temperature: 0.2,
      maxOutputTokens: 8192,
      timeoutMs: 1000,
      maxRetries: 2,
      proxyUrl: null,
    },
  };
  return { ...base, ...overrides };
}
