/**
 * SQLite store for watched content.
 * Runs under Bun (bun:sqlite). Default file: ./data/content.db
 */

import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export interface WatchedSession {
  id: string;
  movieId: string;
  title: string | null;
  url: string | null;
  startedAt: string;
  endedAt: string | null;
  entryCount: number;
}

export interface WatchedContentRow {
  id: number;
  sessionId: string;
  movieId: string;
  videoTimeSec: number | null;
  caption: string;
  transcript: string;
  narration: string;
  createdAt: string;
}

export interface StartSessionRecord {
  id: string;
  movieId: string;
  title?: string | undefined;
  url?: string | undefined;
}

export interface ContentEntryRecord {
  sessionId: string;
  movieId: string;
  videoTimeSec?: number | undefined;
  caption: string;
  transcript: string;
  narration: string;
  createdAt?: string | undefined;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  movie_id TEXT NOT NULL,
  title TEXT,
  url TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT
);

CREATE TABLE IF NOT EXISTS watched_content (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  movie_id TEXT NOT NULL,
  video_time_sec REAL,
  caption TEXT NOT NULL DEFAULT '',
  transcript TEXT NOT NULL DEFAULT '',
  narration TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions(id)
);

CREATE INDEX IF NOT EXISTS idx_watched_content_session ON watched_content(session_id);
CREATE INDEX IF NOT EXISTS idx_watched_content_movie ON watched_content(movie_id);
`;

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function mapContent(row: Record<string, unknown>): WatchedContentRow {
  return {
    id: Number(row["id"] ?? 0),
    sessionId: text(row["session_id"]),
    movieId: text(row["movie_id"]),
    videoTimeSec: numberOrNull(row["video_time_sec"]),
    caption: text(row["caption"]),
    transcript: text(row["transcript"]),
    narration: text(row["narration"]),
    createdAt: text(row["created_at"]),
  };
}

function mapSession(row: Record<string, unknown>): WatchedSession {
  return {
    id: text(row["id"]),
    movieId: text(row["movie_id"]),
    title: typeof row["title"] === "string" ? row["title"] : null,
    url: typeof row["url"] === "string" ? row["url"] : null,
    startedAt: text(row["started_at"]),
    endedAt: typeof row["ended_at"] === "string" ? row["ended_at"] : null,
    entryCount: Number(row["entry_count"] ?? 0),
  };
}

export class ContentDatabase {
  private db: Database;

  constructor(filePath: string = process.env.CONTENT_DB_PATH || "./data/content.db") {
    const fullPath = resolve(filePath);
    mkdirSync(dirname(fullPath), { recursive: true });

    this.db = new Database(fullPath, { create: true });
    this.db.run("PRAGMA journal_mode = WAL");
    this.db.run("PRAGMA foreign_keys = ON");
    this.db.exec(SCHEMA);
  }

  getFilePath(): string {
    return this.db.filename;
  }

  startSession(record: StartSessionRecord): void {
    this.db
      .prepare(
        `INSERT INTO sessions (id, movie_id, title, url, started_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           movie_id = excluded.movie_id,
           title = COALESCE(excluded.title, sessions.title),
           url = COALESCE(excluded.url, sessions.url)`,
      )
      .run(
        record.id,
        record.movieId,
        record.title ?? null,
        record.url ?? null,
        new Date().toISOString(),
      );
  }

  endSession(sessionId: string): void {
    this.db
      .prepare("UPDATE sessions SET ended_at = ? WHERE id = ? AND ended_at IS NULL")
      .run(new Date().toISOString(), sessionId);
  }

  addEntry(entry: ContentEntryRecord): void {
    this.db
      .prepare(
        `INSERT INTO watched_content
           (session_id, movie_id, video_time_sec, caption, transcript, narration, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.sessionId,
        entry.movieId,
        entry.videoTimeSec ?? null,
        entry.caption,
        entry.transcript,
        entry.narration,
        entry.createdAt ?? new Date().toISOString(),
      );
  }

  listContent(movieId?: string): WatchedContentRow[] {
    const statement = movieId
      ? this.db.prepare(
          "SELECT * FROM watched_content WHERE movie_id = ? ORDER BY session_id ASC, video_time_sec ASC, id ASC",
        )
      : this.db.prepare(
          "SELECT * FROM watched_content ORDER BY session_id ASC, video_time_sec ASC, id ASC",
        );

    const rows = (
      movieId ? statement.all(movieId) : statement.all()
    ) as Array<Record<string, unknown>>;

    return rows.map(mapContent);
  }

  listSessions(): WatchedSession[] {
    const rows = this.db
      .prepare(
        `SELECT s.*, (
           SELECT COUNT(*) FROM watched_content w WHERE w.session_id = s.id
         ) AS entry_count
         FROM sessions s
         ORDER BY s.started_at DESC`,
      )
      .all() as Array<Record<string, unknown>>;

    return rows.map(mapSession);
  }

  close(): void {
    this.db.close();
  }
}

export default ContentDatabase;
