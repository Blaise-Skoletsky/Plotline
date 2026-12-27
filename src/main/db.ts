import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readSync, renameSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import Sqlite from 'better-sqlite3-multiple-ciphers'
import { APP_NAME } from '@shared/brand'
import { BUILTIN_CATEGORIES } from './categories'

/** Each entry moves the schema up one version. Never edit a shipped entry, add a new one. */
const MIGRATIONS = [
  `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;

  CREATE TABLE connections (
    id TEXT PRIMARY KEY,
    item_id TEXT UNIQUE,
    institution TEXT NOT NULL,
    /** Encrypted. Null for the made-up banks in the demo. */
    access_token BLOB,
    cursor TEXT,
    status TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'needs_login', 'error')),
    error TEXT,
    last_synced_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE accounts (
    id TEXT PRIMARY KEY,
    connection_id TEXT REFERENCES connections(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    user_name TEXT,
    official_name TEXT,
    institution TEXT,
    mask TEXT,
    kind TEXT NOT NULL,
    subtype TEXT NOT NULL,
    balance INTEGER NOT NULL,
    available INTEGER,
    credit_limit INTEGER,
    hidden INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE snapshots (
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    balance INTEGER NOT NULL,
    PRIMARY KEY (account_id, date)
  ) WITHOUT ROWID;

  CREATE TABLE categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category_group TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('income', 'expense', 'transfer')),
    emoji TEXT NOT NULL,
    builtin INTEGER NOT NULL,
    position INTEGER NOT NULL
  );

  /** What the bank said, what the owner said, and the result of combining them sit in separate columns. */
  CREATE TABLE transactions (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    bank_id TEXT UNIQUE,
    date TEXT NOT NULL,
    amount INTEGER NOT NULL,
    pending INTEGER NOT NULL DEFAULT 0,
    original_name TEXT NOT NULL,
    bank_merchant TEXT NOT NULL,
    bank_primary TEXT,
    bank_detailed TEXT,
    user_category TEXT REFERENCES categories(id),
    user_merchant TEXT,
    user_excluded INTEGER,
    user_tags TEXT,
    notes TEXT NOT NULL DEFAULT '',
    reviewed INTEGER NOT NULL DEFAULT 0,
    merchant TEXT NOT NULL DEFAULT '',
    category_id TEXT NOT NULL DEFAULT 'uncategorized' REFERENCES categories(id),
    category_source TEXT NOT NULL DEFAULT 'plaid',
    excluded INTEGER NOT NULL DEFAULT 0,
    tags TEXT NOT NULL DEFAULT '[]',
    recurring_id TEXT,
    split_parent_id TEXT REFERENCES transactions(id) ON DELETE CASCADE,
    is_split INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX transactions_date ON transactions (date);
  CREATE INDEX transactions_account ON transactions (account_id, date);
  CREATE INDEX transactions_category ON transactions (category_id, date);
  CREATE INDEX transactions_parent ON transactions (split_parent_id);
  CREATE INDEX transactions_recurring ON transactions (recurring_id);

  /** The rows that count as income or spending. */
  CREATE VIEW counted AS
    SELECT t.*, c.kind AS category_kind
    FROM transactions t
    JOIN categories c ON c.id = t.category_id
    JOIN accounts a ON a.id = t.account_id
    WHERE t.is_split = 0 AND t.excluded = 0 AND a.hidden = 0 AND c.kind <> 'transfer';

  CREATE TABLE rules (
    id TEXT PRIMARY KEY,
    priority INTEGER NOT NULL,
    conditions TEXT NOT NULL,
    actions TEXT NOT NULL
  );

  CREATE TABLE recurring (id TEXT PRIMARY KEY, body TEXT NOT NULL) WITHOUT ROWID;
  /** Kept apart from what was detected, so detection can be redone at any time. */
  CREATE TABLE recurring_choices (id TEXT PRIMARY KEY, status TEXT, cadence TEXT) WITHOUT ROWID;

  /** The amount in force from start until the next row for the same category and period. */
  CREATE TABLE budgets (
    category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    period TEXT NOT NULL CHECK (period IN ('month', 'week')),
    start TEXT NOT NULL,
    amount INTEGER NOT NULL,
    rolls_over INTEGER NOT NULL,
    PRIMARY KEY (category_id, period, start)
  ) WITHOUT ROWID;

  CREATE TABLE goals (id TEXT PRIMARY KEY, position INTEGER NOT NULL, body TEXT NOT NULL);
  CREATE TABLE plans (id TEXT PRIMARY KEY, position INTEGER NOT NULL, body TEXT NOT NULL);

  CREATE TABLE securities (
    id TEXT PRIMARY KEY,
    ticker TEXT,
    name TEXT NOT NULL,
    asset_class TEXT NOT NULL
  );
  CREATE TABLE prices (
    security_id TEXT NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    price REAL NOT NULL,
    PRIMARY KEY (security_id, date)
  ) WITHOUT ROWID;
  CREATE TABLE holdings (
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    security_id TEXT NOT NULL REFERENCES securities(id),
    quantity REAL NOT NULL,
    price REAL NOT NULL,
    value INTEGER NOT NULL,
    cost_basis INTEGER,
    PRIMARY KEY (account_id, security_id)
  ) WITHOUT ROWID;
  /** quantity is signed: shares in are positive, shares out are negative. */
  CREATE TABLE activity (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    security_id TEXT REFERENCES securities(id),
    date TEXT NOT NULL,
    type TEXT NOT NULL,
    name TEXT NOT NULL,
    quantity REAL NOT NULL,
    amount INTEGER NOT NULL
  );
  CREATE INDEX activity_account ON activity (account_id, date);

  CREATE TABLE liabilities (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    apr REAL,
    minimum_payment INTEGER,
    next_due_date TEXT,
    is_overdue INTEGER NOT NULL,
    original_principal INTEGER,
    ytd_interest INTEGER
  );
  /** The last year-to-date figure seen in each year, so a past tax year keeps its number. */
  CREATE TABLE yearly_interest (
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    year INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    PRIMARY KEY (account_id, year)
  ) WITHOUT ROWID;
  `,
  /** Marked as recurring by the owner, so it stays listed whatever detection thinks. */
  'ALTER TABLE recurring_choices ADD COLUMN by_hand INTEGER NOT NULL DEFAULT 0',
  /** Extra shares from a stock split. They cost nothing and lower the cost of each share already held. */
  'ALTER TABLE activity ADD COLUMN is_split INTEGER NOT NULL DEFAULT 0'
]

