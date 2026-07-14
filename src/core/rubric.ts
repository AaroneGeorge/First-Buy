import { providers } from "../lib/llm.js";

/**
 * Rubric grading — the only LLM call in the system (1 per /shop, 0 per
 * /preflight). NIM Kimi K2.5 (instant) → Gemini 2.5 Flash fallback. If every
 * provider fails, returns null → the handler emits grade:null, degraded:true
 * and still returns 200 (deterministic checks carry the report).
 */

export interface Grade {
  score: number;
  letter: "A" | "B" | "C" | "D" | "F";
  notes: string[];
  promise_kept: boolean | null;
}

const SYSTEM =
  "You are a meticulous customer-experience reviewer for machine-to-machine services. You receive " +
  "the RESPONSE a paid service returned (HTTP status, content type, body excerpt) plus optionally the " +
  "seller's PROMISE and the REQUEST sent. Grade what a paying agent customer experienced, judging ONLY " +
  'what is present in the response. Return only JSON: {"score":0-100,"letter":"A|B|C|D|F","notes":[≤5 ' +
  'short strings],"promise_kept":boolean|null}. Criteria: structure (valid, parseable, self-describing), ' +
  "clarity (usable by a machine without documentation), completeness (a real result, not an error, stub, " +
  "or filler), promise (matches PROMISE if provided, else null). Be strict: 90+ only for responses that " +
  "need no guesswork.";

export interface GradeInput {
  status: number;
  contentType: string | null;
  bodyExcerpt: string;
  promise?: string;
  requestBody?: string;
  deadlineMs: number;
}

function buildUserMessage(i: GradeInput): string {
  const parts = [
    `RESPONSE:`,
    `- HTTP status: ${i.status}`,
    `- Content-Type: ${i.contentType ?? "(none)"}`,
    `- Body excerpt (≤2KB):`,
    "```",
    i.bodyExcerpt.slice(0, 2048),
    "```",
  ];
  if (i.promise) parts.push(`PROMISE: ${i.promise.slice(0, 300)}`);
  if (i.requestBody) parts.push(`REQUEST body sent: ${i.requestBody.slice(0, 512)}`);
  return parts.join("\n");
}

const LETTERS = new Set(["A", "B", "C", "D", "F"]);

function coerceGrade(raw: any): Grade | null {
  if (!raw || typeof raw !== "object") return null;
  let score = Number(raw.score);
  if (!Number.isFinite(score)) return null;
  score = Math.max(0, Math.min(100, Math.round(score)));
  let letter = String(raw.letter ?? "").toUpperCase();
  if (!LETTERS.has(letter)) {
    letter = score >= 90 ? "A" : score >= 80 ? "B" : score >= 70 ? "C" : score >= 60 ? "D" : "F";
  }
  const notes = Array.isArray(raw.notes)
    ? raw.notes.map((n: unknown) => String(n)).slice(0, 5)
    : [];
  const promise_kept =
    raw.promise_kept === true ? true : raw.promise_kept === false ? false : null;
  return { score, letter: letter as Grade["letter"], notes, promise_kept };
}

function extractJson(text: string): any | null {
  try {
    return JSON.parse(text);
  } catch {
    /* try to find the first {...} */
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(text.slice(start, end + 1));
    } catch {
      return null;
    }
  }
  return null;
}

export async function grade(input: GradeInput): Promise<Grade | null> {
  const chain = providers();
  if (chain.length === 0) return null;

  const userMsg = buildUserMessage(input);

  for (const p of chain) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), Math.max(1000, input.deadlineMs));
    try {
      const completion = await p.client.chat.completions.create(
        {
          model: p.model,
          temperature: 0.2,
          messages: [
            { role: "system", content: SYSTEM },
            { role: "user", content: userMsg },
          ],
          response_format: { type: "json_object" },
          ...(p.extraBody ? { extra_body: p.extraBody } : {}),
        } as any,
        { signal: ac.signal },
      );
      const content = completion.choices?.[0]?.message?.content ?? "";
      const g = coerceGrade(extractJson(content));
      if (g) return g;
    } catch (e) {
      console.warn(`[rubric] provider ${p.name} failed:`, (e as Error)?.message ?? e);
    } finally {
      clearTimeout(timer);
    }
  }
  return null; // all providers down → degraded
}
