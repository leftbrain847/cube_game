import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSingle } from '../scripts/build_single.mjs';

test('single-file build is self-contained (no external or relative loads)', async () => {
  const { html } = await buildSingle();
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(!/<script[^>]*\ssrc=/i.test(html), 'no script src');
  assert.ok(!/<link[^>]*rel=["']?stylesheet/i.test(html), 'no external stylesheet');
  assert.ok(!/https?:\/\/[^"'\s]*\.(js|css|woff2?|ttf)/i.test(html), 'no remote assets');
  assert.ok(!/\bimport\s*(\*|\{)[^;]*from\s*['"]/.test(html), 'imports are bundled');
  assert.ok(!/fonts\.googleapis|fonts\.gstatic/.test(html), 'no web fonts');
  assert.ok(html.includes('createState') && html.includes('WebGLRenderer'), 'game code is inlined');
});
