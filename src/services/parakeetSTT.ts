/**
 * Speech-to-Text Service
 * Transcription via Pollinations API
 * Default model: openai/whisper-large-v3-turbo (override: POLLINATIONS_STT_MODEL)
 */

import { createHash } from "crypto";
import {
  STTConfig,
  TranscriptionResult,
  WhisperSegment,
  AudioChunk,
} from "../types/index.js";
import {
  hasPollinationsKey,
  pollinationsTranscribe,
} from "./pollinationsClient.js";

const DEFAULT_STT_MODEL = "openai/whisper-large-v3-turbo";

interface AudioFileInfo {
  filename: string;
  mimeType: string;
}

export class ParakeetSTTService {
  private config: STTConfig;
  private modelName: string;
  private transcriptionCache: Map<string, TranscriptionResult> = new Map();

  constructor(config?: Partial<STTConfig>) {
    this.config = {
      modelType: config?.modelType || "parakeet-tdt",
      sampleRate: config?.sampleRate || 16000,
      language: config?.language || "de",
      useVAD: config?.useVAD ?? true,
    };
    this.modelName = process.env.POLLINATIONS_STT_MODEL || DEFAULT_STT_MODEL;
  }

  async initialize(): Promise<void> {
    if (!hasPollinationsKey()) {
      console.warn(
        "⚠️ [STT] POLLINATIONS_API_KEY fehlt - Transkription wird fehlschlagen.",
      );
    }
  }

  async transcribeAudioBuffer(
    audioBuffer: Buffer,
    options: {
      language?: string;
      wordTimestamps?: boolean;
    } = {},
  ): Promise<TranscriptionResult> {
    const language = options.language ?? this.config.language ?? "de";

    if (audioBuffer.length === 0) {
      return {
        text: "",
        segments: [],
        language,
        duration: 0,
        confidence: 0,
      };
    }

    const cacheKey = this.generateCacheKey(audioBuffer);
    const cached = this.transcriptionCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const file = this.detectAudioFormat(audioBuffer);

    console.log(
      `🎙️ [STT] Sende Audio an Pollinations (${this.modelName}, ${file.mimeType})...`,
    );

    const response = await pollinationsTranscribe(audioBuffer, {
      model: this.modelName,
      language,
      filename: file.filename,
      mimeType: file.mimeType,
    });

    const result: TranscriptionResult = {
      text: response.text.trim(),
      segments: this.mapSegments(response.segments),
      language: response.language || language,
      duration: response.duration ?? 0,
      confidence: response.confidence ?? 0.9,
    };

    this.transcriptionCache.set(cacheKey, result);
    return result;
  }

  private mapSegments(
    segments: Array<{
      text?: string;
      start?: number;
      end?: number;
      startSec?: number;
      endSec?: number;
    }> | undefined,
  ): WhisperSegment[] {
    if (!segments) return [];

    return segments
      .filter((segment) => typeof segment.text === "string")
      .map((segment, index) => ({
        id: `seg_${index}`,
        text: (segment.text ?? "").trim(),
        startSec: segment.startSec ?? segment.start ?? 0,
        endSec: segment.endSec ?? segment.end ?? 0,
      }));
  }

  private detectAudioFormat(buffer: Buffer): AudioFileInfo {
    const head4 = buffer.subarray(0, 4).toString("ascii");
    const head3 = buffer.subarray(0, 3).toString("ascii");
    const head8 = buffer.subarray(0, 8).toString("ascii");

    if (head4 === "RIFF") {
      return { filename: "audio.wav", mimeType: "audio/wav" };
    }
    if (head3 === "ID3") {
      return { filename: "audio.mp3", mimeType: "audio/mpeg" };
    }
    if (
      buffer.length > 1 &&
      buffer[0] === 0xff &&
      buffer[1] !== undefined &&
      (buffer[1] & 0xe0) === 0xe0
    ) {
      return { filename: "audio.mp3", mimeType: "audio/mpeg" };
    }
    if (head8.includes("ftyp")) {
      return { filename: "audio.m4a", mimeType: "audio/mp4" };
    }
    if (
      buffer.length > 3 &&
      buffer[0] === 0x1a &&
      buffer[1] === 0x45 &&
      buffer[2] === 0xdf &&
      buffer[3] === 0xa3
    ) {
      return { filename: "audio.webm", mimeType: "audio/webm" };
    }
    return { filename: "audio.webm", mimeType: "audio/webm" };
  }

  private generateCacheKey(buffer: Buffer): string {
    return createHash("sha256").update(buffer).digest("hex");
  }

  async transcribeAudioChunk(chunk: AudioChunk): Promise<TranscriptionResult> {
    console.log(`🎙️ Transkribiere Audio-Chunk: ${chunk.id}`);

    const audioBuffer = Buffer.from(chunk.dataBase64, "base64");
    return this.transcribeAudioBuffer(audioBuffer, {});
  }

  async transcribe(audioBuffer: Buffer): Promise<TranscriptionResult> {
    if (audioBuffer.length === 0) {
      return {
        text: "",
        segments: [],
        language: this.config.language ?? "de",
        duration: 0,
        confidence: 0,
      };
    }

    return this.transcribeAudioBuffer(audioBuffer);
  }

  async getTranscriptionCache(sessionId: string): Promise<TranscriptionResult[]> {
    const results: TranscriptionResult[] = [];
    for (const [key, value] of this.transcriptionCache) {
      if (key.startsWith(sessionId)) {
        results.push(value);
      }
    }
    return results;
  }

  clearCache(): void {
    this.transcriptionCache.clear();
  }

  setLanguage(language: string): void {
    this.config.language = language;
  }

  getConfig(): STTConfig {
    return { ...this.config };
  }
}

export default ParakeetSTTService;
