#!/usr/bin/env node
// Builds one self-contained page (dist/cube_game.html) from index.html + game/*.js + vendored three.js.
// Day snapshots and the living version are single frozen files, so everything is inlined: no external loads.
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUILD = { entry: 'game/main.js', page: 'index.html', out: 'dist/cube_game.html', tag: '<script type="module" src="./game/main.js"></script>' };

export async function buildSingle(root = resolve(dirname(fileURLToPath(import.meta.url)), '..')) {
  const res = await build({ entryPoints: [join(root, BUILD.entry)], bundle: true, format: 'esm', write: false, minify: false, legalComments: 'inline', logLevel: 'silent' });
  const js = res.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const page = readFileSync(join(root, BUILD.page), 'utf8');
  if (!page.includes(BUILD.tag)) throw new Error(`index.html no longer has ${BUILD.tag}`);
  const html = page.replace(BUILD.tag, () => `<script type="module">\n${js}\n</script>`);
  const out = join(root, BUILD.out);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html);
  return { out, html };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { out, html } = await buildSingle();
  console.log(`built ${out} (${Math.round(html.length / 1024)} KB)`);
}
