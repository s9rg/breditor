/**
 * The sample document's illustration, drawn for this page as inline SVG (no bundled or borrowed artwork).
 * It is served to the editor through `resolveAsset`, the same hook a host uses for its own stored images.
 */
const ink = "#15171c";
const panel = "#1e2128";
const line = "#3a3f4b";
const soft = "#5b6170";
const accent = "#3ecf8e";
const accentSoft = "#1f5c45";

function block(x: number, y: number, widths: readonly number[], tag: string): string {
  const rows = widths.map((width, index) => `<rect x="${x + 20}" y="${y + 22 + index * 14}" width="${width}" height="6" rx="3" fill="${index === 0 ? soft : line}"/>`).join("");
  return `<g><rect x="${x}" y="${y}" width="170" height="${34 + widths.length * 14}" rx="12" fill="${panel}" stroke="${line}"/>`
    + `<rect x="${x + 128}" y="${y + 12}" width="28" height="14" rx="7" fill="${accentSoft}"/><text x="${x + 142}" y="${y + 22.5}" font-family="ui-monospace, Menlo, monospace" font-size="8" fill="${accent}" text-anchor="middle">${tag}</text>${rows}</g>`;
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 360" width="720" height="360">
<rect width="720" height="360" rx="20" fill="${ink}"/>
<g opacity=".5">${Array.from({ length: 17 }, (_, i) => `<circle cx="${40 + i * 40}" cy="24" r="1.2" fill="${line}"/><circle cx="${40 + i * 40}" cy="336" r="1.2" fill="${line}"/>`).join("")}</g>
${block(48, 64, [92, 120, 70], "h1")}
${block(48, 156, [110, 84], "ul")}
${block(48, 234, [124, 98, 60], "img")}
<g fill="none" stroke="${soft}" stroke-width="1.5" stroke-dasharray="3 5" stroke-linecap="round">
  <path d="M218 98 C270 98 270 180 306 180"/><path d="M218 180 H306"/><path d="M218 268 C270 268 270 180 306 180"/>
  <path d="M414 180 C446 180 446 120 478 120"/><path d="M414 180 C446 180 446 240 478 240"/>
</g>
<g transform="translate(360 180)">
  <polygon points="0,-58 50,-29 50,29 0,58 -50,29 -50,-29" fill="${accentSoft}" stroke="${accent}" stroke-width="2"/>
  <polygon points="0,-36 31,-18 31,18 0,36 -31,18 -31,-18" fill="none" stroke="${accent}" stroke-opacity=".55" stroke-width="1.5"/>
  <circle r="7" fill="${accent}"/>
</g>
<g>
  <rect x="478" y="64" width="194" height="232" rx="14" fill="#f7f7f8"/>
  <rect x="498" y="88" width="118" height="12" rx="6" fill="#18181b"/>
  <rect x="498" y="114" width="154" height="6" rx="3" fill="#a1a1aa"/>
  <rect x="498" y="128" width="140" height="6" rx="3" fill="#a1a1aa"/>
  <rect x="498" y="142" width="96" height="6" rx="3" fill="#a1a1aa"/>
  <rect x="498" y="164" width="154" height="74" rx="8" fill="#e4e4e7"/>
  <path d="M506 230 l34 -34 26 26 16 -16 30 30" fill="none" stroke="#a1a1aa" stroke-width="3" stroke-linejoin="round"/>
  <circle cx="616" cy="186" r="8" fill="${accent}"/>
  <rect x="498" y="252" width="8" height="8" rx="2" fill="none" stroke="#17805a" stroke-width="1.5"/>
  <rect x="514" y="253" width="110" height="6" rx="3" fill="#a1a1aa"/>
  <rect x="498" y="270" width="8" height="8" rx="2" fill="#17805a"/>
  <rect x="514" y="271" width="84" height="6" rx="3" fill="#a1a1aa"/>
</g>
</svg>`;

const url = `data:image/svg+xml,${encodeURIComponent(svg)}`;

/** The sample's asset id resolves to the inline illustration; anything else is not ours. */
export function illustrationUrl(): string {
  return url;
}
