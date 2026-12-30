import type { Database } from 'bun:sqlite';
import type { SourceContext } from './index';

/**
 * The one owner of how a connection's OAuth tokens are kept: saved at connect, and refreshed
 * when due with the rotated pair saved before the new access token is used. Each vendor
 * supplies only its own token request; its errors stay inside that request. A refresh the vendor
 * refused for good (the request throws `SignInRefused`) makes the owner forget both tokens, so
 * later runs stop before calling the vendor until the person connects again; the connection row
 * stays, so the source still shows as connected, with its error, until the person reconnects or
 * disconnects. Disconnecting removes the row and nothing else: every record stored from the source
 * stays, hidden while it is not connected.
 */

/** Refresh an access token this long before it expires. */
const REFRESH_MARGIN_MS = 5 * 60_000;

export type TokenSet = {
  accessToken: string;
  refreshToken: string;
  expiresInS: number;
  vendorUserId?: string | null;
  scope?: string | null;
};

function expiresAt(now: Date, tokens: TokenSet): string {
  return new Date(now.getTime() + tokens.expiresInS * 1000).toISOString();
}

/** Store (or replace) a source's connection with the tokens an approved code returned. */
export function saveConnection(db: Database, source: string, tokens: TokenSet, now: Date): void {
  db.query(
    `INSERT INTO connections (source, connected_at, access_token, refresh_token, expires_at, vendor_user_id, scope)
     VALUES ($source, $connectedAt, $access, $refresh, $expiresAt, $userId, $scope)
     ON CONFLICT (source) DO UPDATE SET connected_at = excluded.connected_at,
       access_token = excluded.access_token, refresh_token = excluded.refresh_token,
       expires_at = excluded.expires_at, vendor_user_id = excluded.vendor_user_id, scope = excluded.scope`,
  ).run({
    source,
    connectedAt: now.toISOString(),
    access: tokens.accessToken,
    refresh: tokens.refreshToken,
    expiresAt: expiresAt(now, tokens),
    userId: tokens.vendorUserId ?? null,
    scope: tokens.scope ?? null,
  });
}

/**
 * Forget a source's connection with its tokens. A sync under way cannot bring it back: a refresh
 * only updates a row that is there.
 */
export function removeConnection(db: Database, source: string): void {
  db.query('DELETE FROM connections WHERE source = ?').run(source);
}

/** Thrown by a refresh request when the vendor will not accept the saved sign-in again. */
export class SignInRefused extends Error {}

/** A source's access token for one sync run. */
export class TokenKeeper {
  private token: string | null = null;

  constructor(
    private readonly ctx: SourceContext,
    private readonly source: string,
    private readonly label: string,
    private readonly refresh: (refreshToken: string) => Promise<TokenSet>,
  ) {}

  /** A usable access token, refreshing it when it is due (or `force`); the new pair is saved before it is returned. */
  async get(force = false): Promise<string> {
    if (this.token && !force) return this.token;
    const row = this.ctx.db
      .query<{ access_token: string | null; refresh_token: string | null; expires_at: string | null }, [string]>(
        'SELECT access_token, refresh_token, expires_at FROM connections WHERE source = ?',
      )
      .get(this.source);
    if (!row?.access_token || !row.refresh_token) throw new Error(`${this.label} has no saved token; connect again`);
    const now = this.ctx.now();
    const due = !row.expires_at || Date.parse(row.expires_at) - REFRESH_MARGIN_MS <= now.getTime();
    if (!force && !due) return (this.token = row.access_token);
    let fresh: TokenSet;
    try {
      fresh = await this.refresh(row.refresh_token);
    } catch (err) {
      if (err instanceof SignInRefused) {
        this.ctx.db.query('UPDATE connections SET access_token = NULL, refresh_token = NULL WHERE source = ?').run(this.source);
      }
      throw err;
    }
    this.ctx.db
      .query('UPDATE connections SET access_token = ?, refresh_token = ?, expires_at = ? WHERE source = ?')
      .run(fresh.accessToken, fresh.refreshToken, expiresAt(now, fresh), this.source);
    return (this.token = fresh.accessToken);
  }
}
