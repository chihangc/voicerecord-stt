#!/usr/bin/env node
import { readdir, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadProjectEnv } from './env.js';
import { loadConfig, ConfigError } from './config.js';
import { log, setLogLevel } from './logger.js';
import { loadState, saveState } from './state.js';
import { hasExtension, processFile, summarizeTranscriptFile } from './pipeline.js';
import { startWatcher } from './watcher.js';
import { maskSecret } from './secrets.js';
import { describeProxy } from './proxy.js';
import { summarize } from './gemini.js';

const VERSION = '0.1.0';

function usage(): string {
  return `voicerecord-stt ${VERSION}

Usage:
  voicerecord-stt daemon            Watch INPUT_DIR and process new recordings (default)
  voicerecord-stt process <path>     Process a single recording or a directory of recordings
  voicerecord-stt summarize <md>     Summarise an existing transcript (no re-transcription)
  voicerecord-stt check              Validate configuration and print a summary
  voicerecord-stt probe              Send a tiny test request to Gemini (checks proxy access)
  voicerecord-stt version            Print the version
`;
}

async function listRecordings(dir: string, extensions: string[]): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) continue;
    if (hasExtension(full, extensions)) files.push(full);
  }
  return files.sort();
}

async function main(): Promise<number> {
  const [command = 'daemon', ...args] = process.argv.slice(2);

  if (command === 'version' || command === '--version' || command === '-v') {
    console.log(VERSION);
    return 0;
  }
  if (command === 'help' || command === '--help' || command === '-h') {
    console.log(usage());
    return 0;
  }

  loadProjectEnv();

  let config;
  try {
    config = loadConfig(process.cwd());
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`Configuration error: ${error.message}`);
      console.error('See .env.example for the expected variables.');
      return 2;
    }
    throw error;
  }
  setLogLevel(config.logLevel);

  if (command === 'check') {
    console.log(`input dir        : ${config.inputDir}`);
    console.log(`profiles dir     : ${config.profilesDir}`);
    console.log(`state file       : ${config.stateFile}`);
    console.log(`min duration     : ${config.minDurationSeconds}s`);
    console.log(`stt model        : ${config.stt.model} (diarize=${config.stt.diarize}, lang=${config.stt.languageCode})`);
    console.log(`elevenlabs key   : ${maskSecret(config.stt.apiKey)}`);
    console.log(`gemini model     : ${config.gemini.model} (mode=${config.gemini.mode})`);
    console.log(`gemini key       : ${maskSecret(config.gemini.apiKey)}`);
    console.log(`gemini proxy     : ${describeProxy(config.gemini.proxyUrl)}`);
    console.log(`elevenlabs proxy : ${describeProxy(config.stt.proxyUrl)}`);
    return 0;
  }

  if (command === 'probe') {
    console.log(`gemini proxy     : ${describeProxy(config.gemini.proxyUrl)}`);
    try {
      const output = await summarize('Reply with the single word: OK', config);
      console.log(`Gemini reachable: ${output.slice(0, 200)}`);
      return 0;
    } catch (error) {
      console.error(`Gemini probe failed: ${(error as Error).message}`);
      return 1;
    }
  }

  if (command === 'summarize') {
    const target = args[0];
    if (!target) {
      console.error('summarize requires the path of a transcript markdown file');
      return 2;
    }
    const force = args.includes('--force');
    try {
      const outcome = await summarizeTranscriptFile(resolve(target), config, { force });
      console.log(
        outcome.status === 'processed'
          ? `Summary written: ${outcome.summaryPath}`
          : `Skipped: ${outcome.reason}`,
      );
      return outcome.status === 'processed' ? 0 : 0;
    } catch (error) {
      console.error(`Failed to summarise: ${(error as Error).message}`);
      return 1;
    }
  }

  if (command === 'process') {
    const target = args[0];
    if (!target) {
      console.error('process requires a path (file or directory)');
      return 2;
    }
    const state = loadState(config.stateFile);
    const targetStat = await stat(target);
    const files = targetStat.isDirectory()
      ? await listRecordings(target, config.audioExtensions)
      : [resolve(target)];

    let failures = 0;
    for (const file of files) {
      try {
        const outcome = await processFile(file, config, state);
        log.info('Done', { file, status: outcome.status });
      } catch (error) {
        failures += 1;
        log.error('Failed to process recording', { file, error: (error as Error).message });
      }
    }
    saveState(config.stateFile, state);
    return failures === 0 ? 0 : 1;
  }

  if (command === 'daemon') {
    const watcher = await startWatcher(config);
    const shutdown = async (signal: string) => {
      log.info('Shutting down', { signal });
      await watcher.close();
      process.exit(0);
    };
    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
    return new Promise<number>(() => {
      /* keep running */
    });
  }

  console.error(`Unknown command: ${command}`);
  console.log(usage());
  return 2;
}

main()
  .then((code) => {
    if (code !== 0) process.exit(code);
  })
  .catch((error) => {
    log.error('Fatal error', { error: (error as Error).message });
    process.exit(1);
  });
