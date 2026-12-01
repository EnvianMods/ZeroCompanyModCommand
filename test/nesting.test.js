'use strict';
// Optional files, hand-grouped mods and packs: the parent/child rules on every
// path that switches, replaces or removes mod records, and old records loading
// unchanged. Fake game + data in a temp folder only (never the real game or
// %APPDATA%). Run: node --test test/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { Store } = require('../lib/store');
const M = require('../lib/mods');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zc-nest-test-'));
  const inside = (p) => path.resolve(p).toLowerCase().startsWith(root.toLowerCase() + path.sep);
  const game = path.join(root, 'game');
  const win64 = path.join(game, M.WIN64_REL);
  fs.mkdirSync(path.join(win64, 'ue4ss', 'Mods'), { recursive: true });
  fs.mkdirSync(path.join(game, M.MODS_REL), { recursive: true });
  fs.mkdirSync(path.join(game, M.GAME_MODS_REL), { recursive: true });
  fs.writeFileSync(path.join(win64, 'SWZeroCompany.exe'), 'MZ dummy');
  fs.writeFileSync(path.join(win64, 'dwmapi.dll'), 'MZ dwm');
  fs.writeFileSync(path.join(win64, 'ue4ss', 'UE4SS.dll'), 'MZ ue4ss');
  fs.writeFileSync(path.join(game, M.UE4SS_MODS_REL, 'mods.txt'), 'Keybinds : 1\r\n');
  const dataDir = path.join(root, 'data');
  const store = new Store(dataDir);
  store.settings.gamePath = game;
  store.save();
  assert.ok(inside(store.settings.gamePath) && inside(store.libraryDir) && inside(store.stagingDir), 'fixture escaped');
  const engine = new M.ModEngine(store);
  engine.gameRunning = () => false;
  let seq = 0;
  const src = (files) => {
    seq += 1;
    const dir = path.join(root, 'src', `s${seq}`);
    for (const [rel, body] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), body);
    }
    return dir;
  };
  const cleanup = () => { if (inside(path.join(root, 'x'))) fs.rmSync(root, { recursive: true, force: true }); };
  const inGame = (id) => (store.getMod(id).deployed || []).length > 0
    && store.getMod(id).deployed.every((rel) => fs.existsSync(path.join(game, rel)));
  return { root, game, dataDir, store, engine, src, cleanup, inGame };
}
const mi = (title, version = '1.0') => JSON.stringify({ title, version, author: 'Tester' });
const pak = (name, version) => ({ [`${name}_P.pak`]: `PAK-${name}-${version || '1.0'}`.padEnd(64, '.'), 'modinfo.json': mi(name, version) });

async function parentAndChild(f) {
  const parent = await f.engine.install(f.src(pak('Parent')));
  const child = await f.engine.install(f.src(pak('Extra')), { parentId: parent.id });
  return { parent: f.store.getMod(parent.id), child: f.store.getMod(child.id) };
}

test('old records without parentId load unchanged and nothing is migrated or redeployed', async () => {
  const f = fixture();
  try {
    const a = await f.engine.install(f.src(pak('Alpha')));
    const b = await f.engine.install(f.src(pak('Bravo')));
    f.engine.setEnabled(b.id, false);
    // A 1.0.15 store: the records have no parentId / grouping fields at all.
    for (const m of f.store.mods) { delete m.parentId; delete m.grouping; }
    f.store.save();
    const before = fs.readFileSync(f.store.file, 'utf8');
    const gameBefore = fs.readdirSync(path.join(f.game, M.MODS_REL)).sort();

    const store2 = new Store(f.dataDir);
    const engine2 = new M.ModEngine(store2);
    engine2.gameRunning = () => false;
    assert.deepStrictEqual(engine2.enforceParentRule(), []);
    engine2.repairDeployments();
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(store2.file, 'utf8')).mods, JSON.parse(before).mods, 'records unchanged');
    for (const m of store2.mods) {
      assert.ok(!('parentId' in m) && !('grouping' in m), `${m.name} gained no nesting fields`);
      assert.deepStrictEqual(engine2.childrenOf(m.id), []);
    }
    assert.deepStrictEqual(fs.readdirSync(path.join(f.game, M.MODS_REL)).sort(), gameBefore, 'nothing redeployed');
    assert.ok(store2.getMod(a.id).enabled && !store2.getMod(b.id).enabled);
  } finally { f.cleanup(); }
});

