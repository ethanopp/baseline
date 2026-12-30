import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../db';
import type { SourceContext } from './index';
import { removeConnection, SignInRefused, saveConnection, TokenKeeper } from './tokens';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-06-15T12:00:00Z');

function connected(expiresInS: number): SourceContext {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-tokens-'));
  dirs.push(dir);
  const ctx: SourceContext = { db: openDb(dir), env: {}, fetch, now: () => NOW, sleep: async () => {} };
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

  test('a refused refresh forgets both tokens, so the next run asks the vendor nothing', async () => {
    const ctx = connected(60);
    let refreshes = 0;
    const refuse = async () => {
      refreshes++;
      throw new SignInRefused('Oura no longer accepts the saved sign-in; reconnect');
    };
    await expect(new TokenKeeper(ctx, 'oura', 'Oura', refuse).get(true)).rejects.toThrow('reconnect');
    expect(ctx.db.query('SELECT source, access_token, refresh_token FROM connections').get()).toEqual({
      source: 'oura',
      access_token: null,
      refresh_token: null,
    });
    await expect(new TokenKeeper(ctx, 'oura', 'Oura', refuse).get(true)).rejects.toThrow('Oura has no saved token; connect again');
    expect(refreshes).toBe(1);
  });

  test('a refresh that ends after a disconnect does not connect the source again', async () => {
    const ctx = connected(60);
    await new TokenKeeper(ctx, 'oura', 'Oura', async () => {
      removeConnection(ctx.db, 'oura');
      return { accessToken: 'a2', refreshToken: 'r2', expiresInS: 60 };
    }).get(true);
    expect(saved(ctx)).toBeNull();
  });
});

test("removing one source's connection leaves another's", () => {
  const { db } = connected(60);
  saveConnection(db, 'withings', { accessToken: 'a2', refreshToken: 'r2', expiresInS: 60 }, NOW);
  removeConnection(db, 'oura');
  expect(db.query('SELECT source, access_token FROM connections').all()).toEqual([{ source: 'withings', access_token: 'a2' }]);
});
