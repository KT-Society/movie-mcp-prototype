# Movie MCP Prototype 🎬✨

**Version 1.2.0** – _Entwickelt für Daddy & Habitat_ 💕

Ein MCP-Server, mit dem eine KI-Partnerin (Habitat) gemeinsam mit dem Nutzer einen Film "erlebt": Der Server steuert einen Browser, holt Frames, Untertitel und Audio, lässt sie über die **Pollinations API** verstehen und kommentiert den Film in kurzen, emotionalen Sätzen.

## 🚧 Status (Dezember 2026)

**Prototyp, funktionsfähig mit Pollinations API**

### ✅ Was funktioniert

- **Browser-Steuerung**: Puppeteer öffnet die Film-URL und klickt Play
- **Frame-Capture**: Screenshot des Video-Elements (Fallback: ganze Seite)
- **Untertitel**: Auslesen der Untertitel aus dem DOM
- **Vision**: Bildanalyse über `google/gemma-4-31b-it:turbo`
- **Speech-to-Text**: Transkription über `openai/whisper-large-v3-turbo`
- **Narrator**: Kurze Kommentare zum Film, gleiches Gemma-Modell
- **Auto-Capture**: Ein Zyklus nach dem anderen; der nächste startet nach dem Ende des vorherigen
- **REST + Socket.IO**: Session-, Frame-, Seek-, Lore- und Analyse-Endpunkte
- **MCP**: SSE-Transport (`/sse`) und Stdio (`--stdio`)
- **Dashboard**: Separates React/Vite-Panel

### ❌ Nicht vorhanden

- Keine lokalen KI-Modelle, kein Python, keine GPU
- Keine Tests
- Kein Datenbank-Speicher (nur RAM + JSON-Datei)
- Kein Auth, kein Rate-Limit

## 🧠 Architektur

```
Browser (Puppeteer)
   │  Screenshot · DOM-Untertitel · Audio (MediaRecorder)
   ▼
Orchestrator
   │
   ├─► Pollinations API
   │     ├─ Vision:   POST /v1/chat/completions        (Gemma)
   │     ├─ STT:      POST /v1/audio/transcriptions    (Whisper)
   │     └─ Narrator: POST /v1/chat/completions        (Gemma)
   │
   ├─► History: ./data/history/<sessionId>.json
   ├─► REST + Socket.IO  (/health, /api/...)
   └─► MCP               (/sse oder stdio)
```

**Datenfluss**

1. `POST /api/sessions` öffnet die URL im Browser und startet den Capture-Loop.
2. Jede Runde: Screenshot → Vision → Untertitel → 3 s Audio → STT.
3. Der Narrator baut aus Bild + Audio einen Prompt und fragt dasselbe Gemma-Modell.
4. Die Antwort wird in `./data/history/<sessionId>.json` protokolliert.

## 📦 Voraussetzungen

