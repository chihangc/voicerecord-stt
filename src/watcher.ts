import { watch, type FSWatcher } from 'chokidar';
import { log } from './logger.js';
import { loadState, saveState, type StateFile } from './state.js';
import { processFile } from './pipeline.js';
import type { Config } from './config.js';

/**
 * Watch the input folder and process every new recording.
 *
 * Files are handled one at a time (sequential queue) to keep API usage predictable
 * and to avoid racing the "file is still being synced" window.
 */
export async function startWatcher(config: Config): Promise<FSWatcher> {
  const state: StateFile = loadState(config.stateFile);
  let queue: Promise<void> = Promise.resolve();

  const enqueue = (filePath: string) => {
    queue = queue
      .then(async () => {
        try {
          const outcome = await processFile(filePath, config, state);
          if (outcome.status === 'processed') {
            log.info('Recording processed', { file: filePath });
          }
        } catch (error) {
          log.error('Failed to process recording', {
            file: filePath,
            error: (error as Error).message,
          });
          saveState(config.stateFile, state);
        }
      })
      .catch((error) => {
        log.error('Unexpected watcher error', { error: (error as Error).message });
      });
  };

  log.info('Watching for new recordings', {
    inputDir: config.inputDir,
    minDurationSeconds: config.minDurationSeconds,
    stableSeconds: config.stableSeconds,
  });

  const watcher = watch(config.inputDir, {
    ignoreInitial: false,
    depth: 2,
    awaitWriteFinish: {
      stabilityThreshold: Math.max(1, config.stableSeconds) * 1000,
      pollInterval: 500,
    },
  });

  watcher.on('add', (filePath) => enqueue(filePath));
  watcher.on('error', (error) => log.error('Watcher error', { error: String(error) }));

  return watcher;
}
