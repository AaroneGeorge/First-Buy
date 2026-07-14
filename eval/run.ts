/**
 * Fixture matrix — the deterministic proof. Boots the fixture suite + the app
 * (with payment/buyer/SSRF bypasses that are dev-only) and asserts the exact
 * check vector and /shop outcome per fixture.
 *
 * Pass bar (PLAN.md §6): 13/13 fixtures exact.
 *
 * Env bypasses set BEFORE importing the app so checks.ts reads the right network.
 */
process.env.DOTENV_DISABLE = "1"; // keep the harness hermetic (ignore .env)
process.env.PAYMENT_BYPASS = "1";
process.env.BUYER_MOCK = "1";
process.env.SSRF_ALLOW_PRIVATE = "1";
process.env.X402_NETWORK = process.env.X402_NETWORK ?? "eip155:196";
process.env.PORT = process.env.EVAL_PORT ?? "4000";
delete process.env.NVIDIA_API_KEY; // force deterministic grade:null (degraded)
delete process.env.GEMINI_API_KEY;

import { startFixtures, FIXTURE_NAMES, type FixtureName } from "../test/fixtures.js";

const APP = `http://127.0.0.1:${process.env.PORT}`;
const FXPORT = 4100;
const FX = `http://127.0.0.1:${FXPORT}/f`;

interface Expect {
  preflightVerdict: "ready" | "not_ready";
  // check id -> expected pass (subset; only the discriminating checks)
  checks?: Record<string, boolean>;
  shop:
    | { kind: "refused"; status: number; error: string }
    | { kind: "delivered"; verdict: "passed" | "failed" | "partial"; certificate: boolean; validJson?: boolean; paidStatus?: number };
}

const EXPECT: Record<FixtureName, Expect> = {
  ok: {
    preflightVerdict: "ready",
    checks: { status_is_402: true, payment_required_header_present: true, header_base64_decodes: true, network_is_xlayer_mainnet: true, asset_is_usdt0: true, payto_valid_evm_address: true, max_timeout_present: true },
    shop: { kind: "delivered", verdict: "partial", certificate: true, validJson: true, paidStatus: 200 },
  },
  "no-402": {
    preflightVerdict: "not_ready",
    checks: { status_is_402: false },
    shop: { kind: "refused", status: 400, error: "target_failed_preflight" },
  },
  "no-header": {
    preflightVerdict: "not_ready",
    checks: { payment_required_header_present: false, header_base64_decodes: false },
    shop: { kind: "refused", status: 400, error: "target_failed_preflight" },
  },
  "bad-base64": {
    preflightVerdict: "not_ready",
    checks: { payment_required_header_present: true, header_base64_decodes: false },
    shop: { kind: "refused", status: 400, error: "target_failed_preflight" },
  },
  "v1-legacy": {
    preflightVerdict: "not_ready",
    checks: { payment_required_header_present: false, x402_version_2: false, accepts_nonempty: true },
    shop: { kind: "refused", status: 400, error: "target_failed_preflight" },
  },
  "wrong-network": {
    preflightVerdict: "not_ready",
    checks: { network_is_xlayer_mainnet: false, header_base64_decodes: true },
    shop: { kind: "refused", status: 400, error: "target_failed_preflight" },
  },
  "testnet-network": {
    preflightVerdict: "not_ready",
    checks: { network_is_xlayer_mainnet: false },
    shop: { kind: "refused", status: 400, error: "target_failed_preflight" },
  },
  "wrong-asset": {
    preflightVerdict: "not_ready",
    checks: { asset_is_usdt0: false },
    shop: { kind: "refused", status: 400, error: "target_failed_preflight" },
  },
  "bad-payto": {
    preflightVerdict: "not_ready",
    checks: { payto_valid_evm_address: false },
    shop: { kind: "refused", status: 400, error: "target_failed_preflight" },
  },
  "over-cap-price": {
    preflightVerdict: "ready",
    checks: { amount_parses: true },
    shop: { kind: "refused", status: 400, error: "target_too_expensive" },
  },
  "slow-10s": {
    preflightVerdict: "not_ready",
    checks: { responds_within_8s: false },
    shop: { kind: "refused", status: 400, error: "target_failed_preflight" },
  },
  "non-json-delivery": {
    preflightVerdict: "ready",
    shop: { kind: "delivered", verdict: "partial", certificate: true, validJson: false, paidStatus: 200 },
  },
  "paid-500": {
    preflightVerdict: "ready",
    shop: { kind: "delivered", verdict: "failed", certificate: false, paidStatus: 500 },
  },
};

