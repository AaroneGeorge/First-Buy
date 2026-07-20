import "./lib/loadenv.js"; // MUST be first — populates process.env before any module reads it
import express, { type NextFunction, type Request, type Response } from "express";
import { info, healthz } from "./routes/info.js";
import { preflight } from "./routes/preflight.js";
import { shop } from "./routes/shop.js";
import { NOTICE } from "./lib/schemas.js";

const app = express();
app.disable("x-powered-by");
// Behind Vercel's proxy req.protocol is "http" without this; the x402 SDK and
// any URL we echo must see the real https scheme from x-forwarded-proto.
app.set("trust proxy", 1);
app.use(express.json({ limit: "64kb" }));

// Free routes — mounted before payment, never depend on OKX availability.
app.get("/", info);
app.get("/healthz", healthz);

// Paid routes. PAYMENT_BYPASS is dev/eval ONLY (never set in prod) — it skips
// the x402 middleware so the fixture matrix can exercise handlers directly.
if (process.env.PAYMENT_BYPASS !== "1") {
  // Imported lazily so that eval/local runs without OKX keys don't construct
  // the facilitator client.
  const { ensureInit, payment } = await import("./payment.js");
  // MUST be app.all (a route), NOT app.use (a mount). app.use strips the mount
  // path — inside the x402 middleware req.path would become "/", so its route
  // map ("POST /preflight") never matches and it calls next(), letting the
  // handler answer 400 instead of the required 402 (invariant #1). app.all
  // preserves req.path = "/preflight" so the challenge is emitted. Verified:
  // app.use → req.path "/", app.all → req.path "/preflight".
  app.all(["/preflight", "/shop"], ensureInit, payment);
} else {
  console.warn("[firstbuyer] PAYMENT_BYPASS=1 — x402 middleware disabled (dev/eval only)");
}

app.post("/preflight", preflight);
app.get("/preflight", preflight); // paid GET insurance → 400 input_required (no body)
app.post("/shop", shop);
app.get("/shop", shop);

// 404 for anything unmatched.
app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: "not_found", notice: NOTICE });
});

// Honest error handler (last). Never leak internals; always attach the notice.
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (res.headersSent) return;
  const message = err instanceof Error ? err.message : "internal error";
  console.error("[firstbuyer] unhandled:", message);
  res.status(500).json({ error: "internal_error", detail: message, notice: NOTICE });
});

if (!process.env.VERCEL) {
  const port = Number(process.env.PORT ?? 4000);
  app.listen(port, () => console.log(`[firstbuyer] listening on :${port}`));
}

export default app;