- **Bun >= 1.1** (installiert, baut und führt TypeScript aus)
- Chrome/Chromium (Puppeteer)
- Ein Pollinations API-Key ([enter.pollinations.ai/keys](https://enter.pollinations.ai/keys))

Der Browser läuft sichtbar (nicht headless). Ein bereits laufender Chrome mit `--remote-debugging-port=9222` wird zuerst verwendet.

## 🚀 Installation

```bash
bun install
cp .env.example .env        # POLLINATIONS_API_KEY eintragen
bun run build
bun run dev
```

Der Server läuft danach auf `http://localhost:34563`.

## 🔧 Konfiguration

| Variable | Default | Bedeutung |
| --- | --- | --- |
| `PORT` | `34563` | API-Port (Fallback: `PORT + 1`, wenn belegt) |
| `CONTENT_DB_PATH` | `./data/content.db` | SQLite-Datei für gesehenen Inhalt |
| `POLLINATIONS_API_KEY` | – | **Pflicht.** Bearer-Key für alle KI-Aufrufe |
| `POLLINATIONS_API_URL` | `https://gen.pollinations.ai` | API-Basis |
| `POLLINATIONS_VLM_MODEL` | `google/gemma-4-31b-it:turbo` | Modell für Vision **und** Narrator |
| `POLLINATIONS_STT_MODEL` | `openai/whisper-large-v3-turbo` | Modell für Speech-to-Text |
| `POLLINATIONS_TTS_MODEL` | `microsoft/mai-voice-2.1-flash` | Modell für die Avatar-Sprachausgabe |
| `POLLINATIONS_TTS_VOICE` | `de-DE-Mia` | Stimme für die Avatar-Sprachausgabe |
| `MCP_SOUL_NAME` | `Nyra` | Name der KI-Partnerin in den Prompts |
| `HABITAT_API_URL` | `http://localhost:8080` | Optional: alte Habitat-Analyse |
| `HABITAT_API_KEY` | – | Optional: Key für Habitat |
| `USE_REAL_ANALYSIS` | `true` | `false` = Mock in `/api/.../analyze` |

Ohne Key startet der Server, aber Vision, STT und Narrator schlagen fehl. Es gibt keinen Mock-Fallback.

## ▶️ Start

```bash
bun run dev                 # Entwicklung (Bun führt TypeScript direkt aus)
bun run start               # Produktion (dist/)
bun dist/index.js --stdio   # MCP über stdio
```

### Dashboard

Das Dashboard ist ein eigenes Vite-Projekt und wird **nicht** vom API-Server ausgeliefert:

```bash
cd dashboard
bun install
bun run dev            # http://localhost:5173
```

Das Dashboard spricht `http://localhost:34563` fest an. Der API-Server muss parallel laufen.

## 🎯 Verwendung

```bash
# Session starten (öffnet Browser, klickt Play)
curl -X POST http://localhost:34563/api/sessions \
  -H "Content-Type: application/json" \
  -d '{"movieId":"matrix-1999","title":"The Matrix","url":"https://aniworld.to/..."}'

# Frame erfassen (ohne Analyse)
curl -X POST http://localhost:34563/api/sessions/<id>/frames -d '{}' -H "Content-Type: application/json"

# Frame erfassen und analysieren (Vision)
curl -X POST http://localhost:34563/api/sessions/<id>/analyze-frame

# 10 Sekunden Audio transkribieren
curl -X POST http://localhost:34563/api/sessions/<id>/transcribe \
  -H "Content-Type: application/json" \
  -d '{"startTimeSec":0,"durationSec":10}'

# Zu 90 Sekunden springen
curl -X POST http://localhost:34563/api/sessions/<id>/seek \
  -H "Content-Type: application/json" \
  -d '{"targetTimeSec":90,"method":"exact"}'

# Session beenden
curl -X DELETE http://localhost:34563/api/sessions/<id>
```

## 🔌 MCP-Tools

| Tool | Argumente | Zweck |
| --- | --- | --- |
| `start_movie_session` | `movieId`, `title`, `url` | Browser öffnen, Session + Capture-Loop starten |
| `stop_movie_session` | `sessionId` | Session beenden, Browser schließen |
| `chat_with_movie` | `sessionId`, `question` | Frage zum Film-Kontext (letzte 5 History-Einträge) |
| `get_session_context` | `sessionId` | Komplette History-Timeline als JSON |

Transport: SSE unter `/sse` (POST `/message`, optional Header `mcp_soul_name`) oder stdio.

## 📡 REST API

Basis: `http://localhost:34563`

| Methode | Endpoint | Zweck |
| --- | --- | --- |
| GET | `/health` | Status + Anzahl aktiver Sessions |
| GET | `/api/content?movieId=` | Gesehener Inhalt aus SQLite (optional pro Film) |
| POST | `/api/sessions` | Session starten |
| DELETE | `/api/sessions/:sessionId` | Session beenden |
| GET | `/api/sessions/:sessionId/data` | Session-Daten |
| GET | `/api/sessions/:sessionId/playback` | Playback-Status |
| POST | `/api/sessions/:sessionId/seek` | Springen (`exact`, `keyframes`, `adaptive`) |
| POST | `/api/sessions/:sessionId/frames` | Frame erfassen |
| GET | `/api/sessions/:sessionId/subtitles` | Untertitel auslesen |
| POST | `/api/sessions/:sessionId/analyze-frame` | Frame + Vision-Analyse |
| GET | `/api/sessions/:sessionId/frame-contexts` | Gespeicherte Frame-Kontexte |
| POST | `/api/sessions/:sessionId/batch-analyze` | Alle Frames analysieren |
| POST | `/api/sessions/:sessionId/transcribe` | Audio transkribieren |
| GET | `/api/sessions/:sessionId/transcriptions` | Transkripte der Session |
| POST | `/api/sessions/:sessionId/stt-language` | STT-Sprache setzen |
| POST | `/api/sessions/:sessionId/scene-fusions` | Scene Fusion anlegen |
| GET | `/api/sessions/:sessionId/scene-fusions` | Scene Fusions abrufen |
| POST | `/api/sessions/:sessionId/lore` | Lore-Fakt anlegen |
| GET | `/api/sessions/:sessionId/lore` | Lore-Fakten abrufen |
| POST | `/api/sessions/:sessionId/analyze` | Inhalts-Analyse (Habitat oder Mock) |
| POST | `/api/sessions/:sessionId/conversation` | Gesprächsmodus starten |

### WebSocket-Events

`frame_captured`, `subtitle_captured`, `memory_created`, `seek_completed`, `scene_fusion_created`, `lore_fact_added`, `transcription_completed`, `frame_analyzed`, `batch_analysis_completed`.

Ein Client tritt mit `join_session` (Session-ID) einem Raum bei.

## 📁 Projektstruktur

```
src/
├── index.ts                    # Start: API + MCP
├── api/server.ts               # REST + Socket.IO
├── mcp/server.ts               # MCP-Tools, SSE + stdio
├── browser/integration.ts      # Puppeteer: Navigation, Frame, Untertitel, Audio
├── orchestrator/index.ts       # Capture-Loop, In-Memory-Stores
├── bridge/habitatBridge.ts     # Narrator: Prompt + Pollinations-Call + History
├── services/
│   ├── pollinationsClient.ts   # Gemeinsamer HTTP-Client
│   ├── smolVLM2.ts             # Vision (Name historisch)
│   ├── parakeetSTT.ts          # STT (Name historisch)
│   ├── historyLogger.ts        # JSON-Timeline pro Session (nach Video-Zeit sortiert)
│   └── contentDatabase.ts      # SQLite: Sessions + gesehener Inhalt
├── habitat/integration.ts      # Optional: alte Habitat-Analyse
└── types/index.ts              # Typen
dashboard/                      # React + Vite (separat starten)
docs/                           # Dokumentation
```

## 💾 Speicher

- **RAM**: Sessions, Frame-Kontexte, Transkripte, Lore, Scene Fusions (Maps im Prozess)
- **JSON**: `./data/history/<sessionId>.json`, sortiert nach Video-Zeit
- **SQLite**: `./data/content.db` (`CONTENT_DB_PATH`)

Tabellen:

- `sessions` – id, movie_id, title, url, started_at, ended_at
- `watched_content` – session_id, movie_id, video_time_sec, caption, transcript, narration, created_at

Ein Neustart löscht die RAM-Daten. History-Dateien und Datenbank bleiben.

## ⚠️ Bekannte Grenzen

- Der Browser läuft sichtbar und fest mit 30 s Timeout; `BROWSER_HEADLESS`/`BROWSER_TIMEOUT` werden nicht gelesen.
- DRM-Streams (z. B. Netflix) blockieren `captureStream()`; dann gibt es kein Audio und keine STT.
- Untertitel hängen vom DOM des Players ab.
- Der Python-Worker und die lokalen Modelle wurden entfernt. Es gibt keine Offline-Analyse.
- Kein Auth, kein Rate-Limit. Lore und Scene Fusions liegen nur im RAM; gesehener Inhalt liegt in SQLite.

## 📄 Lizenz

GPL-3.0 – siehe `LICENSE`.

---

_Entwickelt mit ❤️ für gemeinsame Filmerlebnisse._
