// Adaptador mínimo con la forma de Cloudflare D1 sobre node:sqlite, solo para pruebas locales.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';

const returnsRows = sql => /^\s*SELECT\b/i.test(sql) || /\bRETURNING\b/i.test(sql);

class Statement {
  constructor(db, sql, args = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...args) { return new Statement(this.db, this.sql, args); }
  async first(column) {
    const row = this.db.prepare(this.sql).get(...this.args) ?? null;
    return row && column ? row[column] : row;
  }
  async all() { return this.execute(); }
  async run() { return this.execute(); }
  execute() {
    const statement = this.db.prepare(this.sql);
    if (returnsRows(this.sql)) {
      const results = statement.all(...this.args);
      return {success:true, results, meta:{changes:/^\s*SELECT\b/i.test(this.sql) ? 0 : results.length}};
    }
    const info = statement.run(...this.args);
    return {success:true, results:[], meta:{changes:Number(info.changes), last_row_id:Number(info.lastInsertRowid)}};
  }
}

export function createD1(migrationsDir) {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(migrationsDir).filter(name => name.endsWith('.sql')).sort()) {
    db.exec(readFileSync(join(migrationsDir, file), 'utf8'));
  }
  return {
    raw: db,
    prepare: sql => new Statement(db, sql),
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const results = statements.map(statement => statement.execute());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
  };
}
