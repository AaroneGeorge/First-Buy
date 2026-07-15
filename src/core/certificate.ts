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

  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="600" viewBox="0 0 960 600" font-family="Georgia,'Times New Roman','DejaVu Serif',serif">
  <defs>
    <!-- hand-drawn edge roughening, echoing the chalk strokes of the avatar -->
    <filter id="chalk" x="-6%" y="-6%" width="112%" height="112%">
      <feTurbulence type="fractalNoise" baseFrequency="0.013 0.016" numOctaves="2" seed="7" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="5" xChannelSelector="R" yChannelSelector="G"/>
    </filter>
    <filter id="chalkSoft" x="-6%" y="-6%" width="112%" height="112%">
      <feTurbulence type="fractalNoise" baseFrequency="0.02 0.024" numOctaves="2" seed="4" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="2.2" xChannelSelector="R" yChannelSelector="G"/>
    </filter>
    <!-- faint chalk-dust grain over the whole card -->
    <filter id="grain">
      <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" stitchTiles="stitch" result="n"/>
      <feColorMatrix in="n" type="matrix" values="0 0 0 0 0.92  0 0 0 0 0.90  0 0 0 0 0.84  0 0 0 0.05 0"/>
    </filter>
  </defs>

  <!-- background: same near-black as the avatar -->
  <rect width="960" height="600" fill="#0E0E0E"/>

  <!-- hand-drawn double frame -->
  <g filter="url(#chalk)" fill="none" stroke="#E9E4DA" stroke-linejoin="round" stroke-linecap="round">
    <rect x="26" y="26" width="908" height="548" rx="10" stroke-width="2.4" opacity="0.92"/>
    <rect x="34" y="34" width="892" height="532" rx="7" stroke-width="1" opacity="0.5"/>
  </g>

  <!-- price-tag mark (the avatar motif) -->
  <g transform="translate(72,78)">
    <g filter="url(#chalk)">
      <path d="M0 24 A24 24 0 0 1 24 0 L104 0 L162 58 L104 116 L24 116 A24 24 0 0 1 0 92 Z" fill="none" stroke="#E9E4DA" stroke-width="4.2" stroke-linejoin="round"/>
      <circle cx="36" cy="34" r="9" fill="none" stroke="#E9E4DA" stroke-width="3"/>
      <line x1="30" y1="40" x2="42" y2="28" stroke="#E9E4DA" stroke-width="2" opacity="0.7"/>
    </g>
    <text x="82" y="90" font-size="88" font-weight="700" fill="#EDE8DF" text-anchor="middle" filter="url(#chalkSoft)">1</text>
  </g>

  <!-- masthead -->
  <text x="266" y="108" font-size="19" letter-spacing="7" fill="#9A9384">FIRSTBUYER · OKX.AI</text>
  <text x="264" y="158" font-size="46" font-weight="700" fill="#EDE8DF" filter="url(#chalkSoft)">First Sale Certificate</text>
  <text x="266" y="190" font-size="16.5" fill="#B7B0A2" font-style="italic">A real paid purchase was completed against this endpoint.</text>

  <line x1="72" y1="250" x2="888" y2="250" stroke="#3A362F" stroke-width="1.4" filter="url(#chalk)"/>

  <!-- data grid -->
  <g font-size="14" letter-spacing="2.5" fill="#8F887A">
    <text x="72" y="300">SELLER ENDPOINT</text>
    <text x="72" y="388">AMOUNT PAID</text>
    <text x="352" y="388">NETWORK</text>
    <text x="632" y="388">RESPONSE GRADE</text>
    <text x="72" y="474">SETTLEMENT TX · FirstBuyer → seller</text>
    <text x="632" y="474">DATE (UTC)</text>
  </g>
  <g fill="#EDE8DF" font-weight="700">
    <text x="72" y="332" font-size="27">${host}</text>
    <text x="72" y="420" font-size="25">${amount} USDT0</text>
    <text x="352" y="420" font-size="25">${net}</text>
    <text x="632" y="423" font-size="34" filter="url(#chalkSoft)">${grade}</text>
    <text x="72" y="506" font-size="20" font-family="'SFMono-Regular',Menlo,'DejaVu Sans Mono',Consolas,monospace" letter-spacing="0.5" fill="#DBD5C8">${hash}</text>
    <text x="632" y="506" font-size="20">${date}</text>
  </g>

  <!-- footer -->
  <text x="72" y="552" font-size="12" letter-spacing="1.5" fill="#5E594E">Informational diagnostic · not a certification</text>
  <text x="888" y="552" font-size="12" letter-spacing="2" fill="#5E594E" text-anchor="end">X LAYER · USDT0</text>

  <!-- chalk-dust grain overlay -->
  <rect width="960" height="600" filter="url(#grain)"/>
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
