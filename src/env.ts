/**
 * Minimal `.env` loader (no external dependency).
 *
 * Rules:
 *  - Lines are `KEY=VALUE`; `#` starts a comment when it is the first non-space char.
 *  - Values may be wrapped in single or double quotes; quotes are stripped.
 *  - `export KEY=VALUE` is accepted.
 *  - Real environment variables always win: an existing `process.env` entry is never overwritten.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export function parseEnv(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const withoutExport = line.startsWith('export ') ? line.slice('export '.length).trim() : line;
    const eq = withoutExport.indexOf('=');
    if (eq <= 0) continue;
    const key = withoutExport.slice(0, eq).trim();
    let value = withoutExport.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    } else {
      // strip trailing inline comment for unquoted values
      const hash = value.indexOf(' #');
      if (hash >= 0) value = value.slice(0, hash).trim();
    }
    out[key] = value;
  }
  return out;
}

export function loadEnvFile(path: string, override = false): Record<string, string> {
  let content: string;
  try {
    content = readFileSync(path, 'utf8');
  } catch {
    return {};
  }
  const parsed = parseEnv(content);
  for (const [key, value] of Object.entries(parsed)) {
    if (override || process.env[key] === undefined) process.env[key] = value;
  }
  return parsed;
}

export function loadProjectEnv(root = process.cwd()): void {
  loadEnvFile(resolve(root, '.env'));
}
