// Road signs, drawn on canvases: green direction signs (destinations in English, Hindi and
// Gujarati with arrows and kilometres), blue town boards, white milestones with a yellow (NH)
// or green (SH) top, toll plaza and end-of-map boards. Noto Sans fonts for Devanagari and
// Gujarati ship with the game, so the scripts render on every device.
import * as THREE from 'three/webgpu';
import deva from '@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-700-normal.woff2?url';
import guj from '@fontsource/noto-sans-gujarati/files/noto-sans-gujarati-gujarati-700-normal.woff2?url';
import latin from '@fontsource/noto-sans-gujarati/files/noto-sans-gujarati-latin-700-normal.woff2?url';
import type { Sign } from '../world/tiles';

const FONT = '"RTE Sign", "Noto Sans", system-ui, sans-serif';

let fontsReady: Promise<void> | null = null;
/** Load the sign fonts once (gives up after a few seconds and falls back to system fonts). */
export function loadSignFonts(): Promise<void> {
  if (fontsReady) return fontsReady;
  const faces = [
    new FontFace('RTE Sign', `url(${latin})`, { weight: '700', unicodeRange: 'U+0000-024F' }),
    new FontFace('RTE Sign', `url(${deva})`, { weight: '700', unicodeRange: 'U+0900-097F, U+1CD0-1CF9, U+200C-200D, U+20B9, U+25CC, U+A830-A839, U+A8E0-A8FF' }),
    new FontFace('RTE Sign', `url(${guj})`, { weight: '700', unicodeRange: 'U+0A80-0AFF, U+200C-200D, U+20B9, U+25CC, U+A830-A839' }),
  ];
  const load = Promise.all(faces.map((f) => f.load().then((ff) => { document.fonts.add(ff); }))).then(() => undefined);
  fontsReady = Promise.race([load, new Promise<void>((r) => setTimeout(r, 4000))]).catch(() => undefined);
  return fontsReady;
}

const GREEN = '#0d6b3c', BLUE = '#1d4f9e', WHITE = '#ffffff';

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return { c, g: c.getContext('2d')! };
}

function arrow(g: CanvasRenderingContext2D, x: number, y: number, size: number, angle: number) {
  g.save();
  g.translate(x, y);
  // angle > 0 is a turn to the left: rotate anticlockwise on screen
  g.rotate(-angle);
  g.beginPath();
  const s = size;
  g.moveTo(0, -s * 0.55); g.lineTo(s * 0.38, -s * 0.12); g.lineTo(s * 0.13, -s * 0.12); g.lineTo(s * 0.13, s * 0.5);
  g.lineTo(-s * 0.13, s * 0.5); g.lineTo(-s * 0.13, -s * 0.12); g.lineTo(-s * 0.38, -s * 0.12); g.closePath();
  g.fillStyle = WHITE;
  g.fill();
  g.restore();
}

function fit(g: CanvasRenderingContext2D, text: string, px: number, maxW: number) {
  let size = px;
  g.font = `700 ${size}px ${FONT}`;
  while (g.measureText(text).width > maxW && size > 10) { size -= 2; g.font = `700 ${size}px ${FONT}`; }
}

function frame(g: CanvasRenderingContext2D, w: number, h: number, bg: string) {
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = WHITE;
  g.lineWidth = 8;
  g.strokeRect(10, 10, w - 20, h - 20);
}

/** Snap an arrow angle to straight, half and full turns, the way signs draw them. */
const snapAngle = (a: number) => {
  const steps = [0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4, -Math.PI / 4, -Math.PI / 2, (-3 * Math.PI) / 4];
  return steps.reduce((b, s) => (Math.abs(s - a) < Math.abs(b - a) ? s : b), 0);
};

export interface SignArt { texture: THREE.CanvasTexture; width: number; height: number }

const cache = new Map<string, SignArt>();

/** The face of a sign: texture and its size in metres. */
export function signArt(s: Sign): SignArt {
  const key = JSON.stringify([s.k, s.cls, s.ref, s.rows]);
  const hit = cache.get(key);
  if (hit) return hit;
  let art: SignArt;
  if (s.k === 'mile') art = milestone(s);
  else if (s.k === 'town') art = townBoard(s);
  else art = directionSign(s);
  cache.set(key, art);
  return art;
}

