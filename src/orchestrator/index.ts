import { BrowserMCPIntegration } from "../browser/integration.js";
import { ParakeetSTTService } from "../services/parakeetSTT.js";
import { SmolVLM2Service } from "../services/smolVLM2.js";
import {
  FrameData,
  SubtitleData,
  SceneFusion,
  LoreFact,
  WhisperSegment,
  MovieSession,
  AudioChunk,
  LoreFactCategory,
  TranscriptionResult,
  ImageAnalysisResult,
  FrameContext,
} from "../types/index.js";

interface CaptureLoop {
  timer: NodeJS.Timeout | null;
  cancelled: boolean;
}

export class Orchestrator {
  public browser: BrowserMCPIntegration;
  public sttService: ParakeetSTTService;
  public vlmService: SmolVLM2Service;
  private loreStore: Map<string, LoreFact[]> = new Map();
  private sceneFusionStore: Map<string, SceneFusion[]> = new Map();
  private transcriptionStore: Map<string, TranscriptionResult[]> = new Map();
  private frameContextStore: Map<string, FrameContext[]> = new Map();
  private activeLoops: Map<string, CaptureLoop> = new Map();
  private onDataCaptured?: (
    sessionId: string,
    data: {
      frame?: FrameContext;
      frameRaw?: FrameData;
      subtitles?: SubtitleData[];
      transcription?: TranscriptionResult;
    },
  ) => Promise<void>;

  constructor(browser: BrowserMCPIntegration) {
    this.browser = browser;
    this.sttService = new ParakeetSTTService();
    this.vlmService = new SmolVLM2Service();
  }

  /**
   * Initialisiert alle lokalen Modelle
   */
  async initialize(): Promise<void> {
    console.error('🧠 [Orchestrator] Initialisiere KI-Services (Pollinations)...');
    await Promise.all([
      this.sttService.initialize ? this.sttService.initialize() : Promise.resolve(),
      this.vlmService.initialize ? this.vlmService.initialize() : Promise.resolve()
    ]);
    console.error('✅ [Orchestrator] KI-Services sind einsatzbereit.');
  }

  async captureFrameWithTiming(session: MovieSession): Promise<FrameData> {
    const frame = await this.browser.captureFrame();
    return {
      ...frame,
      movieId: session.movieId,
      capturedAtWallTimeMs: Date.now(),
      videoTimeSec: frame.videoTimeSec ?? frame.timestamp / 1000,
    };
  }

  async captureSubtitles(session: MovieSession): Promise<SubtitleData[]> {
    const subs = await this.browser.getSubtitles();
    if (!subs) return [];
    return subs.map((s, idx) => ({
      ...s,
      movieId: session.movieId,
      id: s.id ?? `subtitle_${Date.now()}_${idx}`,
    }));
  }

  async seekToTimeSec(
    targetSec: number,
    method: "exact" | "keyframes" | "adaptive" = "exact",
  ): Promise<void> {
    await this.browser.seekToTime(targetSec, method);
  }

  async createSceneFusion(params: {
    session: MovieSession;
    startTimeSec: number;
    endTimeSec: number;
    frameIds: string[];
    subtitleIds: string[];
    whisperSegments?: WhisperSegment[];
  }): Promise<SceneFusion> {
    // Standalone: Wir aggregieren nur die Daten, die Analyse erfolgt bei Bedarf über die Bridge
    const fusion: SceneFusion = {
      id: `scene_fusion_${Date.now()}`,
      movieId: params.session.movieId,
      sessionId: params.session.id,
      startTimeSec: params.startTimeSec,
      endTimeSec: params.endTimeSec,
      synopsis: "Szenen-Zusammenfassung (Standalone-Modus)",
      frameIds: params.frameIds,
      subtitleIds: params.subtitleIds,
      whisperSegments: params.whisperSegments ?? [],
      confidence: 1.0,
      createdAt: new Date(),
    };

    const existing = this.sceneFusionStore.get(params.session.id) || [];
    existing.push(fusion);
    this.sceneFusionStore.set(params.session.id, existing);

    return fusion;
  }