async function post(path: string, body: unknown) {
  const res = await fetch(APP + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json: json as any };
}

interface Failure {
  fixture: string;
  msg: string;
}

async function run(): Promise<void> {
  const fixtures = await startFixtures(FXPORT);
  await import("../src/index.js"); // starts the app listener
  await new Promise((r) => setTimeout(r, 300));

  const failures: Failure[] = [];
  let passed = 0;

  for (const name of FIXTURE_NAMES) {
    const exp = EXPECT[name];
    const target = `${FX}/${name}`;
    const local: string[] = [];

    // --- /preflight ---
    const pf = await post("/preflight", { endpoint_url: target });
    if (pf.status !== 200) {
      local.push(`preflight status ${pf.status} (want 200)`);
    } else {
      if (pf.json.verdict !== exp.preflightVerdict) {
        local.push(`preflight verdict ${pf.json.verdict} (want ${exp.preflightVerdict})`);
      }
      const byId = new Map<string, boolean>((pf.json.checks ?? []).map((c: any) => [c.id, c.pass]));
      for (const [id, want] of Object.entries(exp.checks ?? {})) {
        if (byId.get(id) !== want) local.push(`check ${id}=${byId.get(id)} (want ${want})`);
      }
    }

    // --- /shop ---
    const sh = await post("/shop", { endpoint_url: target, expectation: "a clean JSON result" });
    if (exp.shop.kind === "refused") {
      if (sh.status !== exp.shop.status) local.push(`shop status ${sh.status} (want ${exp.shop.status})`);
      if (sh.json.error !== exp.shop.error) local.push(`shop error ${sh.json.error} (want ${exp.shop.error})`);
      if (sh.json.purchase) local.push(`shop should not have purchased (unpaid refusal)`);
    } else {
      if (sh.status !== 200) local.push(`shop status ${sh.status} (want 200 after attempt)`);
      else {
        if (sh.json.verdict !== exp.shop.verdict) local.push(`shop verdict ${sh.json.verdict} (want ${exp.shop.verdict})`);
        const hasCert = sh.json.certificate_svg != null;
        if (hasCert !== exp.shop.certificate) local.push(`shop certificate ${hasCert} (want ${exp.shop.certificate})`);
        if (exp.shop.paidStatus !== undefined && sh.json.purchase?.paid_status !== exp.shop.paidStatus)
          local.push(`shop paid_status ${sh.json.purchase?.paid_status} (want ${exp.shop.paidStatus})`);
        if (exp.shop.validJson !== undefined && sh.json.delivery?.valid_json !== exp.shop.validJson)
          local.push(`shop valid_json ${sh.json.delivery?.valid_json} (want ${exp.shop.validJson})`);
      }
    }

    if (local.length === 0) {
      passed += 1;
      console.log(`  \x1b[32m✓\x1b[0m ${name}`);
    } else {
      for (const m of local) failures.push({ fixture: name, msg: m });
      console.log(`  \x1b[31m✗\x1b[0m ${name}`);
      for (const m of local) console.log(`      - ${m}`);
    }
  }

  console.log(`\n${passed}/${FIXTURE_NAMES.length} fixtures passed`);
  fixtures.close();

  if (failures.length > 0) {
    console.error(`\n${failures.length} assertion(s) failed`);
    process.exit(1);
  } else {
    console.log("FIXTURE MATRIX PASSED");
    process.exit(0);
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
