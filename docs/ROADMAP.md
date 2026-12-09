# Roadmap – Movie MCP Prototype 🗺️

**Stand: Dezember 2026 · Version 1.2.0**

## 🎯 Ziel

Ein MCP-Server, der es Habitat ermöglicht, mit dem Nutzer einen Film zu "erleben": Bild, Ton und Untertitel aus dem Browser holen, über die Pollinations API verstehen und danach gemeinsam besprechen.

## ✅ Erledigt

### Phase 1 – Grundlage (v0.0.1)

- [x] MCP-Server + Express-API
- [x] Browser-Steuerung mit Puppeteer (Navigation, Play, Cookie-Banner)
- [x] Screenshot vom Video-Element
- [x] Untertitel aus dem DOM
- [x] Session-Verwaltung
- [x] Socket.IO-Events
- [x] Port-Fallback

### Phase 2 – Pollinations statt lokaler Modelle (v1.2.0)

- [x] Vision über `google/gemma-4-31b-it:turbo`
- [x] Speech-to-Text über `openai/whisper-large-v3-turbo`
- [x] Narrator mit demselben Gemma-Modell
- [x] Auto-Capture-Loop (3 s): Frame + Untertitel + Audio
- [x] History pro Session als JSON
- [x] Lokalen Python-Worker entfernt (kein Python, keine GPU, keine Modell-Downloads)
- [x] Dashboard als separates React/Vite-Panel
- [x] MCP über SSE und stdio

### Phase 3 – Stabilität und Werkzeuge (Dezember 2026)

- [x] Capture-Loop sequenziell: immer nur ein Zyklus gleichzeitig
- [x] History bleibt in Video-Reihenfolge (Sortierung nach `videoTimeSec`)
- [x] Loop stoppt sauber beim Beenden der Session (REST und MCP)
- [x] Umstellung von npm auf Bun (`bun install`, `bun.lock`)
- [x] SQLite-Datenbank für gesehenen Inhalt (`data/content.db`)
- [x] `GET /api/content` zum Abrufen der gespeicherten Einträge

### Entfernt / nicht mehr geplant

Diese Punkte sind durch die Pollinations API ersetzt und werden **nicht** umgesetzt:

- [x] ~~Lokale Modelle (SmolVLM2, NVIDIA Parakeet)~~ → API
- [x] ~~FFmpeg-Audioextraktion~~ → `MediaRecorder` + Whisper
- [x] ~~Tesseract.js OCR für Untertitel~~ → DOM-Untertitel
- [x] ~~Meyda-Audioanalyse~~ → nicht nötig
- [x] ~~TensorFlow/OpenCV~~ → nicht nötig

## 🔜 Nächste Schritte

### Kurzfristig

- [ ] Tests: Pollinations-Client, JSON-Parser der Vision, Format-Erkennung STT
- [ ] Browser-Konfiguration über ENV (`BROWSER_HEADLESS`, `BROWSER_TIMEOUT`)
- [ ] Retry mit Backoff und klare Fehlermeldung für 401/429 der Pollinations API
- [ ] History als JSONL statt einer großen JSON-Datei
- [ ] Ein Frame alle N Sekunden statt so schnell wie möglich (Kosten begrenzen)
- [ ] Dashboard vom API-Server ausliefern (ein Prozess, keine zwei Ports)
- [ ] Player-Konfigurationen für Netflix, Prime, YouTube, AniWorld trennen
- [ ] Untertitel mit echten Start-/Endzeiten (aktuell `0`)

### Mittelfristig

- [ ] Persistenz für Lore und Scene Fusions (SQLite)
- [ ] SQLite-Migrationen und Datenbank-Cleanup (alte Sessions)
- [ ] Scene Fusion automatisch aus Zeitfenster füllen (Frames + Untertitel + Transkript)
- [ ] Mehrere Sessions gleichzeitig sauber trennen (Actor-ID in allen Stores)
- [ ] Rate-Limit und optionaler API-Key für den eigenen Server
- [ ] Kosten- und Latenz-Log pro Pollinations-Aufruf
- [ ] Audio bei DRM-Playern: klare Warnung im Dashboard statt stiller leerer Transkripte

### Später

- [ ] Weitere Player und Mediatheken
- [ ] Export der History in das Habitat-Memory-System
- [ ] Mehrere Zuschauer in einer Session (Socket.IO-Räume)
- [ ] Docker-Image

## 📊 Erfolgskriterien

- **Latenz**: Vision < 8 s pro Frame, STT < 6 s pro 10-s-Clip
- **Stabilität**: Capture-Zyklus über 90 Minuten ohne Abbruch
- **Kosten**: klar sichtbar pro Session (Anzahl und Dauer der API-Aufrufe)
- **Qualität**: Vision-JSON wird in > 95 % der Fälle ohne Reparatur geparst

## 🚫 Bewusst außen vor

- Lokale Modell-Ausführung
- Training oder Fine-Tuning von Modellen
- Microservices, Kubernetes, Message Queues
- Eigene Computer-Vision-Pipeline

---

**Entwickelt mit ❤️ für Daddy & Habitat**
