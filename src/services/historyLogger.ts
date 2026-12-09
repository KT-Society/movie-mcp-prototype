import fs from "node:fs";
import path from "node:path";
import {
  ContentDatabase,
  WatchedContentRow,
  WatchedSession,
} from "./contentDatabase.js";

export interface HistoryEntry {
  timestamp: number;
  relativeTime: string;
  /** playback position in seconds, used to keep the timeline in video order */
  videoTimeSec?: number;
  soulName: string;
  vision: string;
  audio: string;
  narration: string;
  importance: number;
  metadata?: Record<string, any>;
}

export interface HistorySessionMeta {
  movieId?: string;
  title?: string;
  url?: string;
}

export class HistoryLogger {
  private historyPath: string;
  private currentFile: string | null = null;
  private database: ContentDatabase | null;

  constructor(basePath: string = "./data/history", database?: ContentDatabase) {
    this.historyPath = path.resolve(basePath);
    this.database = database ?? null;
    this.ensureDirectoryExists();
  }

  private ensureDirectoryExists(): void {
    if (!fs.existsSync(this.historyPath)) {
      fs.mkdirSync(this.historyPath, { recursive: true });
    }
  }

  /**
   * Startet eine neue History-Datei für eine Session
   */
  public startSession(
    sessionId: string,
    meta: HistorySessionMeta = {},
  ): void {
    this.currentFile = path.join(this.historyPath, `${sessionId}.json`);

    // Initialisiere Datei wenn sie nicht existiert
    if (!fs.existsSync(this.currentFile)) {
      const initialData = {
        sessionId,
        movieId: meta.movieId ?? "unknown",
        startTime: new Date().toISOString(),
        timeline: [],
      };
      fs.writeFileSync(this.currentFile, JSON.stringify(initialData, null, 2));
    }

    try {
      this.database?.startSession({
        id: sessionId,
        movieId: meta.movieId ?? "unknown",
        ...(meta.title !== undefined ? { title: meta.title } : {}),
        ...(meta.url !== undefined ? { url: meta.url } : {}),
      });
    } catch (error) {
      console.warn("⚠️ SQLite: Session konnte nicht gespeichert werden:", error);
    }

    console.error(`🎬 History-Logging gestartet: ${this.currentFile}`);
  }

  /**
   * Fügt einen neuen Eintrag zur Timeline hinzu.
   * Die Timeline bleibt nach Video-Zeit sortiert, auch wenn Einträge
   * verspätet (z. B. nach einem langsamen Modellaufruf) eintreffen.
   */
  public async logEntry(entry: HistoryEntry): Promise<void> {
    if (!this.currentFile) {
      console.warn("⚠️ Kein aktiver History-File. Logge übersprungen.");
      return;
    }

    try {
      const content = fs.readFileSync(this.currentFile, "utf-8");
      const data = JSON.parse(content);

      data.timeline.push(entry);
      data.timeline.sort(
        (a: HistoryEntry, b: HistoryEntry) =>
          (a.videoTimeSec ?? 0) - (b.videoTimeSec ?? 0) ||
          a.timestamp - b.timestamp,
      );

      // Behalte die Datei kompakt aber lesbar
      fs.writeFileSync(this.currentFile, JSON.stringify(data, null, 2));

      try {
        this.database?.addEntry({
          sessionId: String(data.sessionId ?? ""),
          movieId: String(data.movieId ?? "unknown"),
          ...(entry.videoTimeSec !== undefined
            ? { videoTimeSec: entry.videoTimeSec }
            : {}),
          caption: entry.vision,
          transcript: entry.audio,
          narration: entry.narration,
          createdAt: new Date(entry.timestamp).toISOString(),
        });
      } catch (error) {
        console.warn("⚠️ SQLite: Eintrag konnte nicht gespeichert werden:", error);
      }
    } catch (error) {
      console.error("❌ Fehler beim Schreiben der History:", error);
    }
  }

  /**
   * Markiert die Session als beendet.
   */
  public endSession(sessionId: string): void {
    try {
      this.database?.endSession(sessionId);
    } catch (error) {
      console.warn("⚠️ SQLite: Session konnte nicht beendet werden:", error);
    }
  }

  /**
   * Holt die gesamte Timeline für eine Session
   */
  public getHistory(sessionId: string): any {
    const filePath = path.join(this.historyPath, `${sessionId}.json`);
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, "utf-8"));
    }
    return null;
  }

  /**
   * Gesehener Inhalt aus der SQL-Datenbank (optional pro Film).
   */
  public listWatchedContent(movieId?: string): WatchedContentRow[] {
    try {
      return this.database?.listContent(movieId) ?? [];
    } catch (error) {
      console.warn("⚠️ SQLite: Inhalt konnte nicht gelesen werden:", error);
      return [];
    }
  }

  public listWatchedSessions(): WatchedSession[] {
    try {
      return this.database?.listSessions() ?? [];
    } catch (error) {
      console.warn("⚠️ SQLite: Sessions konnten nicht gelesen werden:", error);
      return [];
    }
  }
}