test('parent off takes the child off; the child cannot come on; parent on leaves it off', async () => {
  const f = fixture();
  try {
    const { parent, child } = await parentAndChild(f);
    assert.strictEqual(child.parentId, parent.id);
    assert.strictEqual(child.grouping, 'nexus');
    assert.ok(child.enabled && f.inGame(child.id));
    f.engine.setEnabled(parent.id, false);
    assert.ok(!f.store.getMod(child.id).enabled, 'child off');
    assert.strictEqual(f.store.getMod(child.id).deployed.length, 0, 'child files out of the game');
    assert.throws(() => f.engine.setEnabled(child.id, true), /enable that mod first/);
    f.engine.setEnabled(parent.id, true);
    assert.ok(!f.store.getMod(child.id).enabled, 'child stays as it was');
    f.engine.setEnabled(child.id, true);
    assert.ok(f.inGame(child.id));
  } finally { f.cleanup(); }
});

test('a child installed under a parent that is off is installed off', async () => {
  const f = fixture();
  try {
    const parent = await f.engine.install(f.src(pak('Parent')));
    f.engine.setEnabled(parent.id, false);
    const child = await f.engine.install(f.src(pak('Extra')), { parentId: parent.id });
    assert.ok(!f.store.getMod(child.id).enabled);
    assert.strictEqual(f.store.getMod(child.id).deployed.length, 0);
  } finally { f.cleanup(); }
});

test('uninstalling the parent removes its children from the library and the game', async () => {
  const f = fixture();
  try {
    const { parent, child } = await parentAndChild(f);
    const files = [...child.deployed];
    f.engine.uninstall(parent.id);
    assert.strictEqual(f.store.getMod(child.id), null);
    assert.ok(!fs.existsSync(f.store.modLibraryDir(child.id)));
    for (const rel of files) assert.ok(!fs.existsSync(path.join(f.game, rel)), `${rel} removed`);
  } finally { f.cleanup(); }
});

test('manual grouping: one level deep, cascades at once, can be ungrouped; downloaded children and pack parts cannot', async () => {
  const f = fixture();
  try {
    const { parent, child } = await parentAndChild(f);
    const mine = await f.engine.install(f.src(pak('Mine')));
    const other = await f.engine.install(f.src(pak('Other')));
    assert.throws(() => f.engine.attachChild(mine.id, child.id), /one level deep/);
    assert.throws(() => f.engine.attachChild(parent.id, other.id), /optional files of its own/);
    f.engine.setEnabled(other.id, false);
    f.engine.attachChild(mine.id, other.id);
    assert.strictEqual(f.store.getMod(mine.id).grouping, 'manual');
    assert.ok(!f.store.getMod(mine.id).enabled, 'grouped under a mod that is off: switched off');
    f.engine.detachChild(mine.id);
    assert.strictEqual(f.store.getMod(mine.id).parentId, null);
    assert.throws(() => f.engine.detachChild(child.id), /remove it/);
  } finally { f.cleanup(); }
});

test('a profile never switches a child on under a parent it leaves off', async () => {
  const f = fixture();
  try {
    const { parent, child } = await parentAndChild(f);
    f.engine.saveProfile('Both on');
    const profile = f.store.profiles.find((p) => p.name === 'Both on');
    // Stale profile: the parent's entry is now off, the child's still on.
    profile.entries.find((e) => e.modId === parent.id).enabled = false;
    f.engine.setEnabled(parent.id, true);
    const res = await f.engine.applyProfile(profile.id);
    assert.ok(!f.store.getMod(parent.id).enabled);
    assert.ok(!f.store.getMod(child.id).enabled);
    assert.ok(res.warnings.some((w) => /optional file/.test(w)));
  } finally { f.cleanup(); }
});

