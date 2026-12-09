/**
 * SmolVLM2 Service
 * Vision / image understanding via Pollinations API
 * Default model: google/gemma-4-31b-it:turbo (override: POLLINATIONS_VLM_MODEL)
 */

import {
  VLMConfig,
  ImageAnalysisResult,
  FrameContext,
  FrameData,
} from "../types/index.js";
import {
  ChatMessage,
  getVlmModel,
  hasPollinationsKey,
  pollinationsChat,
} from "./pollinationsClient.js";

const SYSTEM_PROMPT = `Du analysierst Frames aus einem Film für eine KI-Partnerin, die den Film gemeinsam mit dem Nutzer schaut.
Antworte ausschließlich mit einem JSON-Objekt in genau dieser Form:
{
  "description": "kurze Beschreibung der Szene auf Deutsch",
  "tags": ["stichwort", "stichwort"],
  "entities": [{"type": "person|object|location|text", "label": "Name", "confidence": 0.0}],
  "textDetected": ["sichtbarer Text im Bild"],
  "scene": "Szene in wenigen Worten",
  "mood": "Stimmung in wenigen Worten",
  "confidence": 0.0
}
Kein Markdown, kein Text vor oder nach dem JSON.`;

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

export class SmolVLM2Service {
  private config: VLMConfig;
  private modelName: string;
  private initialized: boolean = false;

  constructor(config?: Partial<VLMConfig>) {
    this.config = {
      modelName: config?.modelName || getVlmModel(),
      device: config?.device || "cpu",
      dtype: config?.dtype || "q4",
      maxTokens: config?.maxTokens || 512,
      temperature: config?.temperature ?? 0.3,
    };
    this.modelName = getVlmModel();
  }

  async initialize(): Promise<void> {
    if (!hasPollinationsKey()) {
      console.warn(
        "⚠️ [SmolVLM2] POLLINATIONS_API_KEY fehlt - Bildanalyse wird fehlschlagen.",
      );
    }
    this.initialized = true;
  }

  async analyzeFrame(frame: FrameData): Promise<ImageAnalysisResult> {
    if (!this.initialized) {
      await this.initialize();
    }

    console.log(
      `📸 [Vision] Analysiere Frame ${frame.id} über Pollinations (${this.modelName})...`,
    );

    const messages: ChatMessage[] = [
      { role: "system", content: SYSTEM_PROMPT },
      {
        role: "user",
        content: [
          { type: "text", text: this.getAnalysisPrompt() },
          {
            type: "image_url",
            image_url: { url: this.toImageDataUrl(frame.imageData) },
          },
        ],
      },
    ];

    const response = await pollinationsChat({
      model: this.modelName,
      messages,
      temperature: this.config.temperature,
      maxTokens: this.config.maxTokens,
    });

    return this.parseAnalysis(response, frame);
  }

  private toImageDataUrl(imageData: string): string {
    const head = Buffer.from(imageData.slice(0, 24), "base64");
    const isJpeg = head[0] === 0xff && head[1] === 0xd8;
    const mime = isJpeg ? "image/jpeg" : "image/png";
    return `data:${mime};base64,${imageData}`;
  }

  private parseAnalysis(raw: string, frame: FrameData): ImageAnalysisResult {
    const cleaned = raw.replace(/```json/gi, "").replace(/```/g, "").trim();
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");

    let parsed: Record<string, unknown> | null = null;
    if (start !== -1 && end > start) {
      try {
        parsed = JSON.parse(cleaned.slice(start, end + 1)) as Record<
          string,
          unknown
        >;
      } catch {
        parsed = null;
      }
    }

    const metadata: Record<string, unknown> = {
      model: this.modelName,
      provider: "pollinations",
      timestamp: Date.now(),
      frameId: frame.id,
    };

    if (!parsed) {
      return {
        description: cleaned.slice(0, 1000) || `Frame ${frame.id}`,
        tags: [],
        entities: [],
        textDetected: [],
        scene: "unknown",
        mood: "unknown",
        confidence: 0.5,
        metadata,
      };
    }

    const description =
      typeof parsed["description"] === "string" && parsed["description"].trim()
        ? parsed["description"]
        : cleaned.slice(0, 1000);
    const scene =
      typeof parsed["scene"] === "string" ? parsed["scene"] : "unknown";
    const mood = typeof parsed["mood"] === "string" ? parsed["mood"] : undefined;
    const confidence =
      typeof parsed["confidence"] === "number" ? parsed["confidence"] : 0.7;

    const entities = Array.isArray(parsed["entities"])
      ? parsed["entities"]
          .filter(
            (item): item is Record<string, unknown> =>
              typeof item === "object" && item !== null,
          )
          .map((item) => ({
            type: typeof item["type"] === "string" ? item["type"] : "object",
            label: typeof item["label"] === "string" ? item["label"] : "",
            confidence:
              typeof item["confidence"] === "number" ? item["confidence"] : 0.5,
          }))
          .filter((item) => item.label.length > 0)
      : [];

    const textDetected =
      toStringArray(parsed["textDetected"]).length > 0
        ? toStringArray(parsed["textDetected"])
        : toStringArray(parsed["text_detected"]);

    return {
      description,
      tags: toStringArray(parsed["tags"]),
      entities,
      textDetected,
      scene,
      ...(mood !== undefined ? { mood } : {}),
      confidence,
      metadata,
    };
  }

  private getAnalysisPrompt(): string {
    return `Analysiere dieses Video-Frame. Beschreibe:
1. Die Hauptszene und visuelle Elemente
2. Erkannte Personen, Objekte und Text
3. Stimmung und visuelle Qualität
4. Relevante Details für die Film-Analyse`;
  }

  async createFrameContext(frame: FrameData): Promise<FrameContext> {
    console.log(`📸 Erstelle Frame-Kontext: ${frame.id}`);

    const analysis = await this.analyzeFrame(frame);
    const timestamp = frame.videoTimeSec ?? frame.timestamp / 1000;

    const context: FrameContext = {
      frameId: frame.id,
      timestamp: timestamp,
      analysis: analysis,
      keyObjects: analysis.entities.map((e) => e.label).slice(0, 5),
      textContent: analysis.textDetected,
      summarization: this.createSummarization(analysis, timestamp),
    };

    return context;
  }

  private createSummarization(
    analysis: ImageAnalysisResult,
    timestamp: number,
  ): string {
    const timeStr = this.formatTimestamp(timestamp);
    const tags = analysis.tags.join(", ");

    return `[${timeStr}] ${analysis.scene} - ${analysis.description.substring(0, 100)}... (Tags: ${tags})`;
  }

  private formatTimestamp(seconds: number): string {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  }

  async batchAnalyzeFrames(frames: FrameData[]): Promise<FrameContext[]> {
    console.log(`📸 Batch-Analyse von ${frames.length} Frames...`);

    const contexts: FrameContext[] = [];

    for (const frame of frames) {
      try {
        const context = await this.createFrameContext(frame);
        contexts.push(context);
      } catch (error) {
        console.error(`❌ Fehler bei Frame ${frame.id}:`, error);
      }
    }

    console.log(`📸 ${contexts.length} Frames analysiert`);
    return contexts;
  }

  getConfig(): VLMConfig {
    return { ...this.config };
  }

  isInitialized(): boolean {
    return this.initialized;
  }
}

export default SmolVLM2Service;
