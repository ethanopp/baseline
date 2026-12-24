import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../db';
import type { SourceContext } from './index';
import { TokenKeeper, saveConnection } from './tokens';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-06-15T12:00:00Z');

function connected(expiresInS: number): SourceContext {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-tokens-'));
  dirs.push(dir);
  const ctx: SourceContext = { db: openDb(dir), env: {}, fetch, now: () => NOW };
  saveConnection(ctx.db, 'oura', { accessToken: 'a1', refreshToken: 'r1', expiresInS }, NOW);
  return ctx;
}
const saved = (ctx: SourceContext) => ctx.db.query('SELECT access_token, refresh_token, expires_at FROM connections').get();

describe('TokenKeeper', () => {
  test('a refresh that throws leaves the saved row as it was', async () => {
    const ctx = connected(60);
    const before = saved(ctx);
    const keeper = new TokenKeeper(ctx, 'oura', 'Oura', async () => {
      throw new Error('Oura rejected the saved token; connect again');
    });
    await expect(keeper.get(true)).rejects.toThrow('connect again');
    expect(saved(ctx)).toEqual(before);
  });
});