test('startup repair switches off a child left on under a parent that is off', async () => {
  const f = fixture();
  try {
    const { parent, child } = await parentAndChild(f);
    f.engine.setEnabled(parent.id, false);
    // A store written by another build: child on, parent off.
    const c = f.store.getMod(child.id);
    c.enabled = true;
    fs.rmSync(path.join(f.game, c.deployed[0] || 'x'), { force: true });
    f.store.save();
    f.engine.repairDeployments();
    assert.ok(!f.store.getMod(child.id).enabled);
    for (const rel of c.deployed) assert.ok(!fs.existsSync(path.join(f.game, rel)));
  } finally { f.cleanup(); }
});

test('Disable all then Enable all keeps the rule (a parent that fails leaves no child on)', async () => {
  const f = fixture();
  try {
    const { parent, child } = await parentAndChild(f);
    f.engine.setAllEnabled(false);
    assert.ok(!f.store.getMod(child.id).enabled);
    const real = f.engine._enableOrClean.bind(f.engine);
    f.engine._enableOrClean = (m) => { if (m.id === parent.id) throw new Error('boom'); return real(m); };
    f.engine.setAllEnabled(true);
    assert.ok(!f.store.getMod(parent.id).enabled);
    assert.ok(!f.store.getMod(child.id).enabled, 'child switched back off by the sweep');
    assert.strictEqual(f.store.getMod(child.id).deployed.length, 0);
  } finally { f.cleanup(); }
});

test('updating the parent from its source keeps the child under the fresh entry', async () => {
  const f = fixture();
  try {
    const origin = { type: 'nexus', modId: 77, fileId: 1, version: '1.0', category: 'MAIN' };
    const parent = await f.engine.install(f.src(pak('Parent')), { origin, version: '1.0' });
    const child = await f.engine.install(f.src(pak('Extra')), {
      parentId: parent.id, origin: { type: 'nexus', modId: 77, fileId: 2, version: '1.0', category: 'OPTIONAL' },
    });
    const res = await f.engine.replaceOrigin({ type: 'nexus', modId: 77 }, f.src(pak('Parent', '2.0')), { ...origin, fileId: 3, version: '2.0' }, '2.0', { parentId: null });
    const fresh = res.mods[0];
    assert.strictEqual(f.store.getMod(child.id).parentId, fresh.id, 'child re-pointed');
    assert.ok(f.store.getMod(child.id).enabled && f.inGame(child.id), 'child untouched');
    assert.strictEqual(f.store.getMod(fresh.id).parentId, null);
  } finally { f.cleanup(); }
});

test('rolling the parent back keeps the child under it', async () => {
  const f = fixture();
  try {
    const parent = await f.engine.install(f.src(pak('Parent', '1.0')));
    const child = await f.engine.install(f.src(pak('Extra')), { parentId: parent.id });
    const v2 = await f.engine.install(f.src(pak('Parent', '2.0')));
    assert.strictEqual(v2.id, parent.id, 'in-place update reuses the id');
    assert.strictEqual(f.store.getMod(child.id).parentId, parent.id);
    const entry = f.engine.listVersions(parent.id).entries.find((e) => e.version === '1.0');
    const rolled = await f.engine.rollbackVersion(parent.id, entry.entryId || entry.id);
    assert.strictEqual(f.store.getMod(child.id).parentId, rolled.id);
    assert.ok(f.store.getMod(child.id).enabled);
  } finally { f.cleanup(); }
});