  async addLoreFact(params: {
    session: MovieSession;
    category: LoreFactCategory;
    fact: string;
    source: LoreFact["source"];
    referenceIds?: string[];
  }): Promise<LoreFact> {
    const validatedCategory = this.validateLoreCategory(params.category);

    const loreFact: LoreFact = {
      id: `lore_${Date.now()}`,
      movieId: params.session.movieId,
      sessionId: params.session.id,
      category: validatedCategory,
      fact: params.fact,
      source: params.source,
      referenceIds: params.referenceIds ?? [],
      createdAt: new Date(),
    };

    const existing = this.loreStore.get(params.session.id) || [];
    existing.push(loreFact);
    this.loreStore.set(params.session.id, existing);

    return loreFact;
  }

  private validateLoreCategory(category: string): LoreFactCategory {
    const validCategories: Record<string, LoreFactCategory> = {
      character: "character",
      location: "location",
      object: "object",
      plot: "plot",
      trivia: "trivia",
    };
    return validCategories[category] || "trivia";
  }

  async getLoreFacts(
    sessionId: string,
    category?: LoreFactCategory,
  ): Promise<LoreFact[]> {
    const facts = this.loreStore.get(sessionId) || [];
    if (category) {
      return facts.filter((f) => f.category === category);
    }
    return facts;
  }

  async getSceneFusions(sessionId: string): Promise<SceneFusion[]> {
    return this.sceneFusionStore.get(sessionId) || [];
  }

  async analyzeFrameWithVLM(frame: FrameData): Promise<ImageAnalysisResult> {
    console.error(`📸 Analysiere Frame mit SmolVLM2: ${frame.id}`);
    const result = await this.vlmService.analyzeFrame(frame);

    const existing = this.frameContextStore.get(frame.movieId) || [];
    const context: FrameContext = {
      frameId: frame.id,
      timestamp: frame.videoTimeSec ?? frame.timestamp / 1000,
      analysis: result,
      keyObjects: result.entities.map((e) => e.label).slice(0, 5),
      textContent: result.textDetected,
      summarization: `Frame ${frame.id}: ${result.description.substring(0, 100)}`,
    };
    existing.push(context);
    this.frameContextStore.set(frame.movieId, existing);

    return result;
  }

  async createFrameContext(frame: FrameData): Promise<FrameContext> {
    return this.vlmService.createFrameContext(frame);
  }

  async batchAnalyzeFrames(frames: FrameData[]): Promise<FrameContext[]> {
    return this.vlmService.batchAnalyzeFrames(frames);
  }

  async getFrameContexts(movieId: string): Promise<FrameContext[]> {
    return this.frameContextStore.get(movieId) || [];
  }

  async transcribeAudioChunk(chunk: AudioChunk): Promise<TranscriptionResult> {
    console.error(`🎙️ Transkribiere Audio-Chunk im Orchestrator: ${chunk.id}`);
    const result = await this.sttService.transcribeAudioChunk(chunk);

    const existing = this.transcriptionStore.get(chunk.movieId) || [];
    existing.push(result);
    this.transcriptionStore.set(chunk.movieId, existing);

    return result;
  }

  async extractAndTranscribeAudio(
    session: MovieSession,
    startTimeSec: number,
    durationSec: number,
  ): Promise<TranscriptionResult> {
    const audioBuffer = (await this.browser.captureAudioContext(durationSec * 1000)) || Buffer.alloc(0);
    const result = await this.sttService.transcribe(audioBuffer);

    if (result.text) {
      const existing = this.transcriptionStore.get(session.movieId) || [];
      existing.push(result);
      this.transcriptionStore.set(session.movieId, existing);
    }

    return result;
  }

  async getTranscriptions(movieId: string): Promise<TranscriptionResult[]> {
    return this.transcriptionStore.get(movieId) || [];
  }

  setSTTLanguage(language: string): void {
    this.sttService.setLanguage(language);
  }

  /**
   * Registriert einen Callback für extrahierte Daten
   */
  setDataListener(
    callback: (
      sessionId: string,
      data: {
        frame?: FrameContext;
        frameRaw?: FrameData;
        subtitles?: SubtitleData[];
        transcription?: TranscriptionResult;
      },
    ) => Promise<void>,
  ) {
    this.onDataCaptured = callback;
  }

