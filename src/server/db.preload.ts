// Test-only (bunfig.toml [test] preload): tests don't wait for the disk to sync each write.
// The app's own database keeps SQLite's default (FULL); db.test.ts checks both.
import { mock } from 'bun:test';
import * as sqlite from 'bun:sqlite';

const Original = sqlite.Database;
class TestDatabase extends Original {
  constructor(...args: ConstructorParameters<typeof Original>) {
    super(...args);
    this.run('PRAGMA synchronous = OFF');
  }
}
mock.module('bun:sqlite', () => ({ ...sqlite, Database: TestDatabase, default: TestDatabase }));