export const SCHEMA_VERSION = MIGRATIONS.length
export type SqlValue = string | number | null | Uint8Array

/** Encrypted from the first page on, the write-ahead log too. The wrong key cannot read a single row. */
export function openRaw(path: string, key: Buffer): Sqlite.Database {
  const raw = new Sqlite(path)
  try {
    raw.pragma(`key = 'raw:${key.toString('hex')}'`)
    raw.pragma('user_version')
    return raw
  } catch (error) {
    raw.close()
    throw error
  }
}

/** Files from before 0.2 were not encrypted, and say so in their first bytes. */
export function isPlainDatabase(path: string): boolean {
  if (!existsSync(path)) return false
  const start = Buffer.alloc(16), file = openSync(path, 'r')
  try { readSync(file, start, 0, 16, 0) } finally { closeSync(file) }
  return start.toString('latin1').startsWith('SQLite format 3')
}

/** Encrypts a copy, proves it holds the same rows, and only then puts it in the place of the readable file. */
export function encryptInPlace(path: string, key: Buffer): void {
  if (!isPlainDatabase(path)) return
  const copy = `${path}.encrypting`
  const count = (raw: Sqlite.Database): string => JSON.stringify((raw.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all() as { name: string }[])
    .map(({ name }) => [name, raw.prepare(`SELECT COUNT(*) FROM "${name}"`).pluck().get()]))
  const drop = (): void => { for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(copy + suffix, { force: true }) }
  drop()
  const plain = new Sqlite(path)
  let before: string
  try {
    plain.pragma('wal_checkpoint(TRUNCATE)')
    plain.pragma('journal_mode = DELETE')
    before = count(plain)
  } finally { plain.close() }
  try {
    copyFileSync(path, copy)
    const next = new Sqlite(copy)
    try { next.pragma(`rekey = 'raw:${key.toString('hex')}'`) } finally { next.close() }
    const check = openRaw(copy, key)
    try {
      if (check.pragma('integrity_check', { simple: true }) !== 'ok' || count(check) !== before) throw new Error(`${APP_NAME} could not encrypt your data, so it left the file as it was. Make some room on the disk and start the app again.`)
    } finally { check.close() }
    renameSync(copy, path)
  } finally { drop() }
}

