import Database from 'better-sqlite3';
import { SCHEMA } from './schema.js';

let db: Database.Database | null = null;

/** Get or create the SQLite database with optimal settings */
export function getDb(dbPath = './pipeline.db'): Database.Database {
  if (db) return db;

  db = new Database(dbPath);

  // Optimal WAL mode settings for a single-process pipeline
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('cache_size = -64000');     // 64MB page cache
  db.pragma('foreign_keys = ON');
  db.pragma('temp_store = MEMORY');

  // Create tables if they don't exist
  db.exec(SCHEMA);

  return db;
}

/** Close the database connection */
export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}
