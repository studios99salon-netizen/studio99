// Builds every app icon (Android launcher, PWA, Apple touch, favicon) from resources/app-icon.png.
// Run: node scripts/make-icons.mjs
import { writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const SOURCE = 'resources/app-icon.png';
const PAPER = '#EEEDEA'; // the logo's own background
const RES = 'android/app/src/main/res';

// The artwork is the wordmark and the black 99, with a row of grey 9s running off both sides. Centre it on the
// wordmark and the 99 (the grey row reaches the edges, so the whole picture is no guide to where the logo sits).
const { data, info } = await sharp(SOURCE).raw().toBuffer({ resolveWithObject: true });
const paper = [0, 1, 2].map((i) => data[i]);
const inked = (x, y) => { const o = (y * info.width + x) * info.channels; return paper.some((v, i) => Math.abs(data[o + i] - v) > 6); };
const GREY_ROW = { top: 0.63, left: 0.32, right: 0.73 }; // the grey 9s sit below `top`, outside `left`..`right`
const greyRow = (x, y) => y > info.height * GREY_ROW.top && (x < info.width * GREY_ROW.left || x > info.width * GREY_ROW.right);
let minX = info.width, maxX = 0, minY = info.height, maxY = 0;
for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
  if (!inked(x, y) || greyRow(x, y)) continue;
  minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
}
const dx = Math.round((info.width - 1 - minX - maxX) / 2), dy = Math.round((info.height - 1 - minY - maxY) / 2);
const centre = (input) => sharp(input)
  .extract({ left: Math.max(0, -dx), top: Math.max(0, -dy), width: info.width - Math.abs(dx), height: info.height - Math.abs(dy) })
  .extend({ left: Math.max(0, dx), right: Math.max(0, -dx), top: Math.max(0, dy), bottom: Math.max(0, -dy), background: PAPER })
  .png().toBuffer();
const centred = await centre(SOURCE);
// The same logo without the grey 9s, for icons that shrink it: cut off short of the icon's edge, the row would
// end in a hard line.
const cover = (left, width) => ({
  input: { create: { width, height: info.height - Math.round(info.height * GREY_ROW.top), channels: 4, background: PAPER } },
  left, top: Math.round(info.height * GREY_ROW.top),
});
const plain = await centre(await sharp(SOURCE).composite([
  cover(0, Math.round(info.width * GREY_ROW.left)),
  cover(Math.round(info.width * GREY_ROW.right), info.width - Math.round(info.width * GREY_ROW.right)),
]).png().toBuffer());

/** The logo shrunk to `scale` of the canvas, centred on its paper colour, as a square PNG of `size` pixels. */
async function icon(size, scale = 1, { round = false, grey = scale === 1 } = {}) {
  const inner = Math.round(size * scale);
  const logo = await sharp(grey ? centred : plain).resize(inner, inner).png().toBuffer();
  let img = sharp({ create: { width: size, height: size, channels: 4, background: PAPER } })
    .composite([{ input: logo, gravity: 'centre' }]);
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
  await writeFile(`${dir}/ic_launcher_round.png`, await icon(48 * k, 0.96, { round: true, grey: true }));
  await writeFile(`${dir}/ic_launcher_foreground.png`, await icon(108 * k, 0.62));
}

// Web.
await writeFile('public/pwa-64x64.png', await icon(64));
await writeFile('public/pwa-192x192.png', await icon(192));
await writeFile('public/pwa-512x512.png', await icon(512));
await writeFile('public/maskable-icon-512x512.png', await icon(512, 0.8));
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

console.log('Icons written.');
