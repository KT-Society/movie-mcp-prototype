# Movie MCP Prototype – Umfassende Dokumentation

## Inhalt

1. [Überblick](#1-überblick)
2. [Architektur](#2-architektur)
3. [Installation](#3-installation)
4. [Konfiguration](#4-konfiguration)
5. [Komponenten](#5-komponenten)
6. [API-Referenz](#6-api-referenz)
7. [MCP-Tools](#7-mcp-tools)
8. [Daten & Speicher](#8-daten--speicher)
9. [Fehlerverhalten & Grenzen](#9-fehlerverhalten--grenzen)
10. [Entwicklung](#10-entwicklung)

---

## 1. Überblick

**Movie MCP Prototype** ist ein MCP-Server, mit dem eine KI-Partnerin (Habitat) mit dem Nutzer einen Film schaut und ihn danach kommentiert.

Der Server steuert einen Browser, holt Bild, Ton und Untertitel und schickt sie an die **Pollinations API**:

| Aufgabe | Endpoint | Default-Modell |
| --- | --- | --- |
| Vision / Bildanalyse | `POST /v1/chat/completions` (Bild als Data-URL) | `google/gemma-4-31b-it:turbo` |
| Speech-to-Text | `POST /v1/audio/transcriptions` (multipart) | `openai/whisper-large-v3-turbo` |
| Narrator / Chat | `POST /v1/chat/completions` | `google/gemma-4-31b-it:turbo` |

**Kernfunktionen**

- Browser-Steuerung (Puppeteer): URL öffnen, Play klicken, Cookie-Banner schließen
- Frame-Capture als Base64-Screenshot
- Untertitel aus dem DOM
- Audio über `MediaRecorder` (WebM), danach STT
- Vision-Analyse mit Tags, Entities, Szene, Stimmung
- Narrator-Kommentar pro Capture-Zyklus
- History als JSON pro Session
- REST, Socket.IO, MCP (SSE und stdio)

**Keine lokalen Modelle.** Es gibt kein Python, keine Gewichte, keine GPU-Abhängigkeit.

---

## 2. Architektur

```
Browser (Puppeteer)
   │  Screenshot · DOM-Untertitel · Audio (MediaRecorder)
   ▼
Orchestrator ── 3-s-Loop
   │
   ├─► Pollinations API
   │     ├─ Vision:   /v1/chat/completions
   │     ├─ STT:      /v1/audio/transcriptions
   │     └─ Narrator: /v1/chat/completions
   │
   ├─► History: ./data/history/<sessionId>.json
   ├─► APIServer: REST + Socket.IO
   └─► MovieMCPServer: SSE (/sse) oder stdio
```

**Ablauf einer Session**

1. `POST /api/sessions` (oder MCP `start_movie_session`) startet den Browser und öffnet die URL.
2. Der Narrator erstellt die Session und startet `orchestrator.startAutoCapture()` (Intervall 3000 ms).
3. Jede Runde:
   - Frame aufnehmen (`captureFrameWithTiming`)
   - Vision-Analyse (`createFrameContext`)
   - Untertitel lesen (`captureSubtitles`)
   - Audio aufnehmen und transkribieren (`extractAndTranscribeAudio`)
   - Callback an den Narrator (`setDataListener`)
4. Der Narrator baut einen Prompt aus Bildbeschreibung + Transkript, ruft Gemma und schreibt das Ergebnis in die History.
5. `stop_movie_session` / `DELETE /api/sessions/:id` beendet Loop und Browser.

---

## 3. Installation

**Voraussetzungen**

- **Bun >= 1.1** (installiert, baut und führt TypeScript aus)
- Chrome/Chromium (Puppeteer; ein laufender Chrome auf `http://localhost:9222` wird zuerst genutzt)
- Pollinations API-Key

```bash
bun install
cp .env.example .env        # POLLINATIONS_API_KEY setzen
bun run build
bun run dev
```

Prüfen:

```bash
curl http://localhost:34563/health
```

Es wird **kein** Python, kein FFmpeg und kein Modell-Download mehr benötigt. Das Projekt nutzt Bun statt npm (`bun.lock`).

---

## 4. Konfiguration

| Variable | Default | Bedeutung |
| --- | --- | --- |
| `PORT` | `34563` | API-Port; bei `EADDRINUSE` wird `PORT + 1` probiert |
| `CONTENT_DB_PATH` | `./data/content.db` | SQLite-Datei für gesehenen Inhalt |
| `POLLINATIONS_API_KEY` | – | **Pflicht.** Bearer-Key |
| `POLLINATIONS_API_URL` | `https://gen.pollinations.ai` | API-Basis |
| `POLLINATIONS_VLM_MODEL` | `google/gemma-4-31b-it:turbo` | Vision **und** Narrator |
| `POLLINATIONS_STT_MODEL` | `openai/whisper-large-v3-turbo` | Speech-to-Text |
| `POLLINATIONS_TTS_MODEL` | `microsoft/mai-voice-2.1-flash` | Modell für die Avatar-Sprachausgabe |
| `POLLINATIONS_TTS_VOICE` | `de-DE-Mia` | Stimme für die Avatar-Sprachausgabe |
| `MCP_SOUL_NAME` | `Nyra` | Name in System-Prompt und History |
| `HABITAT_API_URL` | `http://localhost:8080` | Optional, nur `/api/.../analyze` |
| `HABITAT_API_KEY` | – | Optional, Bearer für Habitat |
| `USE_REAL_ANALYSIS` | `true` | `false` = Mock-Antwort in `/api/.../analyze` |

**Hinweise**

- Vision und Narrator teilen ein Modell. Ein Wechsel von `POLLINATIONS_VLM_MODEL` ändert beide.
- Fehlt der Key, startet der Server normal. Vision, STT und Narrator werfen dann einen Fehler; es gibt keinen Mock-Fallback.
- `BROWSER_HEADLESS` und `BROWSER_TIMEOUT` werden **nicht** gelesen. Der Browser startet sichtbar mit 30 s Timeout (siehe `src/index.ts`).

---

## 5. Komponenten

### 5.1 Einstieg (`src/index.ts`)

Startet `NarratorBridge`, `APIServer` und `MovieMCPServer`. Mit `--stdio` werden alle Logs nach stderr umgeleitet, damit das JSON-RPC-Protokoll sauber bleibt.

### 5.2 Browser (`src/browser/integration.ts`)

`BrowserMCPIntegration`

| Methode | Zweck |
| --- | --- |
| `initialize()` | Verbindet zu Chrome `:9222` oder startet Puppeteer |
| `navigateToUrl(url)` | Öffnet URL, schließt Cookie-Banner, klickt Play |
| `captureFrame()` | Screenshot vom Video (Fallback: ganze Seite) |
| `getSubtitles()` | Untertitel aus DOM-Selektoren |
| `getPlaybackState()` | `currentTime`, `duration`, `paused`, `volume` |
| `seekToTime(sec, method)` | `exact`, `keyframes`, `adaptive` |
| `captureAudioContext(ms)` | WebM-Audio über `MediaRecorder` |
| `cleanup()` | Browser schließen |

Der Player-Selektor ist generisch (`video`, AniWorld-Player, YouTube-Caption-Klassen). DRM-Player liefern kein Audio.

### 5.3 Orchestrator (`src/orchestrator/index.ts`)

Hält alle Daten im Prozess:

- `loreStore`, `sceneFusionStore`, `transcriptionStore`, `frameContextStore`
- `activeIntervals` für den Capture-Loop
- `setDataListener()` für den Narrator

Wichtige Methoden: `captureFrameWithTiming`, `captureSubtitles`, `seekToTimeSec`, `createSceneFusion`, `addLoreFact`, `analyzeFrameWithVLM`, `createFrameContext`, `batchAnalyzeFrames`, `transcribeAudioChunk`, `extractAndTranscribeAudio`.

Der Capture-Loop (`startAutoCapture`) startet **einen** Zyklus und plant den nächsten erst nach dessen Ende (`setTimeout`-Kette statt `setInterval`). So überlappen sich Vision, STT und Narrator nicht, und die Einträge bleiben in Video-Reihenfolge. `stopAutoCapture` bricht den laufenden Loop ab; `isAutoCaptureRunning` zeigt den Zustand.

### 5.4 Pollinations-Client (`src/services/pollinationsClient.ts`)

Gemeinsamer HTTP-Client:

- `pollinationsChat()` – Chat Completions, optional mit Bild
- `pollinationsTranscribe()` – multipart Upload an `/v1/audio/transcriptions`
- `getVlmModel()` – ein Modell für Vision und Narrator
- Timeout: 60 s (Chat), 120 s (Transkription)

### 5.5 Vision (`src/services/smolVLM2.ts`)

Klasse `SmolVLM2Service` (Name historisch, kein lokales Modell).

- `analyzeFrame(frame)` → `ImageAnalysisResult`
- `createFrameContext(frame)` → `FrameContext` mit Zeitstempel und Zusammenfassung
- `batchAnalyzeFrames(frames)`

Der Prompt verlangt reines JSON mit `description`, `tags`, `entities`, `textDetected`, `scene`, `mood`, `confidence`. Die Antwort wird tolerant geparst (Code-Fences und Text um das JSON werden entfernt). Das Bild wird als Data-URL gesendet, MIME-Typ aus den Bytes erkannt (PNG/JPEG).

### 5.6 Speech-to-Text (`src/services/parakeetSTT.ts`)

Klasse `ParakeetSTTService` (Name historisch).

- `transcribe(buffer)` / `transcribeAudioBuffer(buffer, {language})`
- `transcribeAudioChunk(chunk)`
- `setLanguage(lang)`, `clearCache()`

Formate werden an den ersten Bytes erkannt: WAV (`RIFF`), MP3 (`ID3`/Frame-Sync), M4A (`ftyp`), sonst WebM. Ergebnisse werden per SHA-256 des Buffers gecacht. `language` geht als Formularfeld mit.

### 5.7 Narrator (`src/bridge/habitatBridge.ts`)

`NarratorBridge`

- `createSession(session)` – Kontext anlegen, History starten, Capture-Loop starten
- `analyzeMovieState(...)` – Prompt aus Vision + Audio, Modell-Call, History-Eintrag
- `processQuery(sessionId, question)` – Chat mit den letzten 5 History-Einträgen
- `getSessionContext(sessionId)` – komplette Timeline

Modell: `POLLINATIONS_VLM_MODEL`, Temperatur 0.7, max. 1024 Tokens.

### 5.8 History (`src/services/historyLogger.ts`)

Schreibt `./data/history/<sessionId>.json` und dieselben Einträge in die SQLite-Datenbank. Die Timeline bleibt nach `videoTimeSec` sortiert, auch wenn ein Eintrag verspätet eintrifft:

```json
{
  "sessionId": "session_...",
  "movieId": "echo_trading",
  "startTime": "2026-12-09T...",
  "timeline": [
    {
      "timestamp": 1765300000000,
      "relativeTime": "01:30",
      "videoTimeSec": 90,
      "soulName": "Nyra",
      "vision": "Ein Mann und eine Frau sitzen in einem Diner...",
      "audio": "Hallo Welt, ich schaue gerade einen Film.",
      "narration": "Einfach nur glücklich, dass ich hier mit dir bin.",
      "importance": 0.9
    }
  ]
}
```

### 5.9 SQLite (`src/services/contentDatabase.ts`)

`ContentDatabase` schreibt gesehenen Inhalt in `./data/content.db` (Bun `bun:sqlite`, WAL-Modus).

| Tabelle | Spalten |
| --- | --- |
| `sessions` | `id`, `movie_id`, `title`, `url`, `started_at`, `ended_at` |
| `watched_content` | `id`, `session_id`, `movie_id`, `video_time_sec`, `caption`, `transcript`, `narration`, `created_at` |

Indizes liegen auf `session_id` und `movie_id`. Die Klasse wird vom `HistoryLogger` gefüllt; ein Datenbankfehler bricht das JSON-Logging nicht ab (nur eine Warnung).

### 5.10 API und MCP

- `src/api/server.ts` – Express + Socket.IO, alle REST-Endpunkte
- `src/mcp/server.ts` – MCP-Server mit SSE (`/sse`, `/message`) und stdio

---

## 6. API-Referenz

Basis: `http://localhost:34563`. Alle Antworten sind JSON, Fehler haben HTTP 500 mit `{ success: false, error }`.

### 6.1 Health

| Methode | Endpoint | Antwort |
| --- | --- | --- |
| GET | `/health` | `{ success, message, timestamp, activeSessions }` |
| GET | `/api/content?movieId=` | `{ success, data: [...], sessions: [...] }` aus SQLite |

### 6.2 Sessions

| Methode | Endpoint | Body |
| --- | --- | --- |
| POST | `/api/sessions` | `{ movieId, title, url }` |
| DELETE | `/api/sessions/:id` | – |
| GET | `/api/sessions/:id/data` | – |

`POST /api/sessions` startet den Browser und den 3-s-Loop sofort.

### 6.3 Playback

| Methode | Endpoint | Body |
| --- | --- | --- |
| GET | `/api/sessions/:id/playback` | – |
| POST | `/api/sessions/:id/seek` | `{ targetTimeSec, method? }` |

`method`: `exact` (Default), `keyframes`, `adaptive` (begrenzt auf gepuffertes Ende).

### 6.4 Frames, Untertitel, Vision

| Methode | Endpoint | Body |
| --- | --- | --- |
| POST | `/api/sessions/:id/frames` | `{}` |
| GET | `/api/sessions/:id/subtitles` | – |
| POST | `/api/sessions/:id/analyze-frame` | – |
| GET | `/api/sessions/:id/frame-contexts` | – |
| POST | `/api/sessions/:id/batch-analyze` | – |

`analyze-frame` nimmt einen neuen Frame auf und analysiert ihn mit Gemma. `batch-analyze` verarbeitet alle Frames der Session.

### 6.5 Audio / STT

| Methode | Endpoint | Body |
| --- | --- | --- |
| POST | `/api/sessions/:id/transcribe` | `{ startTimeSec, durationSec? }` |
| GET | `/api/sessions/:id/transcriptions` | – |
| POST | `/api/sessions/:id/stt-language` | `{ language }` |

### 6.6 Scene Fusions und Lore

| Methode | Endpoint | Body |
| --- | --- | --- |
| POST | `/api/sessions/:id/scene-fusions` | `{ startTimeSec, endTimeSec, frameIds?, subtitleIds? }` |
| GET | `/api/sessions/:id/scene-fusions` | – |
| POST | `/api/sessions/:id/lore` | `{ category, fact, source, referenceIds? }` |
| GET | `/api/sessions/:id/lore?category=` | – |

`category`: `character`, `location`, `object`, `plot`, `trivia`. `source`: `frame`, `subtitle`, `audio`, `scene-fusion`, `manual`.

### 6.7 Analyse und Gespräch

| Methode | Endpoint | Body |
| --- | --- | --- |
| POST | `/api/sessions/:id/analyze` | `{ contentType }` |
| POST | `/api/sessions/:id/conversation` | – |

`contentType`: `frame`, `subtitle`, `audio`. Nur hier wird die optionale Habitat-Integration genutzt, mit Mock-Fallback.

### 6.8 Socket.IO

Client-Events: `join_session(sessionId)`, `leave_session(sessionId)`.

Server-Events: `frame_captured`, `subtitle_captured`, `memory_created`, `seek_completed`, `scene_fusion_created`, `lore_fact_added`, `transcription_completed`, `frame_analyzed`, `batch_analysis_completed`.

---

## 7. MCP-Tools

| Tool | Argumente | Ergebnis |
| --- | --- | --- |
| `start_movie_session` | `movieId`, `title`, `url` | Session-ID |
| `stop_movie_session` | `sessionId` | Session beendet |
| `chat_with_movie` | `sessionId`, `question` | Narrator-Antwort |
| `get_session_context` | `sessionId` | History als JSON |

**Transport**

- SSE: `GET /sse`; Nachrichten an `POST /message` (oder `/sse`). Optional `mcp_soul_name`-Header oder `?soulName=`.
- Stdio: `node dist/index.js --stdio`

---

## 8. Daten & Speicher

**RAM (geht beim Neustart verloren)**

- Sessions (`APIServer.activeSessions`)
- Frame-Kontexte, Transkripte, Lore, Scene Fusions (Maps im `Orchestrator`)
- STT-Cache (SHA-256 → Ergebnis)

**Datei**

- `./data/history/<sessionId>.json` – Vision, Audio, Narration pro Zyklus, nach Video-Zeit sortiert
- `./data/content.db` – SQLite mit `sessions` und `watched_content`
- `data/` ist in `.gitignore`

**Abfragen**

```bash
curl 'http://localhost:34563/api/content?movieId=echo_trading'
bun -e 'import {Database} from "bun:sqlite"; const db=new Database("./data/content.db"); console.log(db.query("SELECT COUNT(*) AS n FROM watched_content").get())'
```

---

## 9. Fehlerverhalten & Grenzen

- **Kein Mock-Fallback** für Vision/STT/Narrator. Fehler gehen als HTTP 500 oder als MCP-`isError` zurück.
- **Kein Key** → `POLLINATIONS_API_KEY fehlt. Setze den Key in der Umgebung.`
- **DRM** (Netflix, Disney+) → `captureStream()` liefert kein Audio; STT entfällt.
- **Browser sichtbar**, Timeout 30 s, keine Headless-Option über ENV.
- **Untertitel** hängen vom Player-DOM ab; manche Player liefern keine.
- **Lore und Scene Fusions** liegen nur im RAM; gesehener Inhalt liegt in SQLite.
- **Keine Tests**, kein Auth, kein Rate-Limit.
- **Python-Worker entfernt.** Namen wie `SmolVLM2Service` und `ParakeetSTTService` sind historisch.

---

## 10. Entwicklung

```bash
bun run dev        # Bun führt src/index.ts direkt aus
bun run watch      # Neustart bei Änderungen
bun run build      # tsc → dist/
bun run start      # bun dist/index.js
bun run typecheck  # tsc --noEmit
```

**Struktur**

```
src/
├── index.ts
├── api/server.ts
├── mcp/server.ts
├── browser/integration.ts
├── orchestrator/index.ts
├── bridge/habitatBridge.ts
├── services/
│   ├── pollinationsClient.ts
│   ├── smolVLM2.ts
│   ├── parakeetSTT.ts
│   ├── historyLogger.ts
│   └── contentDatabase.ts
├── habitat/integration.ts
└── types/index.ts
dashboard/    # React + Vite, separat starten
docs/         # Dokumentation
```

**Dashboard**

```bash
cd dashboard && bun install && bun run dev   # http://localhost:5173
```

Das Dashboard ruft fest `http://localhost:34563` auf. Der API-Server muss laufen. Der API-Server liefert das Dashboard nicht aus.

**Troubleshooting**

| Problem | Lösung |
| --- | --- |
| `Port 34563 ist bereits belegt` | Prozess beenden oder `PORT` setzen |
| Vision/STT schlägt fehl | `POLLINATIONS_API_KEY` prüfen |
| Kein Video gefunden | Player-Selektor in `browser/integration.ts` prüfen |
| Kein Audio | DRM-Stream; nur ohne DRM möglich |
| Browser startet nicht | Chrome auf `:9222` starten oder Puppeteer-Browser zulassen |
