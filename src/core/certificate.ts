/**
 * The First Sale certificate — a hand-designed SVG carrying the OUTBOUND tx hash
 * (FirstBuyer → target). That transaction IS the target's first sale. The
 * caller's own payment hash lives in their PAYMENT-RESPONSE header and is
 * unknowable here, so it is never promised in the body.
 *
 * Optional PNG rendering via @resvg/resvg-js is best-effort and off the critical
 * path; the SVG string is the contract.
 */

export interface CertificateInput {
  targetHost: string;
  date: string; // YYYY-MM-DD (UTC)
  amountUsdt: number;
  txHash: string | null;
  gradeLetter: string | null;
  network: string;
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function shortHash(h: string | null): string {
  if (!h) return "pending / async settlement";
  if (h.length <= 20) return h;
  return `${h.slice(0, 12)}…${h.slice(-8)}`;
}

export function certificateSvg(input: CertificateInput): string {
  const host = esc(input.targetHost).slice(0, 48);
  const amount = input.amountUsdt.toFixed(input.amountUsdt < 0.1 ? 4 : 2);
  const hash = esc(shortHash(input.txHash));
  const grade = input.gradeLetter ? esc(input.gradeLetter) : "—";
  const date = esc(input.date);
  const net = esc(input.network);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="560" viewBox="0 0 900 560" font-family="'Helvetica Neue',Arial,sans-serif">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0e1116"/>
      <stop offset="1" stop-color="#161b22"/>
    </linearGradient>
    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#4f8cff"/>
      <stop offset="1" stop-color="#39d98a"/>
    </linearGradient>
  </defs>
  <rect width="900" height="560" fill="url(#bg)"/>
  <rect x="18" y="18" width="864" height="524" rx="18" fill="none" stroke="#2b333d" stroke-width="2"/>
  <rect x="18" y="18" width="864" height="8" rx="4" fill="url(#accent)"/>

  <!-- price-tag / receipt mark with a bold 1 -->
  <g transform="translate(70,74)">
    <path d="M0 20 A20 20 0 0 1 20 0 L96 0 L150 54 L96 108 L20 108 A20 20 0 0 1 0 88 Z" fill="none" stroke="url(#accent)" stroke-width="4"/>
    <circle cx="30" cy="30" r="7" fill="url(#accent)"/>
    <text x="70" y="82" font-size="86" font-weight="800" fill="#e6edf3" text-anchor="middle">1</text>
  </g>

  <text x="250" y="104" font-size="20" letter-spacing="6" fill="#8b98a5">FIRSTBUYER · OKX.AI</text>
  <text x="250" y="150" font-size="44" font-weight="800" fill="#e6edf3">First Sale Certificate</text>
  <text x="250" y="182" font-size="17" fill="#8b98a5">A real paid purchase was completed against this endpoint.</text>

  <line x1="70" y1="240" x2="830" y2="240" stroke="#2b333d" stroke-width="1"/>

  <g font-size="15" fill="#8b98a5">
    <text x="70" y="288">SELLER ENDPOINT</text>
    <text x="70" y="372">AMOUNT PAID</text>
    <text x="330" y="372">NETWORK</text>
    <text x="590" y="372">RESPONSE GRADE</text>
    <text x="70" y="452">SETTLEMENT TX (FirstBuyer → seller)</text>
    <text x="70" y="510">DATE (UTC)</text>
  </g>
  <g fill="#e6edf3" font-weight="700">
    <text x="70" y="316" font-size="26">${host}</text>
    <text x="70" y="400" font-size="24">${amount} USDT0</text>
    <text x="330" y="400" font-size="24">${net}</text>
    <text x="590" y="400" font-size="24">${grade}</text>
    <text x="70" y="480" font-size="20" font-family="'SFMono-Regular',Consolas,monospace">${hash}</text>
    <text x="70" y="538" font-size="18">${date}</text>
  </g>

  <text x="830" y="538" font-size="12" fill="#5b6673" text-anchor="end">Informational diagnostic · not a certification</text>
</svg>`;
}

/** Best-effort PNG render. Returns null if resvg is unavailable. */
export async function certificatePng(svg: string): Promise<Buffer | null> {
  try {
    const { Resvg } = await import("@resvg/resvg-js");
    const r = new Resvg(svg, { fitTo: { mode: "width", value: 900 } });
    return Buffer.from(r.render().asPng());
  } catch {
    return null;
  }
}
