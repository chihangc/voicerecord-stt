import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface ProcessedEntry {
  path: string;
  size: number;
  mtimeMs: number;
  transcript?: string;
  summary?: string;
  processedAt: string;
}

export interface StateFile {
  version: number;
  entries: Record<string, ProcessedEntry>;
}

export function emptyState(): StateFile {
  return { version: 1, entries: {} };
}

export function loadState(path: string): StateFile {
  if (!existsSync(path)) return emptyState();
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as StateFile;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.entries !== 'object') return emptyState();
    return { version: parsed.version ?? 1, entries: parsed.entries ?? {} };
  } catch {
    return emptyState();
  }
}

export function saveState(path: string, state: StateFile): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

export function markProcessed(path: string, state: StateFile, entry: ProcessedEntry): void {
  state.entries[path] = entry;
}
