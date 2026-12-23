import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  SqliteThreadStore,
  type JsonValue,
  type ScopedSessionStateChange,
  type ScopedSessionStateIdentity,
  type ScopedSessionStateScope,
  type ScopedSessionStateStore,
  type TraceEvent,
  type TraceStore
} from "@future-agi/omega-core";

export class NightShiftPersistence {
  private readonly database: DatabaseSync;
  readonly threadStore: SqliteThreadStore;
  readonly sessionState: ScopedSessionStateStore;
  readonly traceStore: TraceStore;

  constructor(databasePath = ".omega/night-shift.sqlite") {
    mkdirSync(dirname(databasePath), { recursive: true });
    this.database = new DatabaseSync(databasePath);
    this.database.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;");
    this.threadStore = new SqliteThreadStore({
      database: this.database,
      table: "night_shift_threads"
    });
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS night_shift_session_state (
        scope TEXT NOT NULL,
        app_id TEXT NOT NULL,
        org_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        state_key TEXT NOT NULL,
        value_json TEXT NOT NULL,
        PRIMARY KEY (scope, app_id, org_id, workspace_id, user_id, session_id, state_key)
      ) WITHOUT ROWID
    `);
    this.sessionState = new SqliteScopedSessionStateStore(this.database);
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS night_shift_traces (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        trace_id TEXT NOT NULL,
        event_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS night_shift_traces_by_trace_id
        ON night_shift_traces (trace_id, sequence)
    `);
    this.traceStore = new SqliteTraceStore(this.database);
  }

  close(): void {
    this.database.close();
  }
}

class SqliteTraceStore implements TraceStore {
  constructor(private readonly database: DatabaseSync) {}

  record(event: TraceEvent): void {
    this.database.prepare(`
      INSERT INTO night_shift_traces (trace_id, event_json) VALUES (?, ?)
    `).run(event.traceId, JSON.stringify(event));
  }

  async list(traceId?: string): Promise<TraceEvent[]> {
    const rows = traceId
      ? this.database.prepare(`
          SELECT event_json FROM night_shift_traces WHERE trace_id = ? ORDER BY sequence
        `).all(traceId) as { event_json: string }[]
      : this.database.prepare(`
          SELECT event_json FROM night_shift_traces ORDER BY sequence
        `).all() as { event_json: string }[];
    return rows.map((row) => JSON.parse(row.event_json) as TraceEvent);
  }
}

class SqliteScopedSessionStateStore implements ScopedSessionStateStore {
  constructor(private readonly database: DatabaseSync) {}

  async get(
    scope: ScopedSessionStateScope,
    identity: ScopedSessionStateIdentity,
    key: string
  ): Promise<JsonValue | undefined> {
    const row = this.database.prepare(`
      SELECT value_json FROM night_shift_session_state
      WHERE scope = ? AND app_id = ? AND org_id = ? AND workspace_id = ?
        AND user_id = ? AND session_id = ? AND state_key = ?
    `).get(...identityParams(scope, identity, key)) as { value_json: string } | undefined;
    return row === undefined ? undefined : JSON.parse(row.value_json) as JsonValue;
  }

  async set(
    scope: ScopedSessionStateScope,
    identity: ScopedSessionStateIdentity,
    key: string,
    value: JsonValue
  ): Promise<void> {
    await this.commit([{ scope, identity, key, operation: "set", value }]);
  }

  async delete(
    scope: ScopedSessionStateScope,
    identity: ScopedSessionStateIdentity,
    key: string
  ): Promise<void> {
    await this.commit([{ scope, identity, key, operation: "delete" }]);
  }

  async commit(delta: readonly ScopedSessionStateChange[]): Promise<void> {
    const insert = this.database.prepare(`
      INSERT INTO night_shift_session_state
        (scope, app_id, org_id, workspace_id, user_id, session_id, state_key, value_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (scope, app_id, org_id, workspace_id, user_id, session_id, state_key)
      DO UPDATE SET value_json = excluded.value_json
    `);
    const remove = this.database.prepare(`
      DELETE FROM night_shift_session_state
      WHERE scope = ? AND app_id = ? AND org_id = ? AND workspace_id = ?
        AND user_id = ? AND session_id = ? AND state_key = ?
    `);
    this.database.exec("BEGIN IMMEDIATE");
    try {
      for (const change of delta) {
        const params = identityParams(change.scope, change.identity, change.key);
        if (change.operation === "delete") remove.run(...params);
        else insert.run(...params, JSON.stringify(change.value));
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}

function identityParams(
  scope: ScopedSessionStateScope,
  identity: ScopedSessionStateIdentity,
  key: string
): [string, string, string, string, string, string, string] {
  return [
    scope,
    identity.appId,
    identity.orgId ?? "",
    identity.workspaceId ?? "",
    identity.userId ?? "",
    identity.sessionId ?? "",
    key
  ];
}
