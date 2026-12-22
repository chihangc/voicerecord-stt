import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/env.js';

describe('parseEnv', () => {
  it('parses simple key/value pairs', () => {
    const parsed = parseEnv('A=1\nB=two\n');
    expect(parsed).toEqual({ A: '1', B: 'two' });
  });

  it('ignores comments and blank lines', () => {
    const parsed = parseEnv('# comment\n\nA=1\n');
    expect(parsed).toEqual({ A: '1' });
  });

  it('strips surrounding quotes', () => {
    const parsed = parseEnv('A="hello world"\nB=\'raw value\'\n');
    expect(parsed).toEqual({ A: 'hello world', B: 'raw value' });
  });

  it('supports the export prefix', () => {
    expect(parseEnv('export A=1').A).toBe('1');
  });

  it('keeps inline comments out of unquoted values', () => {
    expect(parseEnv('A=value # note').A).toBe('value');
  });

  it('keeps empty values so they can override defaults', () => {
    expect(parseEnv('A=').A).toBe('');
  });
});
