import { readFileSync, existsSync } from "node:fs";

/**
 * Minimal, dev-only .env loader. Node's own --env-file inline-comment parsing is
 * unreliable, so we do it ourselves with dotenv semantics:
 *   - full-line # comments ignored
 *   - surrounding single/double quotes stripped
 *   - for UNQUOTED values, an inline " #…" comment is stripped
 *   - values trimmed; existing process.env vars are NOT overwritten
 *
 * Skipped entirely on Vercel (env comes from the dashboard) and when
 * DOTENV_DISABLE=1 (so the hermetic eval harness is unaffected).
 */
function parseDotenv(src: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of src.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    } else {
      const c = v.indexOf(" #");
      if (c >= 0) v = v.slice(0, c);
    }
    out[m[1]] = v.trim();
  }
  return out;
}

export function loadDotenv(path = ".env"): void {
  if (process.env.VERCEL) return;
  if (process.env.DOTENV_DISABLE === "1") return;
  if (!existsSync(path)) return;
  try {
    const parsed = parseDotenv(readFileSync(path, "utf8"));
    for (const [k, v] of Object.entries(parsed)) {
      if (process.env[k] === undefined) process.env[k] = v;
    }
  } catch {
    /* best-effort */
  }
}

// Side-effect on import: load immediately so downstream module-load env reads see it.
loadDotenv();
