/**
 * Shared Pollinations API client
 * Base URL: https://gen.pollinations.ai
 * Auth: POLLINATIONS_API_KEY (Bearer token)
 *
 * Used for:
 * - Vision / image understanding via /v1/chat/completions (image_url input)
 * - Speech-to-text via /v1/audio/transcriptions (multipart form data)
 * - Text-to-speech via /audio/{text} (avatar voice)
 */

export interface ChatTextPart {
  type: "text";
  text: string;
}

export interface ChatImagePart {
  type: "image_url";
  image_url: { url: string };
}

export type ChatContentPart = ChatTextPart | ChatImagePart;

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | ChatContentPart[];
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
}

export interface TranscriptionOptions {
  model: string;
  language?: string;
  filename?: string;
  mimeType?: string;
}

export interface TranscriptionSegmentResponse {
  text?: string;
  start?: number;
  end?: number;
  startSec?: number;
  endSec?: number;
}

export interface TranscriptionResponse {
  text: string;
  language?: string;
  duration?: number;
  confidence?: number;
  segments?: TranscriptionSegmentResponse[];
}

interface ChatCompletionResponse {
  choices?: Array<{ message?: { content?: string } }>;
}

export const DEFAULT_VLM_MODEL = "google/gemma-4-31b-it:turbo";
export const DEFAULT_TTS_MODEL = "microsoft/mai-voice-2.1-flash";
export const DEFAULT_TTS_VOICE = "de-DE-Mia";

/**
 * Model for vision analysis and for the narrator.
 * Both use the same model, so one env var controls them together.
 */
export function getVlmModel(): string {
  return process.env.POLLINATIONS_VLM_MODEL || DEFAULT_VLM_MODEL;
}

export function getTtsModel(): string {
  return process.env.POLLINATIONS_TTS_MODEL || DEFAULT_TTS_MODEL;
}

export function getTtsVoice(): string {
  return process.env.POLLINATIONS_TTS_VOICE || DEFAULT_TTS_VOICE;
}

export function pollinationsApiBase(): string {
  return (process.env.POLLINATIONS_API_URL || "https://gen.pollinations.ai").replace(/\/+$/, "");
}

export function getPollinationsKey(): string {
  return process.env.POLLINATIONS_API_KEY || process.env.POLLINATIONS_TOKEN || "";
}

export function hasPollinationsKey(): boolean {
  return getPollinationsKey().length > 0;
}

async function errorText(res: Response): Promise<string> {
  const body = await res.text().catch(() => "");
  return `HTTP ${res.status} ${res.statusText}${body ? ` - ${body.slice(0, 500)}` : ""}`;
}

/**
 * Chat completion with optional image input. Returns the assistant text.
 */
export async function pollinationsChat(request: ChatRequest): Promise<string> {
  const key = getPollinationsKey();
  if (!key) {
    throw new Error(
      "POLLINATIONS_API_KEY fehlt. Setze den Key in der Umgebung.",
    );
  }

  const body: Record<string, unknown> = {
    model: request.model,
    messages: request.messages,
  };
  if (request.temperature !== undefined) body["temperature"] = request.temperature;
  if (request.maxTokens !== undefined) body["max_tokens"] = request.maxTokens;

  const res = await fetch(`${pollinationsApiBase()}/v1/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });

  if (!res.ok) {
    throw new Error(`Pollinations Chat fehlgeschlagen: ${await errorText(res)}`);
  }

  const data = (await res.json()) as ChatCompletionResponse;
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("Pollinations Chat lieferte eine leere Antwort.");
  }
  return content;
}

export interface SpeechOptions {
  model?: string;
  voice?: string;
  responseFormat?: "mp3" | "wav" | "opus" | "aac" | "flac" | "pcm";
}

export interface SpeechAudio {
  audio: Buffer;
  contentType: string;
}

/**
 * Text-to-speech via the simple URL endpoint: GET /audio/{text}.
 * Default model: microsoft/mai-voice-2.1-flash, default voice: de-DE-Mia.
 */
export async function pollinationsSpeech(
  text: string,
  options: SpeechOptions = {},
): Promise<SpeechAudio> {
  const key = getPollinationsKey();
  if (!key) {
    throw new Error(
      "POLLINATIONS_API_KEY fehlt. Setze den Key in der Umgebung.",
    );
  }

  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error("Kein Text für die Sprachausgabe.");
  }

  const url = new URL(`${pollinationsApiBase()}/audio/${encodeURIComponent(trimmed)}`);
  url.searchParams.set("model", options.model ?? getTtsModel());
  url.searchParams.set("voice", options.voice ?? getTtsVoice());
  url.searchParams.set("response_format", options.responseFormat ?? "mp3");

  const res = await fetch(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(120000),
  });

  if (!res.ok) {
    throw new Error(`Pollinations TTS fehlgeschlagen: ${await errorText(res)}`);
  }

  const audio = Buffer.from(await res.arrayBuffer());
  if (audio.length === 0) {
    throw new Error("Pollinations TTS lieferte kein Audio.");
  }

  return {
    audio,
    contentType: res.headers.get("content-type") || "audio/mpeg",
  };
}

/**
 * Transcribe an audio buffer. The endpoint needs multipart/form-data,
 * so the request body is built by hand (no extra dependency).
 */
export async function pollinationsTranscribe(
  audio: Buffer,
  options: TranscriptionOptions,
): Promise<TranscriptionResponse> {
  const key = getPollinationsKey();
  if (!key) {
    throw new Error(
      "POLLINATIONS_API_KEY fehlt. Setze den Key in der Umgebung.",
    );
  }

  const boundary = `----pollinations${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  const filename = options.filename ?? "audio.webm";
  const mimeType = options.mimeType ?? "audio/webm";

  const parts: Buffer[] = [];
  const pushField = (name: string, value: string): void => {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
        "utf8",
      ),
    );
  };

  pushField("model", options.model);
  if (options.language) pushField("language", options.language);

  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mimeType}\r\n\r\n`,
      "utf8",
    ),
  );
  parts.push(audio);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`, "utf8"));

  const res = await fetch(
    `${pollinationsApiBase()}/v1/audio/transcriptions`,
    {
      method: "POST",
      headers: {
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        Authorization: `Bearer ${key}`,
      },
      body: Buffer.concat(parts),
      signal: AbortSignal.timeout(120000),
    },
  );

  if (!res.ok) {
    throw new Error(
      `Pollinations Transkription fehlgeschlagen: ${await errorText(res)}`,
    );
  }

  const data = (await res.json()) as TranscriptionResponse;
  if (typeof data.text !== "string") {
    throw new Error("Pollinations Transkription lieferte keinen Text.");
  }
  return data;
}
