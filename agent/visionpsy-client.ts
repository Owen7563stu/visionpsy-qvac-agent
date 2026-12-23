import type { PixelBox, VlmCallRecord } from "./types";

export interface VisionPsyClientConfig {
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  maxTokens?: number;
  timeoutMs?: number;
}

export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();

  try {
    const direct = JSON.parse(cleaned);
    if (direct && typeof direct === "object" && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    // Fall through to balanced brace scan
  }

  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start !== -1 && end > start) {
    const slice = cleaned.slice(start, end + 1);
    try {
      const parsed = JSON.parse(slice);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export class VisionPsyClient {
  readonly baseUrl: string;
  readonly model: string;
  private readonly apiKey: string;
  private readonly maxTokens: number;
  private readonly timeoutMs: number;

  constructor(config: VisionPsyClientConfig = {}) {
    this.baseUrl = (
      config.baseUrl ||
      process.env.VISIONPSY_BASE_URL ||
      "http://127.0.0.1:18080/v1"
    ).replace(/\/+$/, "");
    this.model = config.model || process.env.VISIONPSY_MODEL || "VisionPsy2-850M";
    this.apiKey = config.apiKey || process.env.VISIONPSY_API_KEY || "";
    this.maxTokens = config.maxTokens ?? 240;
    this.timeoutMs = config.timeoutMs ?? 45000;
  }

  /**
   * Sends a single PNG buffer followed by the text prompt (image-first layout
   * per qvac/VisionPsy2-850M documentation) with greedy decoding (temperature=0)
   * and non-thinking mode enabled explicitly.
   */
  async askImageJson(params: {
    stage: string;
    pngBuffer: Buffer;
    prompt: string;
    cropBox?: PixelBox;
  }): Promise<VlmCallRecord> {
    const started = performance.now();
    const base64Png = params.pngBuffer.toString("base64");

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model: this.model,
          temperature: 0,
          max_tokens: this.maxTokens,
          chat_template_kwargs: { enable_thinking: false },
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "image_url",
                  image_url: { url: `data:image/png;base64,${base64Png}` },
                },
                {
                  type: "text",
                  text: params.prompt,
                },
              ],
            },
          ],
        }),
      });

      if (!response.ok) {
        const body = await response.text();
        throw new Error(`VisionPsy2 HTTP ${response.status}: ${body.slice(0, 240)}`);
      }

      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };

      const latencyMs = Math.round(performance.now() - started);
      const rawContent = payload.choices?.[0]?.message?.content?.trim() ?? "";
      const parsedJson = extractJsonObject(rawContent);

      return {
        stage: params.stage,
        prompt: params.prompt,
        rawOutput: rawContent,
        parsedJson,
        latencyMs,
        promptTokens: payload.usage?.prompt_tokens ?? 0,
        completionTokens: payload.usage?.completion_tokens ?? 0,
        cropBox: params.cropBox,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
