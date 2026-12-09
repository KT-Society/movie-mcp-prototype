/**
 * Express API Server für Movie MCP Prototype
 * REST, WebSocket und SSE Endpunkte für die Kommunikation
 */

import express from "express";
import { createServer } from "http";
import { Server as SocketIOServer } from "socket.io";
import cors from "cors";
import helmet from "helmet";
import { BrowserMCPIntegration } from "../browser/integration.js";
import { HabitatIntegration } from "../habitat/integration.js";
import { Orchestrator } from "../orchestrator/index.js";
import {
  APIResponse,
  StreamResponse,
  MovieSession,
  BrowserMCPConfig,
  FrameContext,
} from "../types/index.js";
import { NarratorBridge } from "../bridge/habitatBridge.js";
import { pollinationsSpeech } from "../services/pollinationsClient.js";

const TTS_RATE_WINDOW_MS = 60_000;
const TTS_RATE_MAX = 20;

interface TtsRateEntry {
  count: number;
  resetAt: number;
}

/** Nur loopback-Adressen dürfen die kostenpflichtige Sprachausgabe nutzen. */
function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false;
  const normalized = address.startsWith("::ffff:") ? address.slice(7) : address;
  return normalized === "::1" || normalized === "127.0.0.1" || normalized.startsWith("127.");
}

/** Browser-Aufrufe müssen vom lokalen Dashboard kommen (kein Preview-/Tunnel-Host). */
function isLocalDashboardOrigin(originOrReferer: string | undefined): boolean {
  if (!originOrReferer) return true;
  try {
    const url = new URL(originOrReferer);
    return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1";
  } catch {
    return false;
  }
}

export class APIServer {
  private app: express.Application;
  private server: any;
  private io: SocketIOServer;
  private browserIntegration: BrowserMCPIntegration;
  private orchestrator: Orchestrator;
  private narrator!: NarratorBridge;
  private activeSessions: Map<string, MovieSession> = new Map();
  private habitatIntegration: HabitatIntegration;
  private ttsRate = new Map<string, TtsRateEntry>();

  constructor(
    orchestrator: Orchestrator,
    narrator: NarratorBridge,
    habitatIntegration: HabitatIntegration,
    browserIntegration: BrowserMCPIntegration,
  ) {
    this.app = express();
    this.server = createServer(this.app);
    this.io = new SocketIOServer(this.server, {
      cors: {
        origin: "*",
        methods: ["GET", "POST"],
      },
    });

    this.browserIntegration = browserIntegration;
    this.habitatIntegration = habitatIntegration;
    this.orchestrator = orchestrator;
    this.narrator = narrator;

    this.setupMiddleware();
    this.setupRoutes();
    this.setupWebSocket();
  }

  public getApp(): express.Application {
    return this.app;
  }

