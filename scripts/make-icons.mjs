// Builds every app icon (Android launcher, PWA, Apple touch, favicon) from resources/app-icon.png.
// Run: node scripts/make-icons.mjs
import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const SOURCE = 'resources/app-icon.png';
const RES = 'android/app/src/main/res';

// The artwork is a square picture: the logo in strong colours on a paper-coloured background, which may carry
// faint decoration that runs to the edges (line drawings, a row of grey 9s). The logo itself is what stands out
// from the paper; centre and size the icons on that, since the decoration is no guide to where the logo sits.
const { data, info } = await sharp(SOURCE).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const counts = new Map();
for (let o = 0; o < data.length; o += 4 * 97) { const k = (data[o] << 16) | (data[o + 1] << 8) | data[o + 2]; counts.set(k, (counts.get(k) ?? 0) + 1); }
const paperKey = [...counts].sort((x, y) => y[1] - x[1])[0][0];
const paper = [paperKey >> 16, (paperKey >> 8) & 255, paperKey & 255];
const PAPER = { r: paper[0], g: paper[1], b: paper[2] }; // the logo's own background
const STRONG = 150; // how far a pixel is from the paper colour (summed over red, green, blue) to count as logo
const strong = (o) => Math.abs(data[o] - paper[0]) + Math.abs(data[o + 1] - paper[1]) + Math.abs(data[o + 2] - paper[2]) > STRONG;
let minX = info.width, maxX = 0, minY = info.height, maxY = 0;
for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
  if (!strong((y * info.width + x) * 4)) continue;
  minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
}
const midX = (minX + maxX) / 2, midY = (minY + maxY) / 2;
// How far the logo reaches from its centre, as a share of half the picture: 1 touches a circle drawn inside it.
let reach = 0;
for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
  const o = (y * info.width + x) * 4;
  if (strong(o)) reach = Math.max(reach, Math.hypot(x - midX, y - midY) / (info.width / 2));
}
/** The scale at which the logo stays inside a circle covering `share` of the icon's width. */
const fit = (share) => Math.min(1, share / reach);
const dx = Math.round((info.width - 1) / 2 - midX), dy = Math.round((info.height - 1) / 2 - midY);
// Where the picture has to be moved or shrunk, the gap is filled with a mirror image of the background decoration
// rather than plain paper, so the decoration carries on to the icon's edge instead of stopping at a hard line.
// The logo itself is left out of the mirror image: the area around every logo pixel is painted over first.
const HALO = 4;
const near = new Uint8Array(info.width * info.height);
for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
  if (!strong((y * info.width + x) * 4)) continue;
  for (let j = Math.max(0, y - HALO); j <= Math.min(info.height - 1, y + HALO); j++) near.fill(1, j * info.width + Math.max(0, x - HALO), j * info.width + Math.min(info.width - 1, x + HALO) + 1);
}
const decoration = Buffer.from(data);
near.forEach((hit, i) => { if (hit) { decoration[i * 4] = paper[0]; decoration[i * 4 + 1] = paper[1]; decoration[i * 4 + 2] = paper[2]; } });
const DECORATION = await sharp(decoration, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
/** `picture` with a margin added, the margin drawn from `backdrop` (the same picture without its logo). */
const padded = async (picture, backdrop, margin) => sharp(backdrop).extend({ ...margin, extendWith: 'mirror' })
  .composite([{ input: picture, left: margin.left, top: margin.top }]).png().toBuffer();
const window = { left: Math.max(0, -dx), top: Math.max(0, -dy), width: info.width - Math.abs(dx), height: info.height - Math.abs(dy) };
const shift = { left: Math.max(0, dx), right: Math.max(0, -dx), top: Math.max(0, dy), bottom: Math.max(0, -dy) };
const centred = await padded(await sharp(SOURCE).extract(window).png().toBuffer(), await sharp(DECORATION).extract(window).png().toBuffer(), shift);
const centredDecoration = await sharp(DECORATION).extract(window).extend({ ...shift, extendWith: 'mirror' }).png().toBuffer();

/** The picture with its logo shrunk to `scale` of the canvas and centred, as a square PNG of `size` pixels. */
async function icon(size, scale = 1, { round = false } = {}) {
  const inner = Math.round(size * scale), before = Math.floor((size - inner) / 2), after = size - inner - before;
  const shrink = (input) => sharp(input).resize(inner, inner).png().toBuffer();
  let img = sharp(await padded(await shrink(centred), await shrink(centredDecoration), { left: before, right: after, top: before, bottom: after }));
  if (round) {
    const mask = Buffer.from(`<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}"/></svg>`);
    img = sharp(await img.png().toBuffer()).composite([{ input: mask, blend: 'dest-in' }]);
  }
  return img.png().toBuffer();
}

// Android: legacy square and round icons, plus the adaptive foreground (108dp canvas, logo kept inside the 66dp safe zone).
const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [name, k] of Object.entries(densities)) {
  const dir = `${RES}/mipmap-${name}`;
  await writeFile(`${dir}/ic_launcher.png`, await icon(48 * k));
  await writeFile(`${dir}/ic_launcher_round.png`, await icon(48 * k, fit(0.97), { round: true }));
  await writeFile(`${dir}/ic_launcher_foreground.png`, await icon(108 * k, fit(0.6)));
}

// Web.
await writeFile('public/pwa-64x64.png', await icon(64));
await writeFile('public/pwa-192x192.png', await icon(192));
await writeFile('public/pwa-512x512.png', await icon(512));
await writeFile('public/maskable-icon-512x512.png', await icon(512, fit(0.78)));
await writeFile('public/apple-touch-icon-180x180.png', await icon(180));

// favicon.ico holding 16, 32 and 48 px PNGs.
const sizes = [16, 32, 48];
const pngs = await Promise.all(sizes.map((s) => icon(s)));
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((s, i) => {
  const e = 6 + 16 * i;
  header.writeUInt8(s, e); header.writeUInt8(s, e + 1);
  header.writeUInt16LE(1, e + 4); header.writeUInt16LE(32, e + 6);
  header.writeUInt32LE(pngs[i].length, e + 8); header.writeUInt32LE(offset, e + 12);
  offset += pngs[i].length;
});
await writeFile('public/favicon.ico', Buffer.concat([header, ...pngs]));

// The Android adaptive icon's background layer must match the paper.
const hex = '#' + paper.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
const colours = `${RES}/values/ic_launcher_background.xml`;
await writeFile(colours, (await readFile(colours, 'utf8')).replace(/#[0-9A-Fa-f]{6}/, hex));

console.log(`Icons written (paper ${hex}).`);
