import { OpenAI } from "openai";

/**
 * LLM provider chain for rubric grading only (1 call per /shop, 0 per /preflight).
 * NVIDIA NIM Kimi K2.5 (instant mode) primary -> Gemini 2.5 Flash fallback.
 * Both use the OpenAI-compatible surface, so one client type drives both.
 */
export interface LlmProvider {
  name: string;
  client: OpenAI;
  model: string;
  extraBody?: Record<string, unknown>;
}

let cached: LlmProvider[] | null = null;

export function providers(): LlmProvider[] {
  if (cached) return cached;
  const list: LlmProvider[] = [];

  if (process.env.NVIDIA_API_KEY) {
    list.push({
      name: "nim",
      client: new OpenAI({
        apiKey: process.env.NVIDIA_API_KEY,
        baseURL: process.env.NIM_BASE_URL ?? "https://integrate.api.nvidia.com/v1",
      }),
      model: process.env.NIM_MODEL ?? "moonshotai/kimi-k2.5",
      // instant mode — thinking would blow the latency budget.
      extraBody: { chat_template_kwargs: { thinking: false } },
    });
  }

  if (process.env.GEMINI_API_KEY) {
    list.push({
      name: "gemini",
      client: new OpenAI({
        apiKey: process.env.GEMINI_API_KEY,
        baseURL:
          process.env.GEMINI_BASE_URL ??
          "https://generativelanguage.googleapis.com/v1beta/openai/",
      }),
      model: process.env.GEMINI_MODEL ?? "gemini-2.5-flash",
    });
  }

  cached = list;
  return list;
}
