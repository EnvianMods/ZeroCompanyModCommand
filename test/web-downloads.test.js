'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createPendingWebDownloads, pinPlanToParent } = require('../lib/web-downloads');
const nexus = require('../lib/nexus');

test('fileDownloadPage is the exact file page, ids as whole numbers only', () => {
  assert.strictEqual(nexus.fileDownloadPage('12', 345),
    'https://www.nexusmods.com/starwarszerocompany/mods/12?tab=files&file_id=345&nmm=1');
  assert.throws(() => nexus.fileDownloadPage('12&x=1', 345), /not a Nexus mod id/);
  assert.throws(() => nexus.fileDownloadPage(12, 'javascript:1'), /not a Nexus file id/);
});

test('pendingWebDownloads maps the returning nxm:// to the asking row, once, and expires', () => {
  let t = 1000;
  const p = createPendingWebDownloads({ ttlMs: 500, now: () => t });
  p.remember(12, 345, 'row-a');
  assert.strictEqual(p.take('12', '346'), null, 'another file is not this row');
  assert.deepStrictEqual(p.take('12', '345'), { parentId: 'row-a', at: 1000 }, 'string ids from nxm match');
  assert.strictEqual(p.take(12, 345), null, 'taken once');
  p.remember(12, 345, 'row-a');
  p.remember(12, 345, null); // a later top-level ask for the same file clears it
  assert.strictEqual(p.take(12, 345), null);
  p.remember(12, 345, 'row-a');
  t += 600;
  assert.strictEqual(p.take(12, 345), null, 'stale entries never re-parent');
});

test('pinPlanToParent: the asking row is the parent; its child for this file (or older on the chain) is replaced', () => {
  const chain = (updates, from) => (updates || []).filter((u) => u.old === from).map((u) => u.new);
  const parent = { id: 'P' };
  const other = { id: 'Q' };
  const childOld = { id: 'C', parentId: 'P', origin: { type: 'nexus', modId: 12, fileId: 300 } };
  const mods = [parent, other, childOld];
  const plan = { mode: 'child', parentId: 'Q', category: 'OPTIONAL' };
  const updates = [{ old: 300, new: 345 }];
  const r = pinPlanToParent(plan, mods, 12, 345, updates, parent, chain);
  assert.deepStrictEqual([r.parentId, r.mode, r.childId, r.childFileId], ['P', 'replace-child', 'C', 300]);
  const fresh = pinPlanToParent(plan, mods, 12, 999, updates, parent, chain);
  assert.deepStrictEqual([fresh.parentId, fresh.mode, fresh.childId], ['P', 'child', null]);
  assert.strictEqual(pinPlanToParent(plan, mods, 12, 345, updates, null, chain), plan, 'no row: plan unchanged');
  assert.strictEqual(pinPlanToParent(plan, mods, 12, 345, updates, other, chain), plan, 'already that row');
});