test('a multi-mod archive installs as one pack; the pack switches its parts off and back on', async () => {
  const f = fixture();
  try {
    const res = await f.engine.install(f.src({
      'Alpha/Alpha_P.pak': 'A'.repeat(64), 'Bravo/Bravo_P.pak': 'B'.repeat(64), 'Charlie/Charlie_P.pak': 'C'.repeat(64),
    }), { packTitle: 'Big Pack' });
    assert.ok(res.multi && res.mods.length === 3);
    const head = f.store.mods.find((m) => f.engine.isPackParent(m));
    assert.ok(head, 'one pack parent');
    assert.strictEqual(head.packTitle, 'Big Pack');
    const parts = f.engine.packMembers(head.id);
    assert.strictEqual(parts.length, 2);
    assert.ok(parts.every((p) => p.grouping === 'pack'));
    assert.throws(() => f.engine.detachChild(parts[0].id), /remove it/);
    f.engine.setEnabled(parts[1].id, false); // switched off by hand
    f.engine.setEnabled(head.id, false);
    assert.ok(parts.every((p) => !f.store.getMod(p.id).enabled));
    assert.throws(() => f.engine.setEnabled(parts[0].id, true), /switch the pack on first/);
    f.engine.setEnabled(head.id, true);
    assert.ok(f.store.getMod(parts[0].id).enabled, 'part the pack took off comes back');
    assert.ok(!f.store.getMod(parts[1].id).enabled, 'part switched off by hand stays off');
    f.engine.uninstall(head.id);
    assert.strictEqual(f.store.mods.length, 0, 'every part removed');
  } finally { f.cleanup(); }
});

test('the ZCSDK Runtime parts can never be grouped', async () => {
  const f = fixture();
  try {
    const a = await f.engine.install(f.src(pak('Alpha')));
    const fake = f.store.getMod(a.id);
    const other = await f.engine.install(f.src(pak('Bravo')));
    const rt = { ...f.store.getMod(other.id), modType: 'ue4ss-mod', origin: { type: 'local', bundled: 'zcsdk-runtime' } };
    f.store.data.mods = f.store.mods.map((m) => (m.id === other.id ? rt : m));
    assert.throws(() => f.engine.attachChild(rt.id, fake.id), /ZCSDK Runtime/);
    assert.throws(() => f.engine.attachChild(fake.id, rt.id), /ZCSDK Runtime/);
  } finally { f.cleanup(); }
});

test('uninstall survives a hand-edited parentId cycle and removes the whole loop', async () => {
  const f = fixture();
  try {
    const { parent, child } = await parentAndChild(f);
    f.store.getMod(parent.id).parentId = child.id; // A -> B -> A
    f.engine.uninstall(parent.id);
    assert.strictEqual(f.store.getMod(parent.id), null);
    assert.strictEqual(f.store.getMod(child.id), null);
  } finally { f.cleanup(); }
});

test('parent uninstall checks the whole group first: a running game removes nothing', async () => {
  const f = fixture();
  try {
    const { parent, child } = await parentAndChild(f);
    const second = await f.engine.install(f.src(pak('Second')), { parentId: parent.id });
    f.engine.setEnabled(parent.id, false); // the group is out of the game ...
    f.store.getMod(second.id).enabled = true; // ... except the LAST child (hand-edited)
    f.engine.gameRunning = () => true;
    assert.throws(() => f.engine.uninstall(parent.id), /Close Star Wars Zero Company/);
    for (const id of [parent.id, child.id, second.id]) assert.ok(f.store.getMod(id), 'nothing removed');
    assert.ok(fs.existsSync(f.store.modLibraryDir(child.id)), 'first child still in the library');
  } finally { f.cleanup(); }
});

test('nexusId turns renderer ids into the whole numbers origin ids are stored as', () => {
  const nexus = require('../lib/nexus');
  assert.strictEqual(nexus.nexusId('123', 'mod'), 123);
  assert.strictEqual(nexus.nexusId(45, 'file'), 45);
  for (const bad of ['', '0', '-3', '1.5', 'abc', null, undefined]) {
    assert.throws(() => nexus.nexusId(bad, 'file'), /not a Nexus file id/);
  }
});
