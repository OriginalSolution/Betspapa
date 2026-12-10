/**
 * iOS app icon and launch splash from the Betspapa mark (public/icons/splash-mark.svg geometry).
 * Writes opaque PNGs (no alpha channel: App Store icons with alpha are rejected, ITMS-90717).
 * Run: node scripts/ios-assets.mjs
 */
import { Resvg } from '@resvg/resvg-js';
import { PNG } from 'pngjs';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'ios', 'App', 'App', 'Assets.xcassets');
const RED = '#E11D2E';
const DARK = '#07080c';

const MARK = `
  <rect x="30" y="22" width="36" height="25" fill="#fff"/>
  <rect x="30" y="22" width="10" height="56" fill="#fff"/>
  <rect x="30" y="50" width="40" height="28" fill="#fff"/>
  <rect x="50" y="32" width="8" height="8" fill="${RED}"/>
  <rect x="51" y="60" width="9" height="9" fill="${RED}"/>`;

function opaquePng(svg, size) {
  const rgba = new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render();
  const out = new PNG({ width: rgba.width, height: rgba.height, colorType: 2, inputColorType: 6, inputHasAlpha: true, bgColor: { red: 7, green: 8, blue: 12 } });
  out.data = Buffer.from(rgba.pixels);
  return PNG.sync.write(out, { colorType: 2, inputColorType: 6, inputHasAlpha: true, bgColor: { red: 7, green: 8, blue: 12 } });
}

// Icon: full-bleed red square (iOS applies its own corner mask), white mark.
const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="${RED}"/>${MARK}</svg>`;
writeFileSync(join(root, 'AppIcon.appiconset', 'AppIcon-512@2x.png'), opaquePng(icon, 1024));

// Splash: the rounded red mark centred on the app's dark background, same as Android.
const splash = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000"><rect width="1000" height="1000" fill="${DARK}"/>
  <g transform="translate(430 430) scale(1.4)"><rect width="100" height="100" rx="22" fill="${RED}"/>${MARK}</g></svg>`;
const splashPng = opaquePng(splash, 2732);
for (const name of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) {
  writeFileSync(join(root, 'Splash.imageset', name), splashPng);
}
console.log('iOS icon and splash written');
