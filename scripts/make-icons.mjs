// Renders the PWA icons from web/public/favicon.svg. Run after changing the logo.
import sharp from 'sharp';
import { readFileSync } from 'node:fs';
const svg = readFileSync(new URL('../web/public/favicon.svg', import.meta.url));
const out = (f) => new URL(`../web/public/${f}`, import.meta.url).pathname;
await sharp(svg, { density: 600 }).resize(192, 192).png().toFile(out('icon-192.png'));
await sharp(svg, { density: 600 }).resize(512, 512).png().toFile(out('icon-512.png'));
await sharp(svg, { density: 600 }).resize(180, 180).png().toFile(out('apple-touch-icon.png'));
// Maskable: logo inside the safe zone on a full-bleed background.
const inner = await sharp(svg, { density: 600 }).resize(360, 360).png().toBuffer();
await sharp({ create: { width: 512, height: 512, channels: 4, background: '#1f4d3f' } }).composite([{ input: inner, gravity: 'center' }]).png().toFile(out('icon-maskable-512.png'));
console.log('icons written');