function tex(c: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

function directionSign(s: Sign): SignArt {
  const W = 720, rowH = 112, head = s.k === 'dir' ? 64 : 84;
  const rows = s.rows.length ? s.rows : [{ n: { en: '', hi: '', gu: '' } }];
  const H = head + rows.length * rowH + 24;
  const { c, g } = canvas(W, H);
  const bg = s.k === 'edge' ? '#9b1c1c' : s.cls === 'town' ? BLUE : GREEN;
  frame(g, W, H, bg);
  g.textBaseline = 'middle';
  if (s.k === 'dir' && s.ref) {
    // route number in a white box, top left
    g.font = `700 30px ${FONT}`;
    const tw = g.measureText(s.ref).width + 24;
    g.fillStyle = s.cls === 'nh' ? '#f2c230' : WHITE;
    g.fillRect(28, 22, tw, 40);
    g.fillStyle = '#111';
    g.fillText(s.ref, 40, 43);
  } else if (s.k === 'toll' || s.k === 'edge') {
    const text = s.k === 'toll' ? 'TOLL PLAZA · टोल प्लाज़ा · ટોલ પ્લાઝા' : 'MAP ENDS · आगे मार्ग बंद · આગળ માર્ગ બંધ';
    g.fillStyle = WHITE;
    fit(g, text, 36, W - 70);
    g.fillText(text, 36, 52);
  }
  rows.forEach((r, i) => {
    const y = head + i * rowH + rowH / 2 + 6;
    let x = 40;
    if (r.a !== undefined) { arrow(g, x + 34, y, 74, snapAngle(r.a)); x += 92; }
    else if (s.k === 'edge') { arrow(g, x + 34, y, 74, 0); x += 92; }
    g.fillStyle = WHITE;
    const kmW = r.km !== undefined ? 130 : 0;
    fit(g, r.n.en, 46, W - x - kmW - 40);
    g.fillText(r.n.en, x, y - 22);
    const local = `${r.n.hi}  ·  ${r.n.gu}`;
    fit(g, local, 34, W - x - kmW - 40);
    g.fillText(local, x, y + 26);
    if (r.km !== undefined) {
      g.font = `700 50px ${FONT}`;
      g.textAlign = 'right';
      g.fillText(String(r.km), W - 40, y);
      g.textAlign = 'left';
    }
  });
  const width = s.cls === 'nh' ? 5.4 : 4.2;
  return { texture: tex(c), width, height: (width * H) / W };
}

function townBoard(s: Sign): SignArt {
  const W = 560, H = 300;
  const { c, g } = canvas(W, H);
  frame(g, W, H, BLUE);
  const n = s.rows[0].n;
  g.fillStyle = WHITE;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  fit(g, n.gu, 64, W - 60); g.fillText(n.gu, W / 2, 80);
  fit(g, n.hi, 56, W - 60); g.fillText(n.hi, W / 2, 158);
  fit(g, n.en.toUpperCase(), 56, W - 60); g.fillText(n.en.toUpperCase(), W / 2, 232);
  return { texture: tex(c), width: 2.8, height: 1.5 };
}

function milestone(s: Sign): SignArt {
  const W = 256, H = 384;
  const { c, g } = canvas(W, H);
  g.fillStyle = '#f4f4f0';
  g.fillRect(0, 0, W, H);
  // rounded top band in the route colour
  g.fillStyle = s.cls === 'nh' ? '#f2c230' : '#1f8a4c';
  g.beginPath();
  g.moveTo(0, 150); g.lineTo(0, 128); g.arc(W / 2, 128, W / 2, Math.PI, 0); g.lineTo(W, 150); g.closePath();
  g.fill();
  g.fillStyle = s.cls === 'nh' ? '#111' : WHITE;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  fit(g, (s.ref ?? '').replace(' ', ''), 44, W - 50);
  g.fillText((s.ref ?? '').replace(' ', ''), W / 2, 98);
  const r = s.rows[0];
  g.fillStyle = '#1a1a1a';
  fit(g, r.n.gu, 40, W - 30); g.fillText(r.n.gu, W / 2, 196);
  fit(g, r.n.en.toUpperCase(), 34, W - 30); g.fillText(r.n.en.toUpperCase(), W / 2, 246);
  g.font = `700 64px ${FONT}`;
  g.fillText(String(r.km ?? ''), W / 2, 318);
  return { texture: tex(c), width: 0.62, height: 0.93 };
}
