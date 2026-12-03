// Builds every app icon (Android launcher, PWA, Apple touch, favicon) from resources/app-icon.png.
// Run: node scripts/make-icons.mjs
import { writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const SOURCE = 'resources/app-icon.png';
const BLUE = '#0780FD'; // the logo's own background, also --brand-blue
const RES = 'android/app/src/main/res';

// Centre the logo on its visual weight (the white artwork), not its outer edges: a stray part such as the
// scissors would otherwise pull the box centre away and leave the logo looking off to one side.
const { data, info } = await sharp(SOURCE).raw().toBuffer({ resolveWithObject: true });
let sumX = 0, sumY = 0, count = 0;
for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
  const o = (y * info.width + x) * info.channels;
  if (data[o] > 200 && data[o + 1] > 200 && data[o + 2] > 200) { sumX += x; sumY += y; count++; }
}
const shift = (sum, length) => Math.round(length / 2 - sum / count);
const dx = shift(sumX, info.width), dy = shift(sumY, info.height);
const centred = await sharp(SOURCE)
  .extract({ left: Math.max(0, -dx), top: Math.max(0, -dy), width: info.width - Math.abs(dx), height: info.height - Math.abs(dy) })
  .extend({ left: Math.max(0, dx), right: Math.max(0, -dx), top: Math.max(0, dy), bottom: Math.max(0, -dy), background: BLUE })
  .png().toBuffer();

/** The logo shrunk to `scale` of the canvas, centred on brand blue, as a square PNG of `size` pixels. */
async function icon(size, scale = 1, { round = false } = {}) {
  const inner = Math.round(size * scale);
  const logo = await sharp(centred).resize(inner, inner).png().toBuffer();
  let img = sharp({ create: { width: size, height: size, channels: 4, background: BLUE } })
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
  await writeFile(`${dir}/ic_launcher.png`, await icon(48 * k, 0.92));
  await writeFile(`${dir}/ic_launcher_round.png`, await icon(48 * k, 0.84, { round: true }));
  await writeFile(`${dir}/ic_launcher_foreground.png`, await icon(108 * k, 0.58));
}

// Web.
await writeFile('public/pwa-64x64.png', await icon(64));
await writeFile('public/pwa-192x192.png', await icon(192));
await writeFile('public/pwa-512x512.png', await icon(512));
await writeFile('public/maskable-icon-512x512.png', await icon(512, 0.74));
await writeFile('public/apple-touch-icon-180x180.png', await icon(180, 0.92));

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
