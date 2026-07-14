/**
 * Generates assets/avatar.png (512×512) — the mandatory listing avatar.
 * Motif: a price-tag / receipt mark with a bold "1" (first sale), matching the
 * First Sale certificate brand. Swap for a designer version if desired.
 *
 *   npx tsx scripts/make-avatar.ts
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const assets = join(here, "..", "assets");

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0e1116"/>
      <stop offset="1" stop-color="#1b2230"/>
    </linearGradient>
    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#4f8cff"/>
      <stop offset="1" stop-color="#39d98a"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#bg)"/>
  <g transform="translate(128,150)">
    <path d="M0 40 A40 40 0 0 1 40 0 L168 0 L256 92 L168 184 L40 184 A40 40 0 0 1 0 144 Z"
          fill="none" stroke="url(#accent)" stroke-width="12"/>
    <circle cx="56" cy="56" r="15" fill="url(#accent)"/>
    <text x="128" y="150" font-family="'Helvetica Neue',Arial,sans-serif" font-size="150"
          font-weight="800" fill="#e6edf3" text-anchor="middle">1</text>
  </g>
</svg>`;

mkdirSync(assets, { recursive: true });
writeFileSync(join(assets, "avatar.svg"), svg);

const { Resvg } = await import("@resvg/resvg-js");
const png = new Resvg(svg, { fitTo: { mode: "width", value: 512 } }).render().asPng();
writeFileSync(join(assets, "avatar.png"), png);
console.log(`avatar.png written (${png.length} bytes)`);