  /**
   * Startet den automatischen Extraktions-Loop (Phase 1: Eye).
   * Es läuft immer nur ein Zyklus. Der nächste startet erst nach dem Ende
   * des vorherigen, damit Frames und History in Video-Reihenfolge bleiben.
   */
  async startAutoCapture(
    session: MovieSession,
    intervalMs: number = 3000,
  ): Promise<void> {
    if (this.activeLoops.has(session.id)) {
      console.error(`ℹ️ Capture-Loop läuft bereits für Session ${session.id}`);
      return;
    }

    console.error(
      `🎬 Starte automatischen Capture-Loop (Intervall: ${intervalMs}ms) für Session ${session.id}`,
    );

    const loop: CaptureLoop = { timer: null, cancelled: false };
    this.activeLoops.set(session.id, loop);

    const run = async (): Promise<void> => {
      if (loop.cancelled) return;
      if (!session.isActive) {
        this.stopAutoCapture(session.id);
        return;
      }

      const startedAt = Date.now();

      try {
        await this.runCaptureCycle(session);
      } catch (error) {
        if (loop.cancelled) return;
        console.error(
          `❌ Fehler im Capture-Cycle für Session ${session.id}:`,
          error,
        );
      }

      if (loop.cancelled || !this.activeLoops.has(session.id)) return;

      const waitMs = Math.max(0, intervalMs - (Date.now() - startedAt));
      loop.timer = setTimeout(() => {
        void run();
      }, waitMs);
    };

    // Erster Zyklus startet sofort, danach sequenziell weiter.
    void run();
  }

  /**
   * Stoppt den automatischen Extraktions-Loop
   */
  stopAutoCapture(sessionId: string): void {
    const loop = this.activeLoops.get(sessionId);
    if (!loop) return;

    loop.cancelled = true;
    if (loop.timer) clearTimeout(loop.timer);
    this.activeLoops.delete(sessionId);
    console.error(`🛑 Capture-Loop für Session ${sessionId} gestoppt.`);
  }

  isAutoCaptureRunning(sessionId: string): boolean {
    return this.activeLoops.has(sessionId);
  }

  /**
   * Ein einzelner Durchlauf der Daten-Extraktion
   */
  private async runCaptureCycle(session: MovieSession): Promise<void> {
    if (!session.isActive) {
      this.stopAutoCapture(session.id);
      return;
    }

    console.error(`📸 [Loop] Extrahiere Daten für ${session.movieId}...`);

    try {
      // 1. Frame erfassen und analysieren (VLM)
      const frameData = await this.captureFrameWithTiming(session);
      const frameContext = await this.createFrameContext(frameData);

      // Im Store sichern
      const existingFrames = this.frameContextStore.get(session.movieId) || [];
      existingFrames.push(frameContext);
      this.frameContextStore.set(session.movieId, existingFrames);

      // 3. Audio extrahieren und transkribieren
      let transcription: TranscriptionResult | undefined;
      try {
        transcription = await this.extractAndTranscribeAudio(session, frameData.videoTimeSec || 0, 3);
      } catch (audioErr) {
        console.warn('⚠️ Audio-Extraktion fehlgeschlagen, fahre ohne Audio fort:', audioErr);
      }

      // 4. Listener benachrichtigen (speist die Bridge)
      if (this.onDataCaptured) {
        const subtitles = await this.captureSubtitles(session);
        const captureData: any = {
          frame: frameContext,
          frameRaw: frameData,
          subtitles: subtitles || [],
        };
        
        if (transcription) {
          captureData.transcription = transcription;
        }

        await this.onDataCaptured(session.id, captureData);
      }

      console.error(`✅ [Loop] Zyklus abgeschlossen für ${session.movieId}`);
    } catch (error) {
      // Nach stopAutoCapture (z. B. Browser geschlossen) nicht mehr meckern.
      if (this.activeLoops.has(session.id)) {
        console.error(`❌ [Loop] Kritischer Fehler im Zyklus:`, error);
      }
    }
  }
}