  private setupMiddleware(): void {
    // Helmet Konfiguration für SSE und Tunnels optimieren
    this.app.use(helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
      contentSecurityPolicy: false, // Deaktivieren für Prototyping/Tunnels
    }));

    // CORS für alle Ursprünge und den Localtunnel-Bypass-Header erlauben
    this.app.use(cors({
      origin: "*",
      methods: ["GET", "POST", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "mcp_soul_name", "bypass-tunnel-reminder"],
      exposedHeaders: ["Location"]
    }));

    this.app.use(express.json({ limit: "50mb" }));
    this.app.use(express.urlencoded({ extended: true, limit: "50mb" }));
  }

  private setupRoutes(): void {
    // Health Check
    this.app.get("/health", (req, res) => {
      res.json({
        success: true,
        message: "Movie MCP Prototype API läuft! 🎬✨",
        timestamp: new Date(),
        activeSessions: this.activeSessions.size,
      });
    });

    // Gesehener Inhalt aus der SQL-Datenbank
    this.app.get("/api/content", (req, res) => {
      try {
        const movieId =
          typeof req.query.movieId === "string" ? req.query.movieId : undefined;
        res.json({
          success: true,
          data: this.narrator.listWatchedContent(movieId),
          sessions: this.narrator.listWatchedSessions(),
        });
      } catch (error) {
        res.status(500).json({
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    });

    // Sprachausgabe für den Avatar (Pollinations TTS, Stimme de-DE-Mia)
    // Nur das lokale Dashboard darf sie nutzen: Loopback-Adresse, lokaler
    // Origin und ein einfaches Rate-Limit schützen die Pollinations-Credits.
    this.app.post("/api/tts", async (req, res) => {
      const remote = req.socket.remoteAddress;
      const origin = req.get("origin") ?? req.get("referer");
      if (!isLoopbackAddress(remote) || !isLocalDashboardOrigin(origin)) {
        return res.status(403).json({ success: false, error: "Sprachausgabe ist nur lokal erlaubt" });
      }

      const now = Date.now();
      const bucketKey = remote ?? "unknown";
      const bucket = this.ttsRate.get(bucketKey);
      if (!bucket || bucket.resetAt <= now) {
        this.ttsRate.set(bucketKey, { count: 1, resetAt: now + TTS_RATE_WINDOW_MS });
      } else if (bucket.count >= TTS_RATE_MAX) {
        res.setHeader("Retry-After", String(Math.ceil((bucket.resetAt - now) / 1000)));
        return res.status(429).json({ success: false, error: "Zu viele Sprachausgaben. Bitte kurz warten." });
      } else {
        bucket.count += 1;
      }

      const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
      if (!text) {
        return res.status(400).json({ success: false, error: "Text fehlt" });
      }
      if (text.length > 1500) {
        return res.status(400).json({ success: false, error: "Text ist zu lang (max. 1500 Zeichen)" });
      }
      try {
        const speech = await pollinationsSpeech(text);
        res.setHeader("Content-Type", speech.contentType);
        res.setHeader("Cache-Control", "no-store");
        return res.send(speech.audio);
      } catch (error) {
        return res.status(502).json({
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    });

    // Session Management
    this.app.post("/api/sessions", async (req, res) => {
      try {
        const { movieId, title, duration, url } = req.body;

        const sessionId = `session_${Date.now()}`;
        const session: MovieSession = {
          id: sessionId,
          movieId,
          startTime: new Date(),
          isActive: true,
          data: {
            frames: [],
            subtitles: [],
            audio: [],
            memories: [],
          },
        };

        // Browser MCP Integration starten
        await this.browserIntegration.initialize();
        await this.browserIntegration.navigateToUrl(url);

        this.activeSessions.set(sessionId, session);

        // Bridge über neue Session informieren (startet den Loop)
        await this.narrator.createSession(session);

        res.json({
          success: true,
          data: { sessionId, session },
          message: `Film-Session gestartet: ${title}`,
        });
      } catch (error) {
        res.status(500).json({
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    });

    this.app.delete("/api/sessions/:sessionId", async (req, res) => {
      try {
        const { sessionId } = req.params;
        const session = this.activeSessions.get(sessionId);

        if (!session) {
          return res.status(404).json({
            success: false,
            error: "Session nicht gefunden",
          });
        }

        session.isActive = false;
        session.endTime = new Date();

        // Capture-Loop zuerst stoppen, dann Browser und DB abschließen
        await this.narrator.endSession(sessionId);
        await this.browserIntegration.cleanup();

        this.activeSessions.delete(sessionId);

        return res.json({
          success: true,
          message: "Session beendet",
        });
      } catch (error) {
        return res.status(500).json({
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    });

    // Playback State
    this.app.get("/api/sessions/:sessionId/playback", async (req, res) => {
      try {
        const { sessionId } = req.params;
        const session = this.activeSessions.get(sessionId);

        if (!session) {
          return res.status(404).json({
            success: false,
            error: "Session nicht gefunden",
          });
        }

        const playbackState = await this.browserIntegration.getPlaybackState();

        return res.json({
          success: true,
          data: playbackState,
        });
      } catch (error) {
        return res.status(500).json({
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    });

    // Frame Capture
    this.app.post("/api/sessions/:sessionId/frames", async (req, res) => {
      try {
        const { sessionId } = req.params;
        const { timestamp } = req.body;

        const session = this.activeSessions.get(sessionId);
        if (!session) {
          return res.status(404).json({
            success: false,
            error: "Session nicht gefunden",
          });
        }

        const frameData = await this.browserIntegration.captureFrame();
        session.data.frames.push(frameData);

        // Frame an alle WebSocket-Clients senden
        this.io.emit("frame_captured", {
          sessionId,
          frame: frameData,
        });

        return res.json({
          success: true,
          data: frameData,
        });
      } catch (error) {
        return res.status(500).json({
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    });

    // Subtitles
    this.app.get("/api/sessions/:sessionId/subtitles", async (req, res) => {
      try {
        const { sessionId } = req.params;
        const { timestamp } = req.query;

        const session = this.activeSessions.get(sessionId);
        if (!session) {
          return res.status(404).json({
            success: false,
            error: "Session nicht gefunden",
          });
        }

        const subtitleData = await this.browserIntegration.getSubtitles();
        session.data.subtitles.push(...subtitleData);

        // Untertitel an alle WebSocket-Clients senden
        this.io.emit("subtitle_captured", {
          sessionId,
          subtitle: subtitleData,
        });

        return res.json({
          success: true,
          data: subtitleData,
        });
      } catch (error) {
        return res.status(500).json({
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    });

    // Content Analysis
    this.app.post("/api/sessions/:sessionId/analyze", async (req, res) => {
      try {
        const { sessionId } = req.params;
        const { contentType } = req.body;

        const session = this.activeSessions.get(sessionId);
        if (!session) {
          return res.status(404).json({
            success: false,
            error: "Session nicht gefunden",
          });
        }

        const memory = await this.habitatIntegration.analyzeContent(
          sessionId,
          contentType,
        );
        session.data.memories.push(memory);

        // Memory an alle WebSocket-Clients senden
        this.io.emit("memory_created", {
          sessionId,
          memory,
        });

        return res.json({
          success: true,
          data: memory,
        });
      } catch (error) {
        return res.status(500).json({
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    });

    // Start Conversation Mode
    this.app.post("/api/sessions/:sessionId/conversation", async (req, res) => {
      try {
        const { sessionId } = req.params;

        const session = this.activeSessions.get(sessionId);
        if (!session) {
          return res.status(404).json({
            success: false,
            error: "Session nicht gefunden",
          });
        }

        await this.habitatIntegration.startConversationMode(sessionId);

        return res.json({
          success: true,
          message: "Gesprächsmodus gestartet",
        });
      } catch (error) {
        return res.status(500).json({
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    });

    // Session Data
    this.app.get("/api/sessions/:sessionId/data", (req, res) => {
      const { sessionId } = req.params;
      const session = this.activeSessions.get(sessionId);

      if (!session) {
        return res.status(404).json({
          success: false,
          error: "Session nicht gefunden",
        });
      }

      return res.json({
        success: true,
        data: session,
      });
    });

    // Seek to Time
    this.app.post("/api/sessions/:sessionId/seek", async (req, res) => {
      try {
        const { sessionId } = req.params;
        const { targetTimeSec, method = "exact" } = req.body;

        const session = this.activeSessions.get(sessionId);
        if (!session) {
          return res.status(404).json({
            success: false,
            error: "Session nicht gefunden",
          });
        }

        await this.browserIntegration.seekToTime(targetTimeSec, method);

        const playbackState = await this.browserIntegration.getPlaybackState();

        this.io.emit("seek_completed", {
          sessionId,
          targetTime: targetTimeSec,
          actualTime: playbackState.currentTime,
        });

        return res.json({
          success: true,
          data: {
            targetTimeSec,
            actualTimeSec: playbackState.currentTime,
            method,
          },
        });
      } catch (error) {
        return res.status(500).json({
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    });

    // Scene Fusion
    this.app.post(
      "/api/sessions/:sessionId/scene-fusions",
      async (req, res) => {
        try {
          const { sessionId } = req.params;
          const {
            startTimeSec,
            endTimeSec,
            frameIds = [],
            subtitleIds = [],
          } = req.body;

          const session = this.activeSessions.get(sessionId);
          if (!session) {
            return res.status(404).json({
              success: false,
              error: "Session nicht gefunden",
            });
          }

          const fusion = await this.orchestrator.createSceneFusion({
            session,
            startTimeSec,
            endTimeSec,
            frameIds,
            subtitleIds,
          });

          if (!session.data.sceneFusions) {
            session.data.sceneFusions = [];
          }
          session.data.sceneFusions.push(fusion);

          this.io.emit("scene_fusion_created", {
            sessionId,
            fusion,
          });

          return res.json({
            success: true,
            data: fusion,
          });
        } catch (error) {
          return res.status(500).json({
            success: false,
            error: error instanceof Error ? error.message : "Unknown error",
          });
        }
      },
    );

    this.app.get("/api/sessions/:sessionId/scene-fusions", async (req, res) => {
      try {
        const { sessionId } = req.params;
        const session = this.activeSessions.get(sessionId);

        if (!session) {
          return res.status(404).json({
            success: false,
            error: "Session nicht gefunden",
          });
        }

        const fusions = await this.orchestrator.getSceneFusions(sessionId);

        return res.json({
          success: true,
          data: fusions,
        });
      } catch (error) {
        return res.status(500).json({
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    });

    // Lore Facts
    this.app.post("/api/sessions/:sessionId/lore", async (req, res) => {
      try {
        const { sessionId } = req.params;
        const { category, fact, source, referenceIds = [] } = req.body;

        const session = this.activeSessions.get(sessionId);
        if (!session) {
          return res.status(404).json({
            success: false,
            error: "Session nicht gefunden",
          });
        }

        const loreFact = await this.orchestrator.addLoreFact({
          session,
          category,
          fact,
          source,
          referenceIds,
        });

        if (!session.data.loreFacts) {
          session.data.loreFacts = [];
        }
        session.data.loreFacts.push(loreFact);

        this.io.emit("lore_fact_added", {
          sessionId,
          loreFact,
        });

        return res.json({
          success: true,
          data: loreFact,
        });
      } catch (error) {
        return res.status(500).json({
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    });

    this.app.get("/api/sessions/:sessionId/lore", async (req, res) => {
      try {
        const { sessionId } = req.params;
        const { category } = req.query;

        const session = this.activeSessions.get(sessionId);
        if (!session) {
          return res.status(404).json({
            success: false,
            error: "Session nicht gefunden",
          });
        }

        const facts = await this.orchestrator.getLoreFacts(
          sessionId,
          category as any,
        );

        return res.json({
          success: true,
          data: facts,
        });
      } catch (error) {
        return res.status(500).json({
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    });

    // STT - Transcribe audio chunk
    this.app.post("/api/sessions/:sessionId/transcribe", async (req, res) => {
      try {
        const { sessionId } = req.params;
        const { startTimeSec, durationSec = 10 } = req.body;

        const session = this.activeSessions.get(sessionId);
        if (!session) {
          return res.status(404).json({
            success: false,
            error: "Session nicht gefunden",
          });
        }

        const result = await this.orchestrator.extractAndTranscribeAudio(
          session,
          startTimeSec,
          durationSec,
        );

        this.io.emit("transcription_completed", {
          sessionId,
          result,
        });

        return res.json({
          success: true,
          data: result,
        });
      } catch (error) {
        return res.status(500).json({
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    });

    // STT - Get transcriptions
    this.app.get(
      "/api/sessions/:sessionId/transcriptions",
      async (req, res) => {
        try {
          const { sessionId } = req.params;

          const session = this.activeSessions.get(sessionId);
          if (!session) {
            return res.status(404).json({
              success: false,
              error: "Session nicht gefunden",
            });
          }

          const transcriptions = await this.orchestrator.getTranscriptions(
            session.movieId,
          );

          return res.json({
            success: true,
            data: transcriptions,
          });
        } catch (error) {
          return res.status(500).json({
            success: false,
            error: error instanceof Error ? error.message : "Unknown error",
          });
        }
      },
    );

    // STT - Set language
    this.app.post("/api/sessions/:sessionId/stt-language", async (req, res) => {
      try {
        const { sessionId } = req.params;
        const { language } = req.body;

        const session = this.activeSessions.get(sessionId);
        if (!session) {
          return res.status(404).json({
            success: false,
            error: "Session nicht gefunden",
          });
        }

        this.orchestrator.setSTTLanguage(language);

        return res.json({
          success: true,
          message: `STT-Sprache auf ${language} gesetzt`,
        });
      } catch (error) {
        return res.status(500).json({
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    });

    // VLM - Analyze current frame with SmolVLM2
    this.app.post(
      "/api/sessions/:sessionId/analyze-frame",
      async (req, res) => {
        try {
          const { sessionId } = req.params;

          const session = this.activeSessions.get(sessionId);
          if (!session) {
            return res.status(404).json({
              success: false,
              error: "Session nicht gefunden",
            });
          }

          const frameData = await this.browserIntegration.captureFrame();
          session.data.frames.push(frameData);

          const analysis =
            await this.orchestrator.analyzeFrameWithVLM(frameData);

          this.io.emit("frame_analyzed", {
            sessionId,
            frameId: frameData.id,
            analysis,
          });

          return res.json({
            success: true,
            data: {
              frame: frameData,
              analysis,
            },
          });
        } catch (error) {
          return res.status(500).json({
            success: false,
            error: error instanceof Error ? error.message : "Unknown error",
          });
        }
      },
    );

    // VLM - Get frame contexts
    this.app.get(
      "/api/sessions/:sessionId/frame-contexts",
      async (req, res) => {
        try {
          const { sessionId } = req.params;

          const session = this.activeSessions.get(sessionId);
          if (!session) {
            return res.status(404).json({
              success: false,
              error: "Session nicht gefunden",
            });
          }

          const contexts = await this.orchestrator.getFrameContexts(
            session.movieId,
          );

          return res.json({
            success: true,
            data: contexts,
          });
        } catch (error) {
          return res.status(500).json({
            success: false,
            error: error instanceof Error ? error.message : "Unknown error",
          });
        }
      },
    );

    // VLM - Batch analyze frames
    this.app.post(
      "/api/sessions/:sessionId/batch-analyze",
      async (req, res) => {
        try {
          const { sessionId } = req.params;

          const session = this.activeSessions.get(sessionId);
          if (!session) {
            return res.status(404).json({
              success: false,
              error: "Session nicht gefunden",
            });
          }

          const frames = session.data.frames;
          if (frames.length === 0) {
            return res.status(400).json({
              success: false,
              error: "Keine Frames für Batch-Analyse verfügbar",
            });
          }

          const contexts = await this.orchestrator.batchAnalyzeFrames(frames);

          this.io.emit("batch_analysis_completed", {
            sessionId,
            contextsCount: contexts.length,
          });

          return res.json({
            success: true,
            data: contexts,
          });
        } catch (error) {
          return res.status(500).json({
            success: false,
            error: error instanceof Error ? error.message : "Unknown error",
          });
        }
      },
    );
  }

  private setupWebSocket(): void {
    this.io.on("connection", (socket) => {
      console.log("🔌 WebSocket Client verbunden:", socket.id);

      socket.on("join_session", (sessionId) => {
        socket.join(sessionId);
        console.log(`📺 Client ${socket.id} beigetreten Session ${sessionId}`);
      });

      socket.on("leave_session", (sessionId) => {
        socket.leave(sessionId);
        console.log(`📺 Client ${socket.id} verlassen Session ${sessionId}`);
      });

      socket.on("disconnect", () => {
        console.log("🔌 WebSocket Client getrennt:", socket.id);
      });
    });
  }

  async start(port: number = 34563): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.listen(port, () => {
        console.log(`🚀 API Server läuft auf Port ${port}`);
        console.log(`📡 WebSocket Server bereit`);
        console.log(`🎬 Movie MCP Prototype bereit!`);
        resolve();
      });

      this.server.on("error", (error: any) => {
        if (error.code === "EADDRINUSE") {
          console.error(`❌ Port ${port} ist bereits belegt!`);
          console.log(
            `💡 Versuche einen anderen Port oder beende den Prozess auf Port ${port}`,
          );
          reject(new Error(`Port ${port} ist bereits belegt`));
        } else {
          console.error("❌ Server-Fehler:", error);
          reject(error);
        }
      });
    });
  }

  async stop(): Promise<void> {
    return new Promise((resolve) => {
      this.server.close(() => {
        console.log("🛑 API Server gestoppt");
        resolve();
      });
    });
  }
}