export class Database {
  readonly #sqlite: Sqlite.Database
  readonly #statements = new Map<string, Sqlite.Statement>()
  #depth = 0

  constructor(path: string, key: Buffer) {
    mkdirSync(dirname(path), { recursive: true })
    encryptInPlace(path, key)
    this.#sqlite = openRaw(path, key)
    // Deleted rows are overwritten, and sorting never spills readable rows into a temporary file.
    this.#sqlite.exec('PRAGMA secure_delete = ON; PRAGMA temp_store = MEMORY;')
    this.#sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;')
    this.#migrate()
  }

  #migrate(): void {
    const { user_version: version } = this.#sqlite.prepare('PRAGMA user_version').get() as { user_version: number }
    if (version > MIGRATIONS.length) throw new Error(`This data was saved by a newer version of ${APP_NAME}. Update the app to open it.`)
    for (let next = version; next < MIGRATIONS.length; next++) {
      this.transaction(() => {
        this.#sqlite.exec(MIGRATIONS[next]!)
        this.#sqlite.exec(`PRAGMA user_version = ${next + 1}`)
      })
    }
    this.transaction(() => {
      BUILTIN_CATEGORIES.forEach((c, position) => this.run(
        'INSERT INTO categories (id, name, category_group, kind, emoji, builtin, position) VALUES (?, ?, ?, ?, ?, 1, ?) ON CONFLICT (id) DO NOTHING',
        c.id, c.name, c.group, c.kind, c.emoji, position
      ))
    })
  }

  #prepare(sql: string): Sqlite.Statement {
    let statement = this.#statements.get(sql)
    if (!statement) this.#statements.set(sql, statement = this.#sqlite.prepare(sql))
    return statement
  }

  all<T>(sql: string, ...params: SqlValue[]): T[] {
    return this.#prepare(sql).all(...params) as T[]
  }
  get<T>(sql: string, ...params: SqlValue[]): T | undefined {
    return this.#prepare(sql).get(...params) as T | undefined
  }
  run(sql: string, ...params: SqlValue[]): number {
    return this.#prepare(sql).run(...params.map((p) => p instanceof Uint8Array ? Buffer.from(p) : p)).changes
  }

  /** All or nothing. A call inside another joins the outer one. */
  transaction<T>(work: () => T): T {
    if (this.#depth > 0) return work()
    this.#sqlite.exec('BEGIN IMMEDIATE')
    this.#depth++
    try {
      const result = work()
      this.#sqlite.exec('COMMIT')
      return result
    } catch (error) {
      this.#sqlite.exec('ROLLBACK')
      throw error
    } finally {
      this.#depth--
    }
  }

  getMeta(key: string): string | null {
    return this.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', key)?.value ?? null
  }
  setMeta(key: string, value: string): void {
    this.run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, value)
  }

  /** Moves everything into the main file, so copying that one file copies it all. */
  flush(): void { this.#sqlite.pragma('wal_checkpoint(TRUNCATE)') }

  close(): void {
    this.#statements.clear()
    this.#sqlite.close()
  }
}
