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
  test('a token that is not due is used as saved, without a refresh', async () => {
    const ctx = connected(3600);
    const keeper = new TokenKeeper(ctx, 'oura', 'Oura', async () => {
      throw new Error('refreshed');
    });
    expect(await keeper.get()).toBe('a1');
  });

  test('a due token is refreshed and the rotated pair saved before get resolves', async () => {
    const ctx = connected(60);
    const keeper = new TokenKeeper(ctx, 'oura', 'Oura', async (refreshToken) => {
      expect(refreshToken).toBe('r1');
      return { accessToken: 'a2', refreshToken: 'r2', expiresInS: 3600 };
    });
    expect(await keeper.get()).toBe('a2');
    expect(saved(ctx)).toEqual({ access_token: 'a2', refresh_token: 'r2', expires_at: '2026-06-15T13:00:00.000Z' });
  });

  test('a refresh that throws leaves the saved row as it was', async () => {
    const ctx = connected(60);
    const before = saved(ctx);
    const keeper = new TokenKeeper(ctx, 'oura', 'Oura', async () => {
      throw new Error('Oura rejected the saved token; connect again');
    });
    await expect(keeper.get(true)).rejects.toThrow('connect again');
    expect(saved(ctx)).toEqual(before);
  });

  test('a source with no saved token says to connect again', async () => {
    const ctx = connected(3600);
    ctx.db.run('DELETE FROM connections');
    const keeper = new TokenKeeper(ctx, 'oura', 'Oura', async () => ({ accessToken: '', refreshToken: '', expiresInS: 0 }));
    await expect(keeper.get()).rejects.toThrow('Oura has no saved token; connect again');
  });
});
