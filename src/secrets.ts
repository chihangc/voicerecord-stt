import { existsSync, readFileSync } from 'node:fs';

export class SecretError extends Error {}

/**
 * Read a secret file. Supported layouts:
 *   - raw key on the first non-empty line
 *   - `KEY=value` (the value of the *first* `=` wins, everything after it is kept)
 */
export function readSecretFile(path: string): string {
  if (!existsSync(path)) {
    throw new SecretError(`Secret file not found: ${path}`);
  }
  const content = readFileSync(path, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    const value = eq >= 0 ? line.slice(eq + 1).trim() : line;
    if (!value) throw new SecretError(`Secret file is empty: ${path}`);
    return value.replace(/^['"]|['"]$/g, '');
  }
  throw new SecretError(`Secret file contains no value: ${path}`);
}

/** Mask a secret so it can safely appear in logs / error messages. */
export function maskSecret(secret: string): string {
  if (!secret) return '<empty>';
  if (secret.length <= 8) return '*'.repeat(secret.length);
  return `${secret.slice(0, 4)}${'*'.repeat(Math.min(secret.length - 8, 12))}${secret.slice(-4)}`;
}
