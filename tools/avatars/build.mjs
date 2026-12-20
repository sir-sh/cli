// Run npm ci && npm run build here with Chrome installed. The dashboard
// serves only the finished sprite. No browser package runs on the user's behalf.
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { copyFile, writeFile } from 'node:fs/promises';

// Column order matches the specialist identities in dashboard/team.js.
const faces = [
  ['droid', '#62caff'], ['cat', '#ffac62'], ['clover', '#6cedc1', 'round'],
  ['cloud', '#7fcfff'], ['mech', '#b3a0ff'],
  ['hexagon', '#8ee2fd'], ['flower', '#ff906b'], ['ghost', '#c5caff'],
  ['star', '#ffe48a'], ['drop', '#64e6da'], ['alien', '#d2a1ff'], ['blob', '#ff97bc'],
];
const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      import { createElement } from 'react';
      import { createRoot } from 'react-dom/client';
      import { BotAvatar } from 'bot-avatars';
      createRoot(document.querySelector('main')).render(
        window.faces.map(([type, color, glasses], key) => createElement(BotAvatar, {
          key, type, color, glasses, size: 96, face: 'mouth', theme: 'dark',
          interactive: false, paused: true, seed: .5,
        }))
      );
    `,
  },
  define: { 'process.env.NODE_ENV': '"production"' },
  bundle: true, write: false,
});
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 300 } });
  await page.setContent('<main style="display:flex;padding:60px"></main>');
  await page.evaluate(input => { window.faces = input; }, faces);
  await page.addScriptTag({ content: outputFiles[0].text });
  await page.waitForFunction(() => {
    const canvases = [...document.querySelectorAll('canvas')];
    return canvases.length === window.faces.length && canvases.every(c => c.style.opacity === '1');
  });
  const image = await page.evaluate(() => {
    const sheet = document.createElement('canvas');
    const size = sheet.height = 112;
    sheet.width = size * window.faces.length;
    const context = sheet.getContext('2d');
    document.querySelectorAll('canvas').forEach((source, i) => {
      // Remove the transparent space reserved for the live avatar's jumps.
      const bounds = source.getBoundingClientRect();
      context.drawImage(source, i*size + (size-bounds.width)/2, (size-bounds.height)/2 - 9.6,
        bounds.width, bounds.height);
    });
    return sheet.toDataURL('image/webp', .94);
  });
  if (!image.startsWith('data:image/webp;')) throw new Error('WebP encoding unavailable');
  await writeFile('../../dashboard/agents.webp', Buffer.from(image.split(',')[1], 'base64'));
  await copyFile('node_modules/bot-avatars/LICENSE', '../../dashboard/agents.LICENSE');
} finally {
  await browser.close();
}
