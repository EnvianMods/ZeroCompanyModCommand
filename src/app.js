'use strict';
/* global window, document */

let state = null;
let pendingOrder = null; // array of ids while user is dragging (pak list)
let pendingUe4ssOrder = null; // array of ids while dragging the UE4SS start list

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

// ------------------------------------------------------------------ theme
// <html data-theme> is set before the first paint by theme-boot.js; this keeps
// it in step with Settings -> Themes, which applies without a restart. The
// "no image" card art is the one themed thing that is not CSS. The first id
// is the default and the fallback for anything unknown (lib/themes.js).

const THEMES = ['mod-command', 'bounty-hunter'];
const THEME_PLACEHOLDER = {
  'mod-command': 'assets/mod-placeholder.svg',
  'bounty-hunter': 'assets/mod-placeholder-bounty-hunter.svg',
};

function currentTheme() {
  const t = document.documentElement.getAttribute('data-theme');
  return THEMES.includes(t) ? t : THEMES[0];
}

function modPlaceholder() { return THEME_PLACEHOLDER[currentTheme()]; }

function applyTheme(theme) {
  const t = THEMES.includes(theme) ? theme : THEMES[0];
  if (document.documentElement.getAttribute('data-theme') === t) return;
  document.documentElement.setAttribute('data-theme', t);
  const art = Object.values(THEME_PLACEHOLDER);
  for (const img of $$('img')) {
    if (art.includes(img.getAttribute('src'))) img.setAttribute('src', THEME_PLACEHOLDER[t]);
  }
}

// ------------------------------------------------------------------ toasts

function toast(msg, kind = 'info', ms = 4500) {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toast-stack').appendChild(el);
  setTimeout(() => el.remove(), ms);
}

// Electron has no window.prompt — this modal replaces it. Resolves the entered
// string, or null on cancel/Escape.
function zcPrompt(title, initial = '') {
  return new Promise((resolve) => {
    const modal = $('#prompt-modal');
    const input = $('#prompt-input');
    $('#prompt-title').textContent = title;
    input.value = initial;
    modal.classList.remove('hidden');
    input.focus();
    input.select();
    const done = (value) => {
      modal.classList.add('hidden');
      $('#prompt-ok').onclick = null;
      $('#prompt-cancel').onclick = null;
      input.onkeydown = null;
      resolve(value);
    };
    $('#prompt-ok').onclick = () => done(input.value.trim() || null);
    $('#prompt-cancel').onclick = () => done(null);
    input.onkeydown = (e) => {
      if (e.key === 'Enter') done(input.value.trim() || null);
      if (e.key === 'Escape') done(null);
    };
  });
}

async function call(fn, ...args) {
  const res = await window.zc[fn](...args);
  if (!res.ok) {
    if (isGameUnknownError(res.error)) return gameUnknownRetry(res.error, () => call(fn, ...args));
    toast(res.error, 'error', 6000);
    return null;
  }
  return res.data;
}

// Download % on the button that asked. main.js tags each download's progress
// event with a key (nexus:<modId>[:<fileId>], github:<repo>), and a button
// registered for a key shows the percentage in place while its own call runs.
// The returned function puts the label back.
const inlineProgress = new Map(); // key -> Set<button>
function trackProgress(btn, key) {
  if (!btn || !key) return () => {};
  const label = btn.textContent;
  let set = inlineProgress.get(key);
  if (!set) inlineProgress.set(key, (set = new Set()));
  set.add(btn);
  return () => {
    set.delete(btn);
    if (!set.size && inlineProgress.get(key) === set) inlineProgress.delete(key);
    btn.textContent = label;
  };
}
function inlineProgressUpdate(p) {
  if (!p.key || typeof p.received !== 'number') return;
  const text = p.total
    ? `⭳ ${Math.min(100, Math.floor((p.received / p.total) * 100))}%`
    : `⭳ ${(p.received / 1048576).toFixed(1)} MB`;
  for (const [key, set] of inlineProgress) {
    if (p.key === key || p.key.startsWith(`${key}:`)) for (const b of set) b.textContent = text;
  }
}
function progressKeyFor(mod) {
  const o = mod && mod.origin;
  if (!o) return null;
  return o.type === 'github' ? `github:${o.repo}` : (o.type === 'nexus' ? `nexus:${o.modId}` : null);
}
const UE4SS_PROGRESS_KEY = 'nexus:9'; // "UE4SS for Star Wars Zero Company" is Nexus mod 9

// A change was refused because Mod Command could not confirm the game is
// closed (the game-running check did not finish). The toast offers "Check
// again": a fresh check, and when the game is closed the same action runs
// again (its caller gets that result). Dismissed or expired = nothing done.
function isGameUnknownError(msg) {
  return typeof msg === 'string' && /confirm Star Wars Zero Company is closed/.test(msg);
}
function gameUnknownRetry(msg, retry) {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'toast error toast-action';
    const text = document.createElement('div');
    text.textContent = msg;
    const btn = document.createElement('button');
    btn.className = 'btn tiny';
    btn.textContent = 'Check again';
    el.append(text, btn);
    $('#toast-stack').appendChild(el);
    let settled = false;
    const close = () => { if (settled) return false; settled = true; clearTimeout(timer); el.remove(); return true; };
    const timer = setTimeout(() => { if (close()) resolve(null); }, 30000);
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Checking…';
      let st = 'unknown';
      try { const r = await window.zc.checkGameRunning(); if (r && r.ok && r.data) st = r.data.state; } catch (_) {}
      if (settled) return;
      if (st === 'not-running') { close(); resolve(await retry()); return; }
      if (st === 'running') { close(); resolve(null); toast('Star Wars Zero Company is running — close it first. Nothing was changed.', 'warn', 6000); return; }
      btn.disabled = false;
      btn.textContent = 'Check again';
      toast('Still couldn’t confirm the game is closed — close it and press Check again.', 'warn', 5000);
    });
  });
}

// Wraps calls that can hit the SHA-256 ownership check (disable/uninstall).
// A changed-outside-the-manager file stops the operation; the user decides.
async function verifiedCall(fn, args, actionLabel) {
  let res = await window.zc[fn](...args);
  if (!res.ok && typeof res.error === 'string' && res.error.startsWith('VERIFY_CHANGED::')) {
    const [, name, fileList] = res.error.split('::');
    const files = (fileList || '').split('|');
    const proceed = window.confirm(
      `${files.length} deployed file(s) of “${name}” were changed outside the manager:\n\n` +
      `${files.slice(0, 6).join('\n')}${files.length > 6 ? `\n… and ${files.length - 6} more` : ''}\n\n` +
      `${actionLabel} anyway? The changed files will be removed.`);
    if (!proceed) return null;
    res = await window.zc[fn](...args, true); // force
  }
  if (!res.ok) {
    if (isGameUnknownError(res.error)) return gameUnknownRetry(res.error, () => verifiedCall(fn, args, actionLabel));
    toast(res.error, 'error', 6000);
    return null;
  }
  return res.data;
}

// ------------------------------------------------------------------ download progress
// The bottom progress strip (and the Nexus panel's strip) follow every
// download separately: main.js gives each one an id and a phase (progress,
// retrying, restarted, done, failed — see downloadToFile in lib/nexus.js).
// One download shows its name; several show one total ("Downloading 2 files"),
// by bytes when every size is known. Each download only moves forward unless
// it really started over, which the label says. Label and bar are written
// together from the same number, once per frame. Progress without an id
// (indexing, matching) is tracked by its label.
const downloads = new Map(); // id -> { key, label, received, total, phase, finished, at, restartedAt }
const DOWNLOAD_STALE_MS = 60000;
let downloadsFrame = 0;
let downloadsClear = null;
function noteDownload(p) {
  const id = p.id || `op:${p.label}`;
  let d = downloads.get(id);
  // A counter without an id that starts again is a new run of that job.
  if (d && !p.id && (d.finished || p.received < d.received)) d = null;
  if (!d) {
    d = { key: p.key || null, label: p.label || '', received: 0, total: 0, phase: 'progress', finished: false, restartedAt: 0 };
    downloads.set(id, d);
  }
  d.at = Date.now();
  if (p.total) d.total = p.total;
  const phase = p.phase || (p.total && p.received >= p.total ? 'done' : 'progress');
  if (phase === 'failed') downloads.delete(id);
  else if (phase === 'restarted') { d.received = p.received; d.phase = 'progress'; d.restartedAt = d.at; }
  else if (phase === 'retrying') d.phase = 'retrying';
  else if (p.received >= d.received) {
    if (p.received > d.received || phase === 'done') d.phase = phase;
    d.received = p.received;
    if (phase === 'done') d.finished = true;
  }
  if (!downloadsFrame) downloadsFrame = requestAnimationFrame(renderDownloads);
  return d;
}
function downloadPct(d) {
  if (d.finished) return 100;
  return d.total ? Math.min(100, Math.floor((d.received / d.total) * 100)) : null;
}
// { text, pct } for a set of downloads; pct is null when no size is known.
function downloadsView(list) {
  const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
  if (list.length === 1) {
    const d = list[0];
    const pct = downloadPct(d);
    const name = d.label.length > 60 ? `${d.label.slice(0, 59)}…` : d.label;
    let verb = `Downloading ${name}`;
    if (d.finished) verb = `Downloaded ${name}`;
    else if (d.phase === 'retrying') verb = `Connection lost — retrying ${name}`;
    else if (Date.now() - d.restartedAt < 4000) verb = `Retrying ${name} from the start`;
    return { text: `${verb} — ${pct !== null ? `${pct}%` : mb(d.received)}`, pct };
  }
  let pct = null;
  if (list.every((d) => d.total)) {
    pct = Math.floor((list.reduce((sum, d) => sum + (d.finished ? d.total : Math.min(d.received, d.total)), 0)
      / list.reduce((sum, d) => sum + d.total, 0)) * 100);
  } else {
    const known = list.map(downloadPct).filter((v) => v !== null);
    if (known.length) pct = Math.floor(known.reduce((sum, v) => sum + v, 0) / known.length);
  }
  const retrying = list.filter((d) => !d.finished && d.phase === 'retrying').length;
  const amount = pct !== null ? `${pct}%` : mb(list.reduce((sum, d) => sum + d.received, 0));
  return { text: `Downloading ${list.length} files — ${amount}${retrying ? ` (${retrying} retrying)` : ''}`, pct };
}
function renderDownloads() {
  downloadsFrame = 0;
  const now = Date.now();
  for (const [id, d] of downloads) if (!d.finished && now - d.at > DOWNLOAD_STALE_MS) downloads.delete(id);
  const list = [...downloads.values()];
  const box = $('#progress-toast');
  if (!list.length) { box.classList.add('hidden'); return; }
  // Finished downloads stay in the total until the whole batch is done, so
  // the total never drops when one of them completes.
  const allDone = list.every((d) => d.finished);
  clearTimeout(downloadsClear);
  if (allDone) downloadsClear = setTimeout(() => { downloads.clear(); renderDownloads(); }, 1200);
  const v = downloadsView(list);
  box.classList.remove('hidden');
  $('#progress-label').textContent = v.text;
  $('#progress-fill').style.width = `${v.pct ?? 100}%`;
  // The Nexus panel follows only downloads of its own mod.
  const panelMod = Number((/\/mods\/(\d+)/.exec(nexusDl.target || '') || [])[1]) || null;
  const mine = list.filter((d) => panelMod && d.key && (d.key === `nexus:${panelMod}` || d.key.startsWith(`nexus:${panelMod}:`)));
  if (mine.length) nexusDlProgress(downloadsView(mine));
}
// A call that showed progress has ended: counters without an id stop here
// (their job is over); downloads end with their own done/failed phase.
function progressToastIdle() {
  for (const [id] of downloads) if (id.startsWith('op:')) downloads.delete(id);
  renderDownloads();
}

// ------------------------------------------------------------------ nav

$$('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('.nav-item').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    $$('.view').forEach((v) => v.classList.remove('active'));
    $(`#view-${btn.dataset.view}`).classList.add('active');
  });
});

// ------------------------------------------------------------------ render

const TYPE_LABEL = {
  pak: 'PAK', iostore: 'IOSTORE', logicmods: 'LOGICMODS', 'ue4ss-mod': 'UE4SS',
  gamefolder: 'GAMEFILES', gfp: 'PLUGIN', 'zcu-addon': 'ZCU ADD-ON',
};

const TYPE_TITLE = {
  gfp: 'Game Feature plugin — installed as a folder in SWZeroCompany\\Mods',
  'zcu-addon': 'ZC Unlocked add-on — installed as a folder in ue4ss\\Mods\\ZCUnlocked\\addons (needs ZC Unlocked; a pack adopted from ue4ss\\Mods stays there). Disabling sets enabled=0 in its addon.ini and the folder stays — unless another copy of the same pack folder is in the game: then its files are taken out (kept in the library), never left beside that copy with enabled=0.',
};

// Mods whose files the game records BY LOCATION in the save (a Game Feature
// plugin's content is addressed by its folder), so gear from one must be
// unequipped before the folder goes away.
const SAVE_CAVEAT = 'Unequip anything from this mod in game and save before disabling or removing it; saves record modded gear by file location.';

// Settings the user just changed whose save is still on its way: every render
// shows them (a state push that arrives meanwhile carries the old values), and
// they are dropped once the save answers — the answer's state then rules, or,
// on a refusal, the value from before.
const pendingSettings = {};
function render() {
  if (!state) return;
  if (state.settings) Object.assign(state.settings, pendingSettings);
  applyTheme(state.settings.theme);
  document.body.classList.toggle('reduced-motion', !!state.settings.reducedMotion);

  // sidebar
  const det = state.detection;
  const pipEl = $('#game-status-pip');
  pipEl.classList.toggle('good', det.found);
  pipEl.classList.toggle('bad', !det.found);
  $('#game-status-text').textContent = det.found
    ? `Game located${det.buildId ? ` · build ${det.buildId}` : ''}`
    : 'Game not located';
  $('#btn-launch').disabled = !det.found;
  // Backup launch: direct exe, Windows only (Linux runs the Windows build
  // through Proton, so Steam must launch it); pointless for the EA App
  // edition, whose main button already starts the exe directly.
  const localBtn = $('#btn-launch-local');
  localBtn.hidden = state.platform === 'linux' || det.launcher === 'ea';
  localBtn.disabled = !det.found;
  const launchSub = $('#btn-launch .launch-sub');
  if (launchSub) {
    launchSub.textContent = det.launcher === 'ea'
      ? 'EA App edition'
      : (state.platform === 'linux' ? 'via Steam · Proton' : 'via Steam');
  }
  const enabledCount = state.mods.filter((m) => m.enabled).length;
  $('#nav-mod-count').textContent = state.mods.length || '';
  $('#nav-conflict-count').textContent = state.conflicts.length || '';

  // dashboard
  $('#dash-game-status').textContent = det.found ? 'OPERATIONAL' : 'NOT DETECTED';
  $('#dash-game-status').className = `stat-value ${det.found ? 'good' : 'bad'}`;
  const launcherName = { steam: 'STEAM', ea: 'EA APP', manual: 'MANUAL' }[det.launcher] || '—';
  const platformTag = state.platform === 'linux' ? ' · LINUX/PROTON' : '';
  $('#dash-launcher').textContent = det.found ? launcherName + platformTag : '—';
  $('#dash-launcher').className = `stat-value ${det.launcher === 'ea' ? 'warn' : 'good'}`;
  $('#dash-build').textContent = det.buildId || '—';
  $('#dash-path').textContent = det.gamePath || 'Set the game folder in Settings';
  $('#dash-enabled').textContent = enabledCount;
  $('#dash-installed').textContent = state.mods.length;
  $('#dash-conflicts').textContent = state.conflicts.length;
  $('#dash-conflicts').className = `stat-value ${state.conflicts.length ? 'warn' : 'good'}`;
  const updateCount = state.mods.filter((m) => m.updateInfo && m.updateInfo.available).length;
  $('#dash-updates').textContent = updateCount ? `${updateCount} available` : 'Up to date';
  $('#dash-updates').className = `stat-value ${updateCount ? 'warn' : 'good'}`;
  $('#nav-update-count').textContent = updateCount ? `⬆${updateCount}` : '';
  // UE4SS: the Settings badge says ⬆ for a newer Nexus file, ! for a stock /
  // unknown build that should be switched to the Star Wars Zero Company build.
  const u4 = state.ue4ss.update || {};
  const u4o = (state.ue4ss.origin || {}).origin;
  const u4switch = u4o === 'stock' || u4o === 'unknown';
  $('#dash-ue4ss').textContent = u4switch ? (u4o === 'stock' ? 'STOCK BUILD' : 'UNKNOWN BUILD')
    : u4.available ? `UPDATE ${u4.latestBuild}` : (state.ue4ss.healthy ? 'HEALTHY' : (state.ue4ss.installed ? 'INCOMPLETE' : 'NOT INSTALLED'));
  $('#dash-ue4ss').className = `stat-value ${u4switch || u4.available ? 'warn' : (state.ue4ss.healthy ? 'good' : (state.ue4ss.installed ? 'warn' : 'dim'))}`;
  $('#nav-ue4ss-badge').textContent = u4switch ? '!' : (u4.available ? '⬆' : '');
  $('#nav-ue4ss-badge').title = u4switch ? 'UE4SS installed is not the Star Wars Zero Company build — Settings → UE4SS' : (u4.available ? `UE4SS ${u4.latestBuild} is on Nexus — Settings → UE4SS` : '');
  $('#dash-retoc').textContent = state.retoc.found ? (state.retoc.version || 'FOUND') : 'NOT FOUND';
  $('#dash-retoc').className = `stat-value ${state.retoc.found ? 'good' : 'dim'}`;
  $('#dash-7z').textContent = state.sevenZip ? 'AVAILABLE' : 'NOT FOUND';
  $('#dash-7z').className = `stat-value ${state.sevenZip ? 'good' : 'dim'}`;

  renderMods();
  renderOrder();
  renderUe4ssOrder();
  renderSettings();
  refreshBrowseCards();
}

// A UE4SS mod deployed under a folder other than its own folder name (an
// older build named the folder after the display name, so a rename moved
// it): one notice in its row, with a one-click move back. Nothing moves
// without that click.
function buildFolderNotice(mod) {
  const n = mod.ue4ssFolderNotice;
  if (!n) return null;
  const box = document.createElement('div');
  box.className = 'folder-notice';
  const text = document.createElement('span');
  text.append('Deployed as ');
  const a = document.createElement('span'); a.className = 'mono'; a.textContent = `‘${n.deployedAs}’`;
  const b = document.createElement('span'); b.className = 'mono'; b.textContent = `‘${n.own}’`;
  text.append(a, ' — the mod’s own folder name is ', b);
  text.title = 'UE4SS mods can depend on their folder name: an add-on pack is found by it, a Lua mod builds paths from it, '
    + 'and mods.txt lines written by other tools name it. Renaming a mod in Mod Command no longer moves its folder.';
  const use = document.createElement('button');
  use.className = 'btn tiny';
  use.textContent = 'Use original name';
  use.title = `Move ue4ss\\Mods\\${n.deployedAs} to ue4ss\\Mods\\${n.own} (files and mods.txt line). Close the game first.`;
  use.addEventListener('click', async () => {
    const data = await verifiedCall('useOwnUe4ssFolder', [mod.id], 'Move');
    if (data) { state = data; render(); toast(`“${mod.name}” now uses its own folder ue4ss\\Mods\\${n.own}.`); }
  });
  const keep = document.createElement('button');
  keep.className = 'btn ghost tiny';
  keep.textContent = 'Keep as is';
  keep.title = 'Hide this notice — the mod stays in its current folder.';
  keep.addEventListener('click', async () => {
    const data = await call('dismissUe4ssFolderNotice', mod.id);
    if (data) { state = data; render(); }
  });
  box.append(text, use, keep);
  return box;
}

// ZC Unlocked add-on chip: waiting for ZC Unlocked; kept out of the game
// because another copy of its pack folder is there (ZC Unlocked uses one copy
// per folder); or on here but not loaded by ZC Unlocked because of its own
// settings.ini (the add-on's Enabled row in the ZC Unlocked Menu, addons=0 /
// addons_mods=0) or an older ZC Unlocked. null for anything else.
function buildZcuChip(mod) {
  if (mod.modType !== 'zcu-addon') return null;
  let el = null;
  const chip = (cls, text, title) => {
    el = document.createElement('span');
    el.className = `mod-badge zc-chip ${cls}`;
    el.textContent = text;
    el.title = title;
  };
  const outNote = !mod.enabled && (mod.warnings || []).find((w) => /^Not in the game: another copy of this add-on is at /.test(w));
  if (mod.needsZcu) {
    chip('zc-bad', '⚠ NEEDS ZC UNLOCKED', 'Install ZC Unlocked first. This add-on is kept in the library and is deployed to ue4ss\\Mods\\ZCUnlocked\\addons as soon as ZC Unlocked is in the game.');
  } else if (outNote) {
    chip('zc-note', '⧉ OTHER COPY IN USE', outNote);
  } else if (mod.zcuLane === 'menu') {
    chip('zc-note', '◌ OFF IN ZC UNLOCKED MENU', `On here, but its Enabled row in the ZC Unlocked Menu is off (addon_${mod.addonFolder}=0 in ZC Unlocked's settings.ini), so ZC Unlocked does not load it. Switch it on in the ZC Unlocked Menu in game.`);
  } else if (mod.zcuLane === 'lane') {
    chip('zc-bad', '◌ ZC UNLOCKED ADD-ONS OFF', 'On here, but ZC Unlocked\'s settings.ini (ue4ss\\Mods\\ZCUnlocked\\dlls) has addons=0 — no add-on pack is loaded at all. Set addons=1 there to use them.');
  } else if (mod.zcuLane === 'mods') {
    chip('zc-bad', '◌ NOT LOADED (addons_mods=0)', `On here, but ZC Unlocked's settings.ini has addons_mods=0, so it reads packs only from ue4ss\\Mods\\ZCUnlocked\\addons — this pack in ue4ss\\Mods\\${mod.addonFolder} is not loaded. Set addons_mods=1 to load it.`);
  } else if (mod.zcuLane === 'old') {
    chip('zc-bad', '⚠ NEEDS ZC UNLOCKED 1.4.73+', `On here, but ZC Unlocked ${mod.zcuVersion || ''} reads packs only from ue4ss\\Mods\\ZCUnlocked\\addons — this pack in ue4ss\\Mods\\${mod.addonFolder} needs ZC Unlocked 1.4.73 or newer. Update ZC Unlocked.`);
  }
  return el;
}

// ZC Unlocked add-on paks (050_ZCA_…_P) installed as plain paks: the group
// (one download) this entry belongs to in state.zcaMigration, or null.
function zcaGroupOf(mod) {
  return ((state && state.zcaMigration) || []).find((g) => g.ids.includes(mod.id)) || null;
}
// Which add-on an entry is: “HeavyArmor” (050_ZCA_HeavyArmor_P) — the key(s)
// come from its pak names (zcaMigration's entries), never parsed here.
function zcaLabel(e) {
  if (!e) return '';
  const keys = e.keys || [];
  const name = /^[0-9a-f]{16}$/i.test(e.name || '') && keys.length ? keys.join(', ') : e.name;
  return `“${name}”${(e.paks || []).length ? ` (${e.paks.join(', ')})` : ''}`;
}
function zcaLabels(g) {
  return (g.entries || g.names.map((name) => ({ name }))).map(zcaLabel);
}
// A size for the banner: 0.00 GB says nothing, so small ones are in MB.
function zcaSize(bytes) {
  if (!bytes) return '';
  const gb = bytes / 1073741824;
  if (gb.toFixed(2) !== '0.00') return `${gb.toFixed(gb > 1 ? 1 : 2)} GB`;
  return `${Math.max(0.1, bytes / 1048576).toFixed(1)} MB`;
}
function zcaSource(g) {
  return g.fromLibrary ? 'library' : (g.origin && g.origin.type === 'nexus' ? 'nexus' : 'file');
}
function buildZcaChip(mod) {
  const g = zcaGroupOf(mod);
  if (!g) return null;
  const el = document.createElement('button');
  el.className = 'mod-conflict-flag build-chip zca-chip';
  el.textContent = '⚠ NOT REGISTERED — reinstall as ZC Unlocked add-on';
  const mine = (g.entries || []).find((e) => e.id === mod.id);
  el.title = `${mine ? `${zcaLabel(mine)} is a ZC Unlocked add-on. ` : ''}These are ZC Unlocked add-on paks (050_ZCA_…_P) installed as plain paks: ZC Unlocked only registers an add-on from its folder with the addon.ini, so nothing they add shows up in game`
    + ((mod.deployed || []).length ? ', and the copies in ~mods only take up space' : '') + '. Click to reinstall '
    + (g.ids.length > 1 ? `all ${g.ids.length} entries from this download (${zcaLabels(g).join(', ')})` : 'it')
    + ' as a ZC Unlocked add-on — the paks in ~mods are removed once the add-on is installed.';
  el.addEventListener('click', () => reinstallZca(g, zcaSource(g)));
  return el;
}

// Install notes worth seeing on the row (files the install did not take,
// …) — not the states the chips already show.
const NOTE_SKIP_RE = /^(Not in the game: another copy of this add-on is at |Needs ZC Unlocked — install it first|ZC Unlocked add-on pak without addon\.ini)/;
function buildNotesChip(mod) {
  const notes = (mod.warnings || []).filter((w) => !NOTE_SKIP_RE.test(w));
  if (!notes.length) return null;
  const el = document.createElement('span');
  el.className = 'mod-badge notes-chip';
  el.textContent = `ⓘ ${notes.length} note${notes.length === 1 ? '' : 's'}`;
  el.title = notes.join('\n');
  return el;
}

// "Reinstall as ZC Unlocked add-on" for one download's pak entries.
//   source 'library' — the stored copies carry their addon.ini
//   source 'nexus'   — the Files page of its Nexus mod opens in the panel (any
//                      account) and the player presses "Mod Manager Download"
//                      on the add-on edition there
//   source 'file'    — pick the add-on edition's archive
async function reinstallZca(g, source) {
  const list = zcaLabels(g).join(', ');
  const how = source === 'library' ? 'from the stored copies (they carry their addon.ini)'
    : source === 'nexus' ? `from its Nexus page (mod ${g.origin.modId}) — the Files page opens and you press “Mod Manager Download” on the add-on edition`
      : 'from the add-on edition’s archive you pick next (the one with addon.ini)';
  if (!window.confirm(`Reinstall ${g.ids.length === 1 ? list : `these ${g.ids.length} entries (${list})`} as a ZC Unlocked add-on, ${how}?\n\n`
    + 'The add-on is installed first; only then are the old pak entries and their copies in ~mods removed. Close the game first.')) return;
  try {
    const res = await call('reinstallZca', g.ids, source);
    if (!res) return;
    if (res.opened === 'embed') {
      openNexusDownload(res.name || g.names[0], res.url);
      toast('Press “Mod Manager Download” on the add-on edition’s file — the reinstall finishes when the download arrives.', 'info', 9000);
    }
    if (res.state) { state = res.state; render(); }
  } finally {
    progressToastIdle();
  }
}

function renderZcaBanner() {
  const box = $('#zca-banner');
  if (!box) return;
  const groups = (state && state.zcaMigration) || [];
  box.innerHTML = '';
  box.classList.toggle('hidden', !groups.length);
  for (const g of groups) {
    const row = document.createElement('div');
    row.className = 'zca-banner-row';
    const text = document.createElement('span');
    text.className = 'zca-banner-text';
    const size = g.bytes ? ` (${zcaSize(g.bytes)})` : '';
    const labels = zcaLabels(g);
    text.textContent = `⚠ ${g.ids.length === 1 ? `${labels[0]} is a ZC Unlocked add-on` : `${labels.join(', ')} are ZC Unlocked add-ons`} installed as plain paks${size} — ZC Unlocked never registers ${g.ids.length === 1 ? 'it' : 'them'} that way${g.inGame ? ', and the copies in ~mods only take up space' : ''}. Reinstall as a ZC Unlocked add-on:`;
    row.appendChild(text);
    const btn = (label, source, title) => {
      const b = document.createElement('button');
      b.className = 'btn tiny';
      b.textContent = label;
      b.title = title;
      b.addEventListener('click', () => reinstallZca(g, source));
      row.appendChild(b);
    };
    if (g.fromLibrary) btn('↻ From the stored copy', 'library', 'The stored copies carry their addon.ini — reinstall from them, nothing to download.');
    if (g.origin && g.origin.type === 'nexus') btn('⇩ From Nexus…', 'nexus', `Open the Files page of Nexus mod ${g.origin.modId}: press “Mod Manager Download” on the add-on edition and it is reinstalled from that file.`);
    btn('📂 Choose archive…', 'file', 'Pick the add-on edition’s archive (the one with addon.ini in each add-on folder).');
    box.appendChild(row);
  }
}

// Which mods show their optional files expanded. Session memory only: every
// parent starts closed, and an optional install opens the row it landed under.
const optionalOpen = new Set();

const OPT_CHIP = { OPTIONAL: 'OPTIONAL', UPDATE: 'UPDATE', MISCELLANEOUS: 'MISC' };
const OPT_CHIP_CLASS = { UPDATE: 'opt-update', MISCELLANEOUS: 'opt-misc' };

function childrenOfMod(id) {
  return (state && state.mods ? state.mods : []).filter((m) => m.parentId === id);
}

// Update flag: auto-updatable gets a button; manual gets an open-page chip.
// Shared by top-level rows and optional-file rows.
function buildUpdateButton(mod) {
  if (!mod.updateInfo || !mod.updateInfo.available) return null;
  const el = document.createElement('button');
  el.className = `update-flag ${mod.updateInfo.auto ? 'auto' : 'manual'}`;
  el.textContent = mod.updateInfo.auto
    ? `⬆ Update to ${mod.updateInfo.latest}`
    : `⬆ ${mod.updateInfo.latest} on Nexus`;
  el.title = mod.updateInfo.auto
    ? `Update from ${mod.updateInfo.current} to ${mod.updateInfo.latest}`
    : `v${mod.updateInfo.latest} is out (you have ${mod.updateInfo.current}). Opens the update's download page on Nexus Mods, and it updates in place once the download starts.`;
  el.addEventListener('click', async () => {
    el.disabled = true;
    const untrack = trackProgress(el, progressKeyFor(mod));
    try {
      const res = await call('updateMod', mod.id);
      if (!res) return;
      if (res.updated) {
        state = res.state;
        render();
        toast(`“${mod.name}” updated to ${mod.updateInfo.latest}.`);
      } else if (res.opened === 'embed') {
        openEmbedAnswer(res, mod.name);
      } else if (res.opened === 'website') {
        toast('Files page opened — press “Mod Manager Download” and the update installs in place.', 'info', 9000);
      }
    } finally {
      untrack();
      el.disabled = false;
      progressToastIdle();
    }
  });
  return el;
}

// One optional file, rendered indented under the mod it belongs to. It is a
// real mod record — its own files, load priority and update line — so it gets
// its own switch, its own update flag and its own remove button.
function buildChildRow(child, parent) {
  const row = document.createElement('div');
  row.className = `mod-row mod-child${child.enabled ? '' : ' disabled'}`;

  // A mod the user grouped here by hand carries no Nexus file category — it
  // still reads OPTIONAL, and looks exactly like a downloaded one. That
  // sameness IS the feature: a manually installed mod is not a second-class row.
  const manual = (child.grouping || 'nexus') === 'manual';
  // A part of a pack (one archive that held several mods): updated and
  // removed with its pack.
  const part = child.grouping === 'pack';
  const packName = parent.packTitle || parent.name;
  const cat = manual ? 'OPTIONAL' : ((child.origin && child.origin.category) || 'OPTIONAL');
  const chip = document.createElement('span');
  chip.className = `opt-chip ${manual || part ? '' : (OPT_CHIP_CLASS[cat] || '')}`;
  chip.textContent = part ? 'PACK PART' : (OPT_CHIP[cat] || cat);
  chip.title = part ? `Part of the pack “${packName}” (one download), updated and removed with it`
    : manual ? 'Grouped by you' : `Nexus file category: ${cat} — an optional download of “${parent.name}”`;

  const badge = document.createElement('span');
  badge.className = `mod-badge badge-${child.modType}`;
  badge.textContent = TYPE_LABEL[child.modType] || child.modType;

  const main = document.createElement('div');
  main.className = 'mod-main';
  const name = document.createElement('div');
  name.className = 'mod-name';
  name.textContent = child.name;
  const meta = document.createElement('div');
  meta.className = 'mod-meta';
  meta.textContent = [
    child.version ? `v${child.version}` : null,
    `${child.files.length} file${child.files.length === 1 ? '' : 's'}`,
    child.loadPriority != null ? `priority ${child.loadPriority}` : null,
    part ? null : ((child.origin && child.origin.fileName) || null),
  ].filter(Boolean).join('  ·  ');
  main.append(name, meta);

  const toggle = document.createElement('input');
  toggle.type = 'checkbox';
  toggle.className = 'switch';
  toggle.checked = child.enabled;
  if (!parent.enabled) {
    toggle.disabled = true;
    toggle.title = `“${parent.name}” is disabled — an optional file cannot be active without the mod it belongs to.`;
  } else {
    toggle.title = child.enabled ? 'Disable this optional file (undeploy)' : 'Enable this optional file (deploy)';
  }
  toggle.addEventListener('change', async () => {
    const data = toggle.checked
      ? await call('setModEnabled', child.id, true)
      : await verifiedCall('setModEnabled', [child.id, false], 'Disable');
    if (data) { state = data; render(); }
    else toggle.checked = !toggle.checked;
  });

  const del = document.createElement('button');
  del.className = 'btn danger tiny';
  del.textContent = '✕';
  del.title = manual
    ? `Uninstall “${child.name}” for good — its files leave the game and the library. To just move it back out of “${parent.name}”, use ⇱ Ungroup.`
    : `Remove this optional file (“${parent.name}” itself stays installed)`;
  del.addEventListener('click', async () => {
    if (!window.confirm(`Remove the optional file “${child.name}”? Its files leave the game and the library; “${parent.name}” itself stays installed.`)) return;
    const data = await verifiedCall('uninstallMod', [child.id], 'Remove');
    if (data) { state = data; render(); toast(`Optional file “${child.name}” removed.`); }
  });

  // Ungroup is only offered for a mod the USER grouped here. An optional file
  // downloaded from the parent's Nexus page leaves by ✕ alone: detaching it
  // would free the mod page to install the very same file again, beside it.
  let ungroup = null;
  if (manual) {
    ungroup = document.createElement('button');
    ungroup.className = 'btn ghost tiny';
    ungroup.textContent = '⇱ Ungroup';
    ungroup.title = `Move “${child.name}” back out to a row of its own. It stays installed and keeps its on/off state.`;
    ungroup.addEventListener('click', async () => {
      const data = await call('ungroupOptional', child.id);
      if (data) { state = data; render(); toast(`“${child.name}” is a mod of its own again.`); }
    });
  }

  row.append(chip, badge, main);
  const zc = buildZcuChip(child);
  if (zc) row.appendChild(zc);
  const notes = buildNotesChip(child);
  if (notes) row.appendChild(notes);
  // (a pack part is updated with its pack: the button is on the pack's row)
  const upd = part ? null : buildUpdateButton(child);
  if (upd) row.appendChild(upd);
  row.appendChild(toggle);
  if (ungroup) row.appendChild(ungroup);
  row.appendChild(del);
  return row;
}

function renderMods() {
  const list = $('#mod-list');
  list.innerHTML = '';
  renderZcaBanner();
  $('#mods-empty').classList.toggle('hidden', state.mods.length > 0);

  // Optional files are nested under the mod they belong to, never listed as
  // mods of their own. (One whose parent record is gone is shown on its own
  // row rather than hidden.)
  const ids = new Set(state.mods.map((m) => m.id));
  for (const mod of state.mods.filter((m) => !m.parentId || !ids.has(m.parentId))) {
    const row = document.createElement('div');
    row.className = `mod-row${mod.enabled ? '' : ' disabled'}`;

    const badge = document.createElement('span');
    badge.className = `mod-badge badge-${mod.modType}`;
    badge.textContent = TYPE_LABEL[mod.modType] || mod.modType;
    if (TYPE_TITLE[mod.modType]) badge.title = TYPE_TITLE[mod.modType];

    // Source badge: where the mod came from. Click opens the source dialog —
    // view the page, relink to a different source, or unlink back to LOCAL —
    // so a wrong link is never locked in.
    const originType = mod.origin ? mod.origin.type : 'local';
    const srcBadge = document.createElement('button');
    srcBadge.className = `mod-badge src-badge src-${originType}`;
    if (originType === 'nexus') {
      srcBadge.textContent = '◈ NEXUS';
      srcBadge.title = `Nexus mod ${mod.origin.modId}${mod.origin.version ? ` · v${mod.origin.version}` : ''} — click to view, relink or unlink`;
      srcBadge.addEventListener('click', () => openLinkModal(mod));
    } else if (originType === 'github') {
      srcBadge.textContent = '⎇ GITHUB';
      srcBadge.title = `${mod.origin.repo}${mod.origin.tag ? ` · ${mod.origin.tag}` : ''} — click to view, relink or unlink`;
      srcBadge.addEventListener('click', () => openLinkModal(mod));
    } else {
      srcBadge.textContent = 'LOCAL · link?';
      srcBadge.title = 'No update source — click to link this mod to its Nexus page or GitHub repo so updates can be tracked';
      srcBadge.addEventListener('click', () => openLinkModal(mod));
    }

    const main = document.createElement('div');
    main.className = 'mod-main';
    const name = document.createElement('div');
    name.className = 'mod-name';
    const kids = childrenOfMod(mod.id);
    // A pack (one archive with several mods): the row carries the pack's name.
    const packKids = kids.filter((k) => k.grouping === 'pack');
    const isPack = packKids.length > 0;
    name.textContent = isPack ? (mod.packTitle || mod.name) : mod.name;
    if (isPack && mod.packTitle && mod.packTitle !== mod.name) name.title = `Pack of ${packKids.length + 1} mods; this row is also “${mod.name}”`;
    const meta = document.createElement('div');
    meta.className = 'mod-meta';
    const parts = [
      `${mod.files.length} file${mod.files.length === 1 ? '' : 's'}`,
      mod.loadPriority != null
        ? `priority ${mod.loadPriority}${state.settings.keepOriginalPakNames ? ' (not applied)' : ''}`
        : null,
      mod.modType === 'ue4ss-mod' && mod.ue4ssFolder ? `folder ${mod.ue4ssFolder}` : null,
      mod.modType === 'zcu-addon' && mod.addonFolder
        ? (mod.addonRoot === 'mods' ? `add-on pack ue4ss\\Mods\\${mod.addonFolder}` : `add-on folder ${mod.addonFolder}`) : null,
      isPack ? `pack of ${packKids.length + 1}` : null,
      kids.length > packKids.length ? `+ ${kids.length - packKids.length} optional` : null,
      mod.sourceArchive || null,
      `installed ${new Date(mod.installedAt).toLocaleDateString()}`,
    ].filter(Boolean);
    meta.textContent = parts.join('  ·  ');
    main.append(name, meta);
    const folderNotice = buildFolderNotice(mod);
    if (folderNotice) main.appendChild(folderNotice);

    // Optional files installed under this mod fold away behind a caret.
    let caret = null;
    if (kids.length) {
      const open = optionalOpen.has(mod.id);
      const onCount = kids.filter((k) => k.enabled).length;
      caret = document.createElement('button');
      caret.className = 'mod-optional-caret';
      caret.textContent = isPack && packKids.length === kids.length
        ? `${open ? '▾' : '▸'} ${kids.length} more part${kids.length === 1 ? '' : 's'}`
        : `${open ? '▾' : '▸'} ${kids.length} optional file${kids.length === 1 ? '' : 's'}`;
      caret.title = `${onCount} of ${kids.length} active — click to ${open ? 'collapse' : 'expand'}`;
      caret.addEventListener('click', () => {
        if (optionalOpen.has(mod.id)) optionalOpen.delete(mod.id);
        else optionalOpen.add(mod.id);
        renderMods();
      });
    }

    const myConflicts = state.conflicts.filter((c) => c.memberIds.includes(mod.id));
    const flag = document.createElement('button');
    flag.className = 'mod-conflict-flag';
    if (myConflicts.length) {
      flag.textContent = `⚠ ${myConflicts.length} conflict${myConflicts.length === 1 ? '' : 's'}`;
      flag.title = 'Show conflict details';
      flag.addEventListener('click', () => {
        const existing = row.nextElementSibling;
        if (existing && existing.classList.contains('conflict-expand')) {
          existing.remove();
          return;
        }
        $$('.conflict-expand').forEach((el) => el.remove());
        row.after(buildConflictPanel(mod, myConflicts));
      });
    } else {
      flag.classList.add('hidden');
    }

    // Build-compatibility chip: the game updated since this mod was installed/verified.
    let buildChip = null;
    const curBuild = state.detection && state.detection.buildId;
    if (mod.installedBuild && curBuild && mod.installedBuild !== curBuild) {
      buildChip = document.createElement('button');
      buildChip.className = 'mod-conflict-flag build-chip';
      buildChip.textContent = '⚠ game updated';
      buildChip.title = `Installed under game build ${mod.installedBuild}; the game is now ${curBuild}. ` +
        'The mod may be incompatible with the new build. Click to mark it verified on the current build.';
      buildChip.addEventListener('click', async () => {
        if (!window.confirm(`Mark “${mod.name}” as verified on the current game build (${curBuild})? Do this after testing that it still works.`)) return;
        const data = await call('confirmModBuild', mod.id);
        if (data) { state = data; render(); toast(`“${mod.name}” marked verified on build ${curBuild}.`); }
      });
    }

    // EA App compatibility chip — shown to both audiences so Steam users see
    // what their EA friends can't run, and EA users see it as a warning.
    let eaChip = null;
    const compat = (state.modCompat || {})[mod.id];
    const onEA = state.detection && state.detection.launcher === 'ea';
    if (compat && compat.status === 'incompatible') {
      eaChip = document.createElement('span');
      eaChip.className = `mod-badge ea-chip ${onEA ? 'ea-bad' : 'ea-note'}`;
      eaChip.textContent = onEA ? '✖ NOT EA-COMPATIBLE' : 'EA: NOT COMPATIBLE';
      eaChip.title = `${compat.note || 'Flagged as not working on the EA App edition of the game.'}` +
        ` (source: ${compat.source === 'modinfo' ? 'the mod author' : 'community compatibility list'})`;
    } else if (compat && compat.status === 'compatible' && onEA) {
      eaChip = document.createElement('span');
      eaChip.className = 'mod-badge ea-chip ea-ok';
      eaChip.textContent = '✓ EA';
      eaChip.title = compat.note || 'Confirmed working on the EA App edition.';
    }

    // ZCSDK chip — content built with the Zero Company Mod SDK; warns (and
    // offers the install) when the runtime it needs isn't active.
    let zcChip = null;
    if (mod.zcsdk) {
      const rtOk = !!(state.zcsdk && state.zcsdk.healthy);
      zcChip = document.createElement(rtOk ? 'span' : 'button');
      zcChip.className = `mod-badge zc-chip ${rtOk ? 'zc-ok' : 'zc-bad'}`;
      zcChip.textContent = rtOk ? '◆ SDK' : '◆ SDK: RUNTIME MISSING';
      const grants = mod.zcsdk.grants;
      zcChip.title = (rtOk
        ? 'Built with the Zero Company Mod SDK. Its asset registry and manifest deploy beside the paks; the ZCSDK Runtime loads them at startup'
        : 'Built with the Zero Company Mod SDK — needs the ZCSDK Runtime (Settings → ZCSDK Runtime) or the game will not discover its content. Click to install')
        + (grants ? ` · ${grants} item${grants === 1 ? '' : 's'} granted once per save` : '') + '.';
      if (!rtOk) zcChip.addEventListener('click', () => installZcsdkRuntime());
    }

    // ZCSDK Runtime part: a protected dependency while SDK mods need it.
    const rtLocked = !!(mod.runtimePart && mod.requiredBy > 0);
    const rtWhy = rtLocked
      ? `Part of the ZCSDK Runtime — required by ${mod.requiredBy} installed SDK mod${mod.requiredBy === 1 ? '' : 's'}`
        + `${mod.requiredByNames && mod.requiredByNames.length ? ` (${mod.requiredByNames.join(', ')}${mod.requiredBy > mod.requiredByNames.length ? ', …' : ''})` : ''}. `
        + 'It stays on and installed while they are; to take the runtime out, use Settings → ZCSDK Runtime → Remove.'
      : '';
    let rtChip = null;
    if (mod.runtimePart) {
      rtChip = document.createElement('span');
      rtChip.className = `mod-badge zc-chip ${rtLocked ? 'zc-ok' : 'zc-note'}`;
      rtChip.textContent = rtLocked ? `◆ Required by ${mod.requiredBy} SDK mod${mod.requiredBy === 1 ? '' : 's'}` : '◆ ZCSDK Runtime';
      rtChip.title = rtLocked ? rtWhy : 'Part of the ZCSDK Runtime (Settings → ZCSDK Runtime). No installed mod needs it right now.';
    }

    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.className = 'switch';
    toggle.checked = mod.enabled;
    toggle.title = mod.enabled ? 'Disable (undeploy)' : 'Enable (deploy)';
    if (rtLocked && mod.enabled) { toggle.disabled = true; toggle.title = rtWhy; }
    toggle.addEventListener('change', async () => {
      if (toggle.checked && onEA && compat && compat.status === 'incompatible') {
        const go = window.confirm(
          `“${mod.name}” is flagged as not working on the EA App edition of the game` +
          `${compat.note ? `:\n\n${compat.note}` : '.'}\n\nEnable it anyway?`);
        if (!go) { toggle.checked = false; return; }
      }
      if (!toggle.checked && mod.modType === 'gfp') {
        const go = window.confirm(
          `Disable “${mod.name}”? Its folder is removed from SWZeroCompany\\Mods.\n\n${SAVE_CAVEAT}`);
        if (!go) { toggle.checked = true; return; }
      }
      // Turning a mod off takes its optional files with it.
      if (!toggle.checked && kids.filter((k) => k.enabled).length) {
        const on = kids.filter((k) => k.enabled).length;
        const go = window.confirm(
          `Disable “${mod.name}”? Its ${on} active optional file${on === 1 ? '' : 's'} ` +
          `(${kids.filter((k) => k.enabled).map((k) => k.name).join(', ')}) ` +
          `will be switched off too — re-enabling the mod leaves them off until you switch them back on.`);
        if (!go) { toggle.checked = true; return; }
      }
      const data = toggle.checked
        ? await call('setModEnabled', mod.id, true)
        : await verifiedCall('setModEnabled', [mod.id, false], 'Disable');
      if (data) { state = data; render(); }
      else toggle.checked = !toggle.checked;
    });

    const actions = document.createElement('div');
    actions.className = 'mod-actions';
    const versionsBtn = document.createElement('button');
    versionsBtn.className = 'btn ghost tiny';
    versionsBtn.textContent = mod.version ? `⧗ v${mod.version}` : '⧗ versions';
    versionsBtn.title = 'Version vault — roll back to an archived version';
    versionsBtn.addEventListener('click', () => openVersionsModal(mod));
    if (rtLocked) { versionsBtn.disabled = true; versionsBtn.title = rtWhy; }
    actions.appendChild(versionsBtn);

    // Optional files: the extras that ride alongside this mod — the ones its
    // Nexus page offers (alternative textures, patches, hotfixes) AND any mod
    // already installed that the user wants grouped under this one. Both end up
    // as the same thing: a switchable entry nested under this row. So the button
    // is on every mod, linked or not, signed in or not.
    {
      const optBtn = document.createElement('button');
      optBtn.className = 'btn ghost tiny';
      optBtn.textContent = '⊕ Optional files';
      optBtn.title = 'Optional files — from this mod’s Nexus page, or group mods you installed yourself';
      optBtn.addEventListener('click', () => openOptionalFilesModal(mod));
      actions.appendChild(optBtn);
    }

    const renameBtn = document.createElement('button');
    renameBtn.className = 'btn ghost tiny';
    renameBtn.textContent = 'Rename';
    renameBtn.addEventListener('click', async () => {
      const current = isPack ? (mod.packTitle || mod.name) : mod.name;
      const name2 = await zcPrompt('NEW DESIGNATION', current);
      if (!name2 || name2 === current) return;
      const data = await call('renameMod', mod.id, name2, isPack);
      if (data) { state = data; render(); toast(`Renamed to “${name2}”`); }
    });
    if (mod.runtimePart) { renameBtn.disabled = true; renameBtn.title = 'A ZCSDK Runtime part keeps its name — it is its folder in ue4ss\\Mods.'; }
    const delBtn = document.createElement('button');
    delBtn.className = 'btn danger tiny';
    delBtn.textContent = 'Uninstall';
    if (rtLocked) { delBtn.disabled = true; delBtn.title = rtWhy; }
    delBtn.addEventListener('click', async () => {
      const note = mod.modType === 'gamefolder'
        ? ' Replaced game files are restored from backup.'
        : mod.modType === 'gfp'
          ? `\n\n${SAVE_CAVEAT}`
          : mod.modType === 'zcu-addon'
            ? ` Only the add-on's own files in ${mod.addonRoot === 'mods' ? `ue4ss\\Mods\\${mod.addonFolder}` : 'ue4ss\\Mods\\ZCUnlocked\\addons'} are removed.`
            : '';
      // Optional files belong to this mod — they go with it.
      const kidNote = kids.length
        ? ` Its ${kids.length} optional file${kids.length === 1 ? '' : 's'} (${kids.map((k) => k.name).join(', ')}) ${kids.length === 1 ? 'is' : 'are'} removed too.`
        : '';
      if (!window.confirm(`Uninstall “${mod.name}”? Its files are removed from the game and the library.${kidNote}${note}`)) return;
      const data = await verifiedCall('uninstallMod', [mod.id], 'Uninstall');
      if (data) { state = data; render(); toast(`“${mod.name}” uninstalled`); }
    });
    actions.append(renameBtn, delBtn);

    const updateEl = buildUpdateButton(mod);

    row.append(badge, srcBadge, main, flag);
    if (caret) row.appendChild(caret);
    if (eaChip) row.appendChild(eaChip);
    if (zcChip) row.appendChild(zcChip);
    const zcuChip = buildZcuChip(mod);
    if (zcuChip) row.appendChild(zcuChip);
    if (rtChip) row.appendChild(rtChip);
    if (buildChip) row.appendChild(buildChip);
    const zcaChip = buildZcaChip(mod);
    if (zcaChip) row.appendChild(zcaChip);
    const notesChip = buildNotesChip(mod);
    if (notesChip) row.appendChild(notesChip);
    if (updateEl) row.appendChild(updateEl);
    row.append(toggle, actions);
    list.appendChild(row);

    if (kids.length && optionalOpen.has(mod.id)) {
      for (const child of kids) list.appendChild(buildChildRow(child, mod));
    }
  }

  const autoUpdatable = state.mods.filter((m) => m.updateInfo && m.updateInfo.available && m.updateInfo.auto);
  $('#btn-update-all').classList.toggle('hidden', autoUpdatable.length < 2);
}

// ------------------------------------------------------------------ enable / disable all

$('#btn-enable-all').addEventListener('click', async () => {
  const res = await call('setAllEnabled', true);
  if (!res) return;
  state = res.state;
  render();
  toast(res.result.changed ? `Enabled ${res.result.changed} mod(s).` : 'Everything is already enabled.');
  for (const e of res.result.errors.slice(0, 3)) toast(e, 'error', 7000);
});

$('#btn-disable-all').addEventListener('click', async () => {
  const enabledCount = state.mods.filter((m) => m.enabled).length;
  if (!enabledCount) { toast('Everything is already disabled.'); return; }
  if (!window.confirm(`Disable all ${enabledCount} enabled mod(s)? Game-folder mods restore their original files.`)) return;
  const res = await verifiedCall('setAllEnabled', [false], 'Disable all');
  if (!res) return;
  state = res.state;
  render();
  toast(`Disabled ${res.result.changed} mod(s).`);
  if (res.result.kept && res.result.kept.length) {
    toast(`Kept the ZCSDK Runtime on (${res.result.kept.join(', ')}) — installed SDK mods need it. Settings → ZCSDK Runtime → Remove takes it out.`, 'info', 9000);
  }
  for (const e of res.result.errors.slice(0, 3)) toast(e, 'error', 7000);
});

// ------------------------------------------------------------------ version vault

function versionLabel(v) { return v ? `v${v}` : 'unversioned'; }

async function openVersionsModal(mod) {
  const data = await call('modVersions', mod.id);
  if (!data) return;
  $('#versions-sub').textContent = `“${data.current.name}” — installed: ${versionLabel(data.current.version)}. ` +
    'Old versions are archived automatically when a mod updates; rolling back archives the current version too, so you can roll forward again. Squad profiles re-apply the version they were saved with.';
  const list = $('#versions-list');
  list.innerHTML = '';
  if (!data.entries.length) {
    const empty = document.createElement('div');
    empty.className = 'dim';
    empty.style.padding = '10px 4px';
    empty.textContent = 'No archived versions yet — they appear here after the first update (or rollback) of this mod.';
    list.appendChild(empty);
  }
  for (const e of data.entries) {
    const row = document.createElement('div');
    row.className = 'import-row';
    const info = document.createElement('div');
    info.className = 'import-info';
    const name = document.createElement('div');
    name.className = 'import-name';
    name.textContent = versionLabel(e.version);
    const meta = document.createElement('div');
    meta.className = 'import-meta';
    meta.textContent = `archived ${new Date(e.savedAt).toLocaleString()}`;
    info.append(name, meta);
    const btn = document.createElement('button');
    btn.className = 'btn tiny primary';
    btn.textContent = '↩ Roll back';
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const res = await call('rollbackVersion', mod.id, e.entryId);
        if (!res) return;
        state = res.state;
        render();
        $('#versions-modal').classList.add('hidden');
        toast(`“${res.name}” switched to ${versionLabel(res.version)}. The previous version is in the vault.`);
      } finally {
        btn.disabled = false;
      }
    });
    row.append(info, btn);
    list.appendChild(row);
  }
  $('#versions-modal').classList.remove('hidden');
}

$('#btn-check-updates').addEventListener('click', async () => {
  const btn = $('#btn-check-updates');
  btn.disabled = true;
  btn.textContent = '⟳ Checking…';
  try {
    const res = await call('checkUpdates');
    if (!res) return;
    state = res.state;
    render();
    const { checked, updates, errors } = res.results;
    // Nexus's request limit, said plainly and with the time to come back.
    if (res.results.limited) toast(res.results.limited.message, 'warn', 9000);
    else if (res.results.skippedNexus) toast(`Nexus mods were skipped this time — ${res.results.skippedNexus.reason}.`, 'warn', 9000);
    if (!checked) toast('No mods have an update source (Nexus/GitHub installs are tracked).', 'info', 6000);
    else toast(updates ? `${updates} update(s) available.` : `All ${checked} tracked mod(s) are up to date.`, updates ? 'warn' : 'info', 6000);
    if (res.results.ue4ssUpdate) toast(`UE4SS for Star Wars Zero Company ${res.results.ue4ssUpdate.latestBuild} is on Nexus (you have ${res.results.ue4ssUpdate.currentBuild}) — Settings → UE4SS.`, 'warn', 8000);
    if (res.results.retocUpdate) toast(`retoc ${res.results.retocUpdate.latest} is out (you have ${res.results.retocUpdate.installed}) — Settings → retoc → Update.`, 'warn', 8000);
    for (const e of errors.slice(0, 3)) toast(e, 'error', 6000);
  } finally {
    btn.disabled = false;
    btn.textContent = '⟳ Check updates';
  }
});

$('#btn-update-all').addEventListener('click', async () => {
  const targetIds = state.mods
    .filter((m) => m.updateInfo && m.updateInfo.available && m.updateInfo.auto)
    .map((m) => m.id);
  for (const id of targetIds) {
    // A multi-entry archive update replaces its siblings too — re-check
    // against the freshest state before asking for another update.
    const mod = state.mods.find((m) => m.id === id);
    if (!mod || !mod.updateInfo || !mod.updateInfo.available) continue;
    const res = await call('updateMod', id);
    if (res && res.updated) { state = res.state; toast(`“${mod.name}” updated.`); }
    else if (res && res.state) state = res.state;
  }
  progressToastIdle();
  render();
});

// ------------------------------------------------------------------ load order

function orderableMods() {
  return state.mods
    .filter((m) => ['pak', 'iostore'].includes(m.modType))
    .sort((a, b) => (a.loadPriority || 0) - (b.loadPriority || 0));
}

function renderOrder() {
  const list = $('#order-list');
  list.innerHTML = '';
  const mods = orderableMods();
  $('#order-empty').classList.toggle('hidden', mods.length > 0);
  // "Keep original pak file names" on: the game orders ~mods by file name,
  // so the list is shown (and kept) but marked as not applied, and locked.
  const originalNames = !!(state && state.settings.keepOriginalPakNames);
  $('#order-original-note').classList.toggle('hidden', !originalNames || !mods.length);
  if (originalNames) pendingOrder = null;
  const pakName = (m) => (m.files || []).map((f) => f.libraryRelative.split(/[\\/]/).pop())
    .filter((n) => /\.(pak|utoc|ucas)$/i.test(n)).sort((x, y) => x.toLowerCase().localeCompare(y.toLowerCase()))[0] || '';
  const order = pendingOrder
    ? pendingOrder.map((id) => mods.find((m) => m.id === id)).filter(Boolean)
    : mods;

  order.forEach((mod, idx) => {
    const row = document.createElement('div');
    row.className = `order-row${mod.enabled ? '' : ' disabled-mod'}${originalNames ? ' order-off' : ''}`;
    row.draggable = !originalNames;
    row.dataset.id = mod.id;
    if (originalNames) row.title = 'Not applied while original names are kept — the game loads ~mods alphabetically by file name.';

    const grip = document.createElement('span');
    grip.className = 'order-grip';
    grip.textContent = '⣿';
    const num = document.createElement('span');
    num.className = 'order-num';
    num.textContent = String(idx + 1).padStart(2, '0');
    const name = document.createElement('span');
    name.className = 'order-name';
    name.textContent = mod.name;
    const hint = document.createElement('span');
    hint.className = 'order-hint';
    hint.textContent = originalNames
      ? `not applied · file ${pakName(mod)}`
      : (idx === order.length - 1 ? 'loads last — wins conflicts' : '');
    row.append(grip, num, name, hint);

    row.addEventListener('dragstart', (e) => {
      row.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', mod.id);
    });
    row.addEventListener('dragend', () => row.classList.remove('dragging'));
    list.appendChild(row);
  });

  $('#btn-apply-order').disabled = !pendingOrder || originalNames;
  $('#btn-rollback-order').disabled = !(state && state.lastOrderBackup) || originalNames;
  $('#btn-suggest-order').disabled = originalNames;
}

$('#order-list').addEventListener('dragover', onOrderDragOver);

function onOrderDragOver(e) {
  e.preventDefault();
  if (state && state.settings.keepOriginalPakNames) return; // order locked
  const dragging = $('#order-list .order-row.dragging');
  if (!dragging) return;
  const rows = $$('#order-list .order-row:not(.dragging)');
  let after = null;
  for (const row of rows) {
    const box = row.getBoundingClientRect();
    if (e.clientY < box.top + box.height / 2) { after = row; break; }
  }
  const list = $('#order-list');
  if (after) list.insertBefore(dragging, after);
  else list.appendChild(dragging);
  pendingOrder = $$('#order-list .order-row').map((r) => r.dataset.id);
  $$('#order-list .order-row').forEach((r, i) => {
    r.querySelector('.order-num').textContent = String(i + 1).padStart(2, '0');
    r.querySelector('.order-hint').textContent = i === $$('#order-list .order-row').length - 1 ? 'loads last — wins conflicts' : '';
  });
  $('#btn-apply-order').disabled = false;
}

$('#btn-suggest-order').addEventListener('click', async () => {
  const suggestion = await call('suggestLoadOrder');
  if (!suggestion) return;
  if (!suggestion.changed) {
    toast('Current order already matches the suggestion.');
    return;
  }
  pendingOrder = suggestion.orderedIds;
  renderOrder();
  toast(suggestion.rationale, 'info', 7000);
  for (const d of suggestion.decisions.slice(0, 4)) toast(d, 'warn', 8000);
  toast('Review the suggested order, then press Apply.', 'info', 7000);
});

// Review-before-apply: show which conflict winners the drafted order changes,
// then apply only on confirmation. The old order stays available for rollback.
$('#btn-apply-order').addEventListener('click', async () => {
  if (!pendingOrder) return;
  const preview = await call('previewLoadOrder', pendingOrder);
  if (!preview) return;
  const sub = $('#order-review-sub');
  sub.textContent = `${preview.movedCount} mod(s) move.` + (preview.pairs.length
    ? ` ${preview.changedCount ? `${preview.changedCount} conflict winner(s) change:` : 'No conflict winners change.'}`
    : ' No conflicts between orderable mods.');
  const list = $('#order-review-list');
  list.innerHTML = '';
  for (const p of preview.pairs) {
    const row = document.createElement('div');
    row.className = 'import-row order-review-row';
    const info = document.createElement('div');
    info.className = 'import-info';
    const name = document.createElement('div');
    name.className = 'import-name';
    name.textContent = `${p.aName} ↔ ${p.bName}`;
    const meta = document.createElement('div');
    meta.className = 'import-meta';
    const overlap = p.packageCount
      ? `${p.packageCount} shared asset${p.packageCount === 1 ? '' : 's'}`
      : `${p.fileCount} matching file${p.fileCount === 1 ? '' : 's'}`;
    meta.textContent = p.changed
      ? `${overlap} · winner changes: ${p.oldWinnerName} → ${p.newWinnerName}`
      : `${overlap} · winner stays: ${p.newWinnerName}`;
    if (p.changed) row.classList.add('winner-changes');
    info.append(name, meta);
    row.appendChild(info);
    list.appendChild(row);
  }
  $('#order-review-modal').classList.remove('hidden');
});

$('#btn-order-review-apply').addEventListener('click', async () => {
  $('#order-review-modal').classList.add('hidden');
  if (!pendingOrder) return;
  const data = await call('applyLoadOrder', pendingOrder);
  if (data) {
    state = data;
    pendingOrder = null;
    render();
    toast('Load order applied — deployed paks renumbered. “Undo last apply” restores the old order.');
  }
});

$('#btn-rollback-order').addEventListener('click', async () => {
  const data = await call('rollbackLoadOrder');
  if (data) {
    state = data;
    pendingOrder = null;
    render();
    toast('Previous load order restored. Pressing again re-applies the undone order.');
  }
});

// ------------------------------------------------------------------ UE4SS start order (mods.txt)

function renderUe4ssOrder() {
  const section = $('#ue4ss-order-section');
  const st = state.ue4ssOrder || { managed: [], others: [], applied: false };
  const show = st.managed.length > 0 || st.applied;
  section.classList.toggle('hidden', !show);
  if (!show) { pendingUe4ssOrder = null; return; }

  const list = $('#ue4ss-order-list');
  list.innerHTML = '';
  const order = pendingUe4ssOrder
    ? pendingUe4ssOrder.map((id) => st.managed.find((m) => m.id === id)).filter(Boolean)
    : st.managed;

  order.forEach((m, idx) => {
    const row = document.createElement('div');
    row.className = 'order-row ue4ss-row';
    row.draggable = true;
    row.dataset.id = m.id;
    const grip = document.createElement('span');
    grip.className = 'order-grip';
    grip.textContent = '⣿';
    const num = document.createElement('span');
    num.className = 'order-num';
    num.textContent = String(idx + 1).padStart(2, '0');
    const name = document.createElement('span');
    name.className = 'order-name';
    name.textContent = m.name;
    const pass = document.createElement('span');
    pass.className = `ue4ss-pass pass-${m.pass}`;
    pass.textContent = m.pass === 'dll' ? 'DLL PASS' : 'LUA PASS';
    pass.title = m.pass === 'dll'
      ? 'Starts while the UE4SS runtime initializes — before every Lua mod.'
      : 'Starts once the Lua scripting runtime exists.';
    row.append(grip, num, name, pass);
    row.addEventListener('dragstart', (e) => {
      row.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', m.id);
    });
    row.addEventListener('dragend', () => row.classList.remove('dragging'));
    list.appendChild(row);
  });

  // First apply opts in even without reordering; afterwards only a change arms it.
  $('#btn-apply-ue4ss-order').disabled = !(pendingUe4ssOrder || (!st.applied && st.managed.length));
  const notes = [];
  notes.push(st.applied
    ? 'Managed block active in mods.txt — entries live just before Keybinds, its warning kept attached.'
    : 'Applying writes a managed block into mods.txt (before the Keybinds entry) and retires the enabled.txt markers.');
  if (st.others.length) {
    notes.push(`Unmanaged entries preserved as-is: ${st.others.map((o) => `${o.name}${o.enabled ? '' : ' (off)'}`).join(', ')}.`);
  }
  $('#ue4ss-order-note').textContent = notes.join('  ');
}

$('#ue4ss-order-list').addEventListener('dragover', (e) => {
  e.preventDefault();
  const dragging = $('#ue4ss-order-list .order-row.dragging');
  if (!dragging) return;
  const rows = $$('#ue4ss-order-list .order-row:not(.dragging)');
  let after = null;
  for (const row of rows) {
    const box = row.getBoundingClientRect();
    if (e.clientY < box.top + box.height / 2) { after = row; break; }
  }
  const list = $('#ue4ss-order-list');
  if (after) list.insertBefore(dragging, after);
  else list.appendChild(dragging);
  pendingUe4ssOrder = $$('#ue4ss-order-list .order-row').map((r) => r.dataset.id);
  $$('#ue4ss-order-list .order-row').forEach((r, i) => {
    r.querySelector('.order-num').textContent = String(i + 1).padStart(2, '0');
  });
  $('#btn-apply-ue4ss-order').disabled = false;
});

$('#btn-apply-ue4ss-order').addEventListener('click', async () => {
  const st = state.ue4ssOrder || { managed: [] };
  const ids = pendingUe4ssOrder || st.managed.map((m) => m.id);
  if (!ids.length) return;
  const data = await call('applyUe4ssOrder', ids);
  if (data) {
    state = data;
    pendingUe4ssOrder = null;
    render();
    toast('UE4SS start order written to mods.txt (managed block, before Keybinds).');
  }
});

// ------------------------------------------------------------------ diagnostics

$('#btn-run-diag').addEventListener('click', runDiagnostics);

$('#btn-copy-report').addEventListener('click', async () => {
  const btn = $('#btn-copy-report');
  btn.disabled = true;
  try {
    const res = await call('supportReport');
    if (!res) return;
    await navigator.clipboard.writeText(res.text);
    toast('Support report copied — paths, usernames and machine names are scrubbed. Paste it into a bug report.', 'info', 8000);
  } catch (err) {
    toast(`Could not copy the report: ${err.message}`, 'error', 6000);
  } finally {
    btn.disabled = false;
  }
});

$('#btn-save-report').addEventListener('click', async () => {
  const res = await call('saveSupportReport');
  if (res && res.saved) toast(`Sanitized report saved as ${res.file}.`, 'info', 6000);
});

async function runDiagnostics() {
  const data = await call('runDiagnostics');
  if (!data) return;
  const icons = { good: '✔', info: 'ℹ', warning: '⚠', error: '✖' };
  const list = $('#diag-list');
  list.innerHTML = '';
  for (const item of data.items) {
    const row = document.createElement('div');
    row.className = `diag-row ${item.level}`;
    const icon = document.createElement('span');
    icon.className = 'diag-icon';
    icon.textContent = icons[item.level] || '·';
    const body = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'diag-title';
    title.textContent = item.title;
    const msg = document.createElement('div');
    msg.className = 'diag-msg';
    msg.textContent = item.message;
    msg.title = item.message; // slim tiles clamp to two lines — hover for full text
    body.append(title, msg);
    row.append(icon, body);
    // A one-click fix the check offers (today: the UE4SS install / update /
    // switch to the Star Wars Zero Company build from Nexus).
    if (item.fix && DIAG_FIXES[item.fix.action]) {
      const fix = document.createElement('button');
      fix.className = 'btn tiny primary diag-fix';
      fix.textContent = item.fix.label;
      fix.addEventListener('click', async () => {
        fix.disabled = true;
        try { await DIAG_FIXES[item.fix.action](); } finally {
          fix.disabled = false;
          progressToastIdle();
          runDiagnostics();
        }
      });
      row.appendChild(fix);
    }
    list.appendChild(row);
  }
  renderConflictDetail();
}

const DIAG_FIXES = {
  'ue4ss-install': async () => { const r = await runUe4ssInstall(); if (r) ue4ssInstalledToast(r); },
  'ue4ss-switch': async () => { const r = await runUe4ssInstall(); if (r) ue4ssInstalledToast(r); },
  'ue4ss-update': async () => { const r = await runUe4ssInstall(); if (r) ue4ssInstalledToast(r); },
};

function modName(id) {
  const m = state.mods.find((x) => x.id === id);
  return m ? m.name : id;
}

function conflictSummaryText(c) {
  const parts = [];
  if (c.packageCount) parts.push(`${c.packageCount} overlapping asset${c.packageCount === 1 ? '' : 's'}`);
  if (c.fileCount) parts.push(`${c.fileCount} matching file name${c.fileCount === 1 ? '' : 's'}`);
  if (c.hookCount) parts.push(`${c.hookCount} shared UE4SS hook/keybind${c.hookCount === 1 ? '' : 's'}`);
  return parts.join(', ') || 'overlap';
}

// One conflict pair as a DOM row: names, certainty, overlap summary, samples, winner.
function buildConflictRow(c) {
  const row = document.createElement('div');
  row.className = `conflict-row ${c.certainty}`;

  const head = document.createElement('div');
  head.className = 'conflict-head';
  const badge = document.createElement('span');
  badge.className = `certainty-badge ${c.certainty}`;
  badge.textContent = c.certainty === 'confirmed' ? 'CONFIRMED' : 'SUSPECTED';
  badge.title = c.certainty === 'confirmed'
    ? 'These mods modify the same game assets (verified with retoc).'
    : 'These mods ship identically named files and may modify the same content.';
  const names = document.createElement('span');
  names.className = 'conflict-names';
  names.textContent = `${modName(c.aId)}  ↔  ${modName(c.bId)}`;
  head.append(badge, names);

  const summary = document.createElement('div');
  summary.className = 'conflict-summary';
  const hookOnly = c.hookCount && !c.packageCount && !c.fileCount;
  if (hookOnly) {
    // Hooks stack in UE4SS — there is no single winner; both callbacks run.
    summary.textContent = `${conflictSummaryText(c)} — both mods' callbacks run, in UE4SS load order (mods.txt)`;
  } else {
    const winner = document.createElement('span');
    winner.className = 'winner';
    winner.textContent = modName(c.winnerId);
    summary.append(
      document.createTextNode(`${conflictSummaryText(c)} — `),
      winner,
      document.createTextNode(' loads later and wins'),
    );
  }

  row.append(head, summary);

  if (c.samples && c.samples.length) {
    const list = document.createElement('div');
    list.className = 'conflict-samples';
    for (const s of c.samples) {
      const line = document.createElement('div');
      line.textContent = s;
      list.appendChild(line);
    }
    const hidden = c.packageCount + c.fileCount - c.samples.length;
    if (hidden > 0) {
      const more = document.createElement('div');
      more.className = 'dim';
      more.textContent = `… and ${hidden} more`;
      list.appendChild(more);
    }
    row.appendChild(list);
  }
  return row;
}

// Inline expansion under a Hangar Bay mod row.
function buildConflictPanel(mod, myConflicts) {
  const panel = document.createElement('div');
  panel.className = 'conflict-expand';
  for (const c of myConflicts) panel.appendChild(buildConflictRow(c));
  const hint = document.createElement('div');
  hint.className = 'conflict-hint dim';
  hint.textContent = 'Resolve by disabling one mod, or set which one wins in Load Order (later = wins).';
  panel.appendChild(hint);
  return panel;
}

function renderConflictDetail() {
  renderConflictMatrix();
  const box = $('#conflict-detail');
  box.innerHTML = '';
  if (state.conflicts.length) {
    const h = document.createElement('h3');
    h.textContent = 'CONFLICT REPORT';
    box.appendChild(h);
    for (const c of state.conflicts) box.appendChild(buildConflictRow(c));
  }
  renderUe4ssHookReport();
}

// Hook/keybind collisions across ALL active UE4SS mods, including unmanaged
// folders in the game's ue4ss/Mods (which the pairwise report can't cover).
function renderUe4ssHookReport() {
  const box = $('#ue4ss-hook-report');
  box.innerHTML = '';
  const report = state.ue4ssHooks;
  if (!report || !report.entries.length) return;

  const h = document.createElement('h3');
  h.textContent = 'UE4SS HOOK REPORT';
  box.appendChild(h);

  const summary = document.createElement('div');
  summary.className = 'diag-msg';
  const names = report.entries
    .map((e) => `${e.name}${e.managed ? '' : ' (unmanaged)'} — ${e.hooks.length} hook${e.hooks.length === 1 ? '' : 's'}, ${e.keybinds.length} keybind${e.keybinds.length === 1 ? '' : 's'}`);
  summary.textContent = `Scanned ${report.entries.length} active UE4SS mod(s): ${names.join(' · ')}`;
  box.appendChild(summary);

  if (!report.conflicts.length) {
    const ok = document.createElement('div');
    ok.className = 'diag-msg';
    ok.style.marginTop = '6px';
    ok.textContent = 'No shared hook or keybind targets — mods do not collide.';
    box.appendChild(ok);
    return;
  }

  for (const c of report.conflicts) {
    const row = document.createElement('div');
    row.className = 'conflict-row suspected';

    const head = document.createElement('div');
    head.className = 'conflict-head';
    const badge = document.createElement('span');
    badge.className = 'certainty-badge suspected';
    badge.textContent = c.kind === 'keybind' ? 'KEYBIND' : 'HOOK';
    badge.title = c.kind === 'keybind'
      ? 'Both mods bind this key — every callback fires on one press.'
      : 'Both mods hook this UFunction — callbacks stack; mods that change params/returns can fight.';
    const names2 = document.createElement('span');
    names2.className = 'conflict-names';
    names2.textContent = c.members.map((m) => m.name + (m.managed ? '' : ' (unmanaged)')).join('  ↔  ');
    head.append(badge, names2);

    const target = document.createElement('div');
    target.className = 'conflict-samples';
    const line = document.createElement('div');
    line.textContent = c.key;
    target.appendChild(line);

    const note = document.createElement('div');
    note.className = 'conflict-summary';
    note.textContent = c.kind === 'keybind'
      ? 'Rebind one mod’s key (edit its Scripts/main.lua) to avoid double-triggering.'
      : 'Callbacks run in UE4SS load order (mods.txt). Usually fine unless both alter the same values.';

    row.append(head, target, note);
    box.appendChild(row);
  }
}

// N×N grid of enabled mods; cells mark confirmed/suspected incompatibilities.
function renderConflictMatrix() {
  const box = $('#conflict-matrix');
  box.innerHTML = '';
  const mods = state.mods.filter((m) => m.enabled);
  if (mods.length < 2) return;
  const pairMap = new Map();
  for (const c of state.conflicts) {
    pairMap.set(`${c.aId}|${c.bId}`, c);
    pairMap.set(`${c.bId}|${c.aId}`, c);
  }

  const h = document.createElement('h3');
  h.textContent = 'COMPATIBILITY MATRIX';
  box.appendChild(h);

  const wrap = document.createElement('div');
  wrap.className = 'matrix-wrap';
  const table = document.createElement('table');
  table.className = 'matrix';

  const header = document.createElement('tr');
  header.appendChild(document.createElement('th'));
  for (const m of mods) {
    const th = document.createElement('th');
    th.className = 'matrix-col';
    const span = document.createElement('span');
    span.textContent = m.name.length > 18 ? m.name.slice(0, 17) + '…' : m.name;
    span.title = m.name;
    th.appendChild(span);
    header.appendChild(th);
  }
  table.appendChild(header);

  for (const rowMod of mods) {
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.className = 'matrix-row';
    th.textContent = rowMod.name.length > 26 ? rowMod.name.slice(0, 25) + '…' : rowMod.name;
    th.title = rowMod.name;
    tr.appendChild(th);
    for (const colMod of mods) {
      const td = document.createElement('td');
      if (rowMod.id === colMod.id) {
        td.className = 'matrix-self';
        td.textContent = '·';
      } else {
        const c = pairMap.get(`${rowMod.id}|${colMod.id}`);
        if (c) {
          td.className = `matrix-hit ${c.certainty}`;
          td.textContent = c.certainty === 'confirmed' ? '✖' : '▲';
          const winner = modName(c.winnerId);
          td.title = `${modName(c.aId)} ↔ ${modName(c.bId)}: ${conflictSummaryText(c)} — ${winner} wins`;
        } else {
          td.className = 'matrix-clear';
          td.textContent = '✔';
          td.title = 'No overlap detected';
        }
      }
      tr.appendChild(td);
    }
    table.appendChild(tr);
  }
  wrap.appendChild(table);
  box.appendChild(wrap);

  const legend = document.createElement('div');
  legend.className = 'matrix-legend dim';
  legend.textContent = '✔ compatible · ▲ suspected overlap · ✖ confirmed asset overlap — hover a cell for details';
  box.appendChild(legend);
}

// ------------------------------------------------------------------ settings

function renderProfiles() {
  const sel = $('#profile-select');
  const current = sel.value;
  sel.innerHTML = '<option value="">— select —</option>';
  for (const p of state.profiles || []) {
    const opt = document.createElement('option');
    opt.value = p.id;
    const active = p.entries.filter((e) => e.enabled).length;
    opt.textContent = `${p.name} (${active} active)`;
    sel.appendChild(opt);
  }
  if ([...sel.options].some((o) => o.value === current)) sel.value = current;
}

$('#btn-profile-save').addEventListener('click', async () => {
  const name = await zcPrompt('PROFILE DESIGNATION');
  if (!name) return;
  const data = await call('saveProfile', name);
  if (data) { state = data; render(); toast(`Profile “${name}” saved (current mods + order).`); }
});
$('#btn-profile-apply').addEventListener('click', async () => {
  const id = $('#profile-select').value;
  if (!id) { toast('Select a profile first.', 'warn'); return; }
  const res = await call('applyProfile', id);
  if (res) {
    state = res.state;
    pendingOrder = null;
    render();
    toast(`Profile “${res.profileName}” deployed.`);
    for (const w of res.warnings) toast(w, 'warn', 7000);
  }
});
$('#btn-profile-delete').addEventListener('click', async () => {
  const sel = $('#profile-select');
  const id = sel.value;
  if (!id) { toast('Select a profile first.', 'warn'); return; }
  const name = sel.options[sel.selectedIndex].textContent;
  if (!window.confirm(`Delete profile ${name}? Installed mods are not affected.`)) return;
  const data = await call('deleteProfile', id);
  if (data) { state = data; render(); toast('Profile deleted.'); }
});

// "1,950 of 2,000 this hour (resets 16:00) · 19,900 of 20,000 today (resets 00:00 UTC)"
function formatNexusQuota(q) {
  if (!q || !q.known || !q.hourly || q.hourly.remaining == null) {
    return 'Not known yet — shown after the next request to Nexus Mods';
  }
  const n = (v) => Number(v).toLocaleString();
  const pad = (v) => String(v).padStart(2, '0');
  const local = (iso) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const utc = (iso) => { const d = new Date(iso); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`; };
  const parts = [`${n(q.hourly.remaining)} of ${n(q.hourly.limit)} this hour${q.hourly.resetAt ? ` (resets ${local(q.hourly.resetAt)})` : ''}`];
  if (q.daily && q.daily.remaining != null) {
    parts.push(`${n(q.daily.remaining)} of ${n(q.daily.limit)} today${q.daily.resetAt ? ` (resets ${utc(q.daily.resetAt)})` : ''}`);
  }
  return parts.join(' · ');
}

function renderSettings() {
  renderProfiles();
  // Nexus
  const nx = state.nexus || {};
  const atRest = nx.tokensEncrypted ? ' · tokens encrypted at rest'
    : (nx.tokensSessionOnly ? ' · signed in for this session only (no secure key store on this system — tokens are not saved)' : '');
  $('#nexus-status').textContent = nx.signedIn
    ? (nx.user
      ? `Signed in as ${nx.user.name} · ${nx.user.isPremium ? 'Premium' : 'Free'} member${atRest}`
      : `Signed in${atRest}`)
    : 'Not signed in';
  $('#btn-nexus-signin').classList.toggle('hidden', !!nx.signedIn);
  $('#btn-nexus-verify').classList.toggle('hidden', !nx.signedIn);
  $('#btn-nexus-signout').classList.toggle('hidden', !nx.signedIn);
  // Read-only: this app has no adult-content switch of its own. It reports
  // what the signed-in Nexus account says and points at the page to change it.
  $('#nexus-adult').textContent = !nx.signedIn
    ? 'hidden — sign in and enable it in your Nexus account preferences to see it here'
    : (nx.adultAllowed ? 'shown (your Nexus account preference)' : 'hidden');
  // What Nexus's own rate-limit headers last reported. The hourly reset is
  // shown in local time (it is a wall-clock "come back at" for the user); the
  // daily one is stated in UTC, which is how Nexus rolls it over.
  $('#nexus-quota').textContent = formatNexusQuota(nx.quota);
  $('#nxm-status').textContent = nx.nxmRegistered
    ? 'Registered — “Mod Manager Download” buttons install here'
    : 'Not registered';
  $('#btn-nxm-register').textContent = nx.nxmRegistered ? 'Unregister' : 'Register handler';
  // UE4SS — always "UE4SS for Star Wars Zero Company" from Nexus Mods.
  const ue4ssRel = state.ue4ss.release;
  const ue4ssUp = state.ue4ss.update || {};
  const ue4ssOrigin = state.ue4ss.origin || { origin: 'none' };
  const fmtDate = (d) => (d ? new Date(d).toLocaleDateString() : '');
  let ue4ssTail = '';
  // The tested game build a Nexus install recorded, or the one the page states now.
  const gb = state.detection && state.detection.buildId;
  const testedVs = (tested) => (tested
    ? `tested on game build ${tested}${gb ? (String(gb) === String(tested) ? ' — matches yours' : ` — yours is ${gb}`) : ''}`
    : 'tested game build not stated');
  const nxPage = ue4ssUp.nexus;
  if (ue4ssOrigin.origin === 'nexus') {
    ue4ssTail = ` Installed: UE4SS for Star Wars Zero Company from Nexus${ue4ssUp.currentBuild ? ` ${ue4ssUp.currentBuild}` : (ue4ssOrigin.build ? ` v${ue4ssOrigin.build}` : '')}${ue4ssRel && ue4ssRel.installedAt ? ` (${fmtDate(ue4ssRel.installedAt)})` : ''} — ${testedVs((ue4ssRel && ue4ssRel.testedBuild) || (nxPage && nxPage.testedBuild))}.`;
    if (ue4ssUp.available) {
      ue4ssTail += ` NEWER FILE ON NEXUS: ${ue4ssUp.latestBuild} from ${fmtDate(ue4ssUp.latestDate)}.`;
      if (state.ue4ss.pending && state.ue4ss.pending.reason === 'game-running') ue4ssTail += ' It installs as soon as the game is closed.';
    } else if (ue4ssUp.latest) ue4ssTail += ' Up to date.';
  } else if (ue4ssOrigin.origin === 'stock' || ue4ssOrigin.origin === 'unknown') {
    ue4ssTail = ` ${ue4ssOrigin.reason || ''}`;
  } else {
    ue4ssTail = ' Download & install fetches “UE4SS for Star Wars Zero Company” from Nexus Mods — UE4SS plus this game’s signatures, loader settings and helpers.';
  }
  if (nxPage && ue4ssOrigin.origin !== 'nexus') ue4ssTail += ` On Nexus now: v${nxPage.version || '?'} (${fmtDate(nxPage.date)}), ${testedVs(nxPage.testedBuild)}.`;
  $('#ue4ss-settings-status').textContent = state.ue4ss.message + ue4ssTail;
  // A stock / unknown UE4SS: the notice with the one-click switch.
  const notice = $('#ue4ss-origin-notice');
  const switchable = !!ue4ssOrigin.switchable;
  notice.classList.toggle('hidden', !switchable);
  if (switchable) {
    $('#ue4ss-origin-text').textContent = ue4ssOrigin.origin === 'stock'
      ? 'UE4SS installed is the stock build — switch to the Star Wars Zero Company UE4SS (Nexus).'
      : 'Mod Command cannot tell which UE4SS is installed — switch to the Star Wars Zero Company UE4SS (Nexus) so it can be kept up to date.';
  }
  const ue4ssBtn = $('#btn-install-ue4ss');
  ue4ssBtn.textContent = !state.ue4ss.installed ? 'Download & install (Nexus)'
    : switchable ? 'Switch to the Nexus build'
      : (ue4ssUp.available ? `Update to ${ue4ssUp.latestBuild}` : 'Reinstall (Nexus)');
  ue4ssBtn.title = switchable
    ? 'Replaces UE4SS’s own files with “UE4SS for Star Wars Zero Company” from Nexus Mods — your ue4ss\\Mods, mods.txt and settings are kept, and the current build is kept in ⧗ Versions'
    : 'Installs “UE4SS for Star Wars Zero Company” from Nexus Mods — your UE4SS mods, mods.txt and settings are kept';
  ue4ssBtn.classList.toggle('primary', !!ue4ssUp.available || switchable || !state.ue4ss.installed);
  $('#chk-ue4ss-auto').checked = state.ue4ss.autoUpdate !== false;
  // ZCSDK Runtime (newest GitHub release; bundled copy as the offline fallback)
  const zc = state.zcsdk || {};
  const zcPkg = zc.available || null;
  $('#zcsdk-settings-status').textContent = zc.message || '—';
  const zcBtn = $('#btn-install-zcsdk');
  zcBtn.disabled = !zcPkg;
  zcBtn.textContent = !zcPkg ? 'Unavailable'
    : (zc.installed ? (zc.updateAvailable ? `Update to ${zcPkg.version}` : 'Reinstall') : `Install ${zcPkg.version || ''}`.trim());
  const zcRemove = $('#btn-remove-zcsdk');
  zcRemove.classList.toggle('hidden', !state.mods.some((m) => m.runtimePart));
  zcRemove.title = 'Removes both parts of the ZCSDK Runtime (ZCSDKBridge and ZCSDKLoader) together';
  zcBtn.title = !zcPkg ? 'GitHub is unreachable and this build has no bundled runtime copy.'
    : (zcPkg.source === 'github'
      ? `Downloads ZCSDK Runtime ${zcPkg.version} from the EnvianMods/ZCSDK-Runtime-Release GitHub repo`
      : `Installs the bundled ZCSDK Runtime ${zcPkg.version || ''}`.trim());
  $('#set-game-path').textContent = state.settings.gamePath || 'Not set';
  const storage = state.storage || {};
  $('#set-storage-path').textContent = storage.root
    ? `${storage.root}${storage.inGameFolder ? '  (game folder — survives app updates)' : (storage.custom ? '  (custom)' : '  (app folder)')}`
    : '—';
  $('#btn-storage-reset').disabled = !state.settings.gamePath || storage.inGameFolder;
  $('#set-retoc-path').textContent = state.settings.retocPath || (state.retoc.found ? `Auto: ${state.retoc.path}` : 'Auto-detect (not found)');
  {
    const ru = state.retoc.update || {};
    const rec = state.retoc.installedRecord;
    let txt = state.retoc.found ? `Installed: ${state.retoc.version || 'version unknown'}` : 'Not installed';
    if (ru.latest) txt += ru.available ? ` · NEWER RELEASE ON GITHUB: ${ru.latest}${ru.latestDate ? ` (${new Date(ru.latestDate).toLocaleDateString()})` : ''}` : ` · latest GitHub release ${ru.latest} — current`;
    else txt += ' · GitHub not checked yet';
    if (rec && rec.installedAt) txt += ` · updated from GitHub ${new Date(rec.installedAt).toLocaleDateString()}`;
    $('#retoc-update-status').textContent = txt;
    const up = $('#btn-update-retoc');
    up.textContent = ru.available ? `Update to ${ru.latest}` : (state.retoc.found ? 'Reinstall latest' : 'Install from GitHub');
    up.classList.toggle('primary', !!ru.available);
  }
  $('#set-7z-path').textContent = state.settings.sevenZipPath
    || (state.sevenZipBundled ? 'Bundled with Mod Command (7-Zip 25.01)' : (state.sevenZip ? 'Auto-detected' : 'Auto-detect (not found)'));
  $('#set-theme').value = currentTheme();
  $('#chk-close-on-launch').checked = !!state.settings.closeOnLaunch;
  $('#chk-reduced-motion').checked = !!state.settings.reducedMotion;
  $('#set-nexus-via').value = state.settings.nexusDownloadVia === 'browser' ? 'browser' : 'panel';
  $('#chk-keep-pak-names').checked = !!state.settings.keepOriginalPakNames;
  // Game update freeze
  const uf = state.updateFreeze || {};
  const chk = $('#chk-update-freeze');
  chk.checked = !!uf.wanted;
  chk.disabled = !uf.supported;
  $('#freeze-status').textContent = !uf.supported
    ? (state.detection && state.detection.launcher === 'ea'
      ? 'Not available for the EA App edition — disable auto-updates in the EA App settings instead'
      : 'Not available (needs a Steam-manifest install)')
    : uf.wanted
      ? (uf.frozen && uf.behavior === '1'
        ? 'ACTIVE — manifest locked. Play with DIRECT LAUNCH (no update check); LAUNCH GAME and Steam\'s Play button run Steam\'s update check and show "Disk write error" while an update is pending (that is the freeze working)'
        : 'Enabled but not fully applied — toggle off and on to re-apply')
      : 'Off — Steam updates the game normally';
}

$('#chk-update-freeze').addEventListener('change', async (e) => {
  const enabling = e.target.checked;
  if (enabling && !window.confirm(
    'Freeze game updates?\n\nThe game will stop auto-updating (protecting your modded playthrough), but:\n' +
    '• online modes may require the current build\n' +
    '• play with DIRECT LAUNCH (local exe, no update check). LAUNCH GAME and Steam\'s own Play\n' +
    '  button run Steam\'s update check — while an update is pending they show "An error occurred\n' +
    '  while launching this game: Disk write error", which is the freeze blocking the update,\n' +
    '  not a broken install\n\n' +
    'You can turn this off any time.')) {
    e.target.checked = false;
    return;
  }
  const data = await call('setUpdateFreeze', enabling);
  if (data) {
    state = data;
    render();
    toast(enabling
      ? 'Game updates frozen — the manifest is locked and launches go direct.'
      : 'Game updates unfrozen — Steam will update the game normally again.');
  } else {
    e.target.checked = !enabling;
  }
});

$('#btn-storage-change').addEventListener('click', async () => {
  const data = await call('chooseStorageDir');
  if (data) { state = data; render(); }
});
$('#btn-storage-reset').addEventListener('click', async () => {
  const data = await call('resetStorageDir');
  if (data) { state = data; render(); toast('Mod archive moved back to the game folder default.'); }
});

$('#btn-browse-game').addEventListener('click', async () => {
  const data = await call('browseGamePath');
  if (data) { state = data; render(); }
});
$('#btn-check-retoc').addEventListener('click', async () => {
  const btn = $('#btn-check-retoc');
  btn.disabled = true;
  try {
    const res = await call('checkRetoc');
    if (!res) return;
    state = res.state;
    render();
    if (!res.latest) toast('Could not reach GitHub (trumank/retoc).', 'warn', 6000);
    else if (res.update.available) toast(`retoc ${res.update.latest} is available (you have ${res.update.installed}) — press Update.`, 'warn', 7000);
    else toast(`retoc is current: ${res.update.installed || state.retoc.version} is the latest release (${res.update.latest}).`);
  } finally { btn.disabled = false; }
});
$('#btn-update-retoc').addEventListener('click', async () => {
  const btn = $('#btn-update-retoc');
  btn.disabled = true;
  try {
    const res = await call('installRetoc');
    if (!res) return;
    state = res.state;
    render();
    toast(`retoc ${res.version} installed from GitHub — used for pak inspection from now on.`);
  } finally { btn.disabled = false; progressToastIdle(); }
});
$('#btn-browse-retoc').addEventListener('click', async () => {
  const data = await call('browseToolPath', { key: 'retocPath', title: 'Locate retoc.exe', filterName: 'retoc' });
  if (data) { state = data; render(); }
});
$('#btn-browse-7z').addEventListener('click', async () => {
  const data = await call('browseToolPath', { key: 'sevenZipPath', title: 'Locate 7z.exe', filterName: '7-Zip' });
  if (data) { state = data; render(); }
});
// Sign-in runs in the user's own browser; the app just waits for the callback.
// While it waits, the same button cancels the wait; after 30 seconds a hint
// says where the missing step is.
// opts.join: called by code, not by a press of this button — a sign-in that
// is already waiting is joined (its outcome returned), never canceled.
let signInCanceledByUser = false;
async function runNexusSignIn(btn, after, opts = {}) {
  if (btn.dataset.signinWaiting === '1') {
    if (opts.join) {
      const res = await window.zc.nexusSignIn();
      return !!(res && res.ok);
    }
    signInCanceledByUser = true;
    window.zc.nexusSignInCancel();
    return false;
  }
  signInCanceledByUser = false;
  const label = btn.textContent;
  btn.dataset.signinWaiting = '1';
  btn.textContent = '✕ Cancel sign-in';
  btn.title = 'Stop waiting for the browser sign-in';
  const hint = setTimeout(() => {
    toast('Still waiting for Nexus Mods — finish the sign-in in your browser (approve Mod Command there), or press “Cancel sign-in”.', 'info', 9000);
  }, 30000);
  try {
    const res = await window.zc.nexusSignIn();
    if (!res || !res.ok) {
      // The user's own Cancel is not an error.
      toast((res && res.error) || 'The Nexus Mods sign-in did not finish.', signInCanceledByUser ? 'info' : 'error', 6000);
      return false;
    }
    state = res.data;
    render();
    if (after) after();
    toast(`Signed in to Nexus Mods — welcome, ${state.nexus.user.name}.`);
    return true;
  } finally {
    clearTimeout(hint);
    delete btn.dataset.signinWaiting;
    btn.title = '';
    btn.disabled = false;
    btn.textContent = label;
  }
}
$('#btn-nexus-signin').addEventListener('click', (e) => runNexusSignIn(e.currentTarget));
$('#btn-nexus-verify').addEventListener('click', async () => {
  const data = await call('nexusRefreshUser');
  if (data) {
    state = data;
    render();
    const u = state.nexus.user;
    toast(u ? `Nexus Mods confirmed the sign-in — ${u.name} (${u.isPremium ? 'premium' : 'free'} account).` : 'Nexus Mods confirmed the sign-in.');
  }
});
$('#btn-nexus-signout').addEventListener('click', async () => {
  const data = await call('nexusSignOut');
  if (data) { state = data; render(); toast('Signed out of Nexus Mods — the stored tokens were cleared and revoked.'); }
});
$('#btn-nxm-register').addEventListener('click', async () => {
  const registered = state.nexus && state.nexus.nxmRegistered;
  const data = await call(registered ? 'unregisterNxm' : 'registerNxm');
  if (data) {
    state = data;
    render();
    toast(registered ? 'nxm:// handler removed.' : 'nxm:// links now open in Mod Command.');
  }
});
// UE4SS version picker: every runtime file on the "UE4SS for Star Wars Zero
// Company" Nexus page (the main file first, then older uploads — for a game
// kept on an older build), plus the builds kept on this PC. Installing any of
// them replaces only UE4SS's own files in Binaries\Win64; installed UE4SS
// mods, mods.txt and the user's settings are kept.
$('#btn-ue4ss-versions').addEventListener('click', () => openUe4ssVersionsModal());
async function openUe4ssVersionsModal() {
  const data = await call('ue4ssVersions');
  if (!data) return;
  const cur = data.installed;
  const o = data.origin || { origin: 'none' };
  const now = o.origin === 'nexus' ? `Installed: UE4SS for Star Wars Zero Company${cur && cur.version ? ` v${cur.version}` : ''}${cur && cur.restored ? ' (restored)' : ''}. `
    : o.origin === 'stock' ? 'Installed: the stock UE4SS build — not the one made for this game. '
      : o.origin === 'unknown' ? 'Installed: a UE4SS Mod Command cannot identify (no install record). '
        : 'UE4SS is not installed. ';
  $('#ue4ss-versions-sub').textContent = now +
    'Mod Command installs UE4SS only from “UE4SS for Star Wars Zero Company” on Nexus Mods — UE4SS plus this game’s signatures, loader settings and helpers. Every install keeps the build it replaces here, so you can go back to whichever matched a frozen game version.';
  const list = $('#ue4ss-versions-list');
  list.innerHTML = '';
  const section = (title, note) => {
    const h = document.createElement('div');
    h.className = 'dim';
    h.style.cssText = 'padding:10px 4px 4px;letter-spacing:2px;font-size:11px;';
    h.textContent = title;
    list.appendChild(h);
    if (note) {
      const n = document.createElement('div');
      n.className = 'dim';
      n.style.cssText = 'padding:0 4px 4px;font-size:11px;';
      n.textContent = note;
      list.appendChild(n);
    }
  };
  const row = (title, sub, btnLabel, onClick, disabledNote) => {
    const r = document.createElement('div');
    r.className = 'import-row';
    const info = document.createElement('div');
    info.className = 'import-info';
    const name = document.createElement('div');
    name.className = 'import-name';
    name.textContent = title;
    const meta = document.createElement('div');
    meta.className = 'import-meta';
    meta.textContent = sub;
    info.append(name, meta);
    const act = document.createElement('button');
    act.className = disabledNote ? 'btn tiny' : 'btn tiny primary';
    act.textContent = btnLabel;
    if (disabledNote) { act.disabled = true; act.title = disabledNote; }
    else {
      act.addEventListener('click', async () => {
        act.disabled = true;
        try { await onClick(act); } finally { act.disabled = false; progressToastIdle(); }
      });
    }
    r.append(info, act);
    list.appendChild(r);
  };
  const empty = (text) => {
    const d = document.createElement('div');
    d.className = 'dim';
    d.style.padding = '4px 4px 8px';
    d.textContent = text;
    list.appendChild(d);
  };

  section('NEXUS — UE4SS FOR STAR WARS ZERO COMPANY');
  const files = data.files && data.files.length ? data.files : (data.nexus ? [data.nexus] : []);
  if (!files.length) empty('The Nexus page could not be read right now — try again in a moment.');
  for (const nx of files) {
    const isMain = data.nexus && Number(nx.fileId) === Number(data.nexus.fileId);
    const tested = isMain && nx.testedBuild ? `tested on game build ${nx.testedBuild}${data.gameBuild ? (String(data.gameBuild) === String(nx.testedBuild) ? ' — matches yours' : ` — yours is ${data.gameBuild}`) : ''}` : null;
    const isCur = o.origin === 'nexus' && cur && cur.source === 'nexus' && Number(cur.fileId) === Number(nx.fileId);
    const badges = [];
    if (isMain) badges.push(data.gameBuild && nx.testedBuild && String(data.gameBuild) === String(nx.testedBuild) ? 'main file — recommended for your game build' : 'main file — recommended');
    else badges.push('older upload');
    if (isCur) badges.push('installed');
    else if (isMain && o.origin === 'nexus' && cur && cur.source === 'nexus') badges.push(`newer than your v${cur.version || '?'}`);
    const install = async (btn) => {
      if (!data.signedIn) { $('#ue4ss-versions-modal').classList.add('hidden'); await ue4ssSignInOrView(); return; }
      const untrack = trackProgress(btn, UE4SS_PROGRESS_KEY);
      let res;
      try { res = await call('installUe4ss', { nexusFileId: nx.fileId }); } finally { untrack(); }
      if (!res) return;
      if (res.opened === 'embed') {
        $('#ue4ss-versions-modal').classList.add('hidden');
        openEmbedAnswer(res, ue4ssNexusName);
        return;
      }
      state = res.state;
      render();
      $('#ue4ss-versions-modal').classList.add('hidden');
      toast(`UE4SS ${res.version} installed; the build it replaced is kept in ⧗ Versions. Your UE4SS mods, mods.txt and settings were kept.`);
    };
    row(`${nx.name} v${nx.version || '?'} — ${badges.join(' · ')}`,
      [nx.modName || 'Nexus mod 9', nx.size ? `${(nx.size / 1048576).toFixed(1)} MB` : null, nx.publishedAt ? new Date(nx.publishedAt).toLocaleDateString() : null, tested, nx.fileDescription || null].filter(Boolean).join(' · '),
      data.signedIn ? (isCur ? '⭳ Reinstall' : '⭳ Install') : 'Sign in to install ↗',
      install);
  }

  section('BUILDS KEPT ON THIS PC', 'Copies of the UE4SS runtime this app replaced — restoring one never downloads anything.');
  if (!data.vault.length) empty('None yet — the next UE4SS install keeps the build it replaces here.');
  for (const v of data.vault) {
    const kind = v.source === 'nexus' ? `Nexus file ${v.fileId || '?'}` : (v.source === 'github' || v.source === 'stock' || v.tag) ? 'stock build' : 'origin unknown';
    row(`${v.name || v.label}${v.version && v.source === 'nexus' ? '' : (v.tag && v.tag !== (v.name || v.label) ? ` (${v.tag})` : '')}`,
      `${kind} · ${v.asset || 'files kept from the game folder'} · kept ${new Date(v.savedAt).toLocaleString()}${v.files ? ` · ${v.files} files` : ''}`,
      '↶ Restore', async () => {
        const res = await call('ue4ssRestore', v.entryId);
        if (!res) return;
        state = res.state;
        render();
        $('#ue4ss-versions-modal').classList.add('hidden');
        toast(`UE4SS restored: ${res.label}. The build it replaced is kept too. Your UE4SS mods and start order are unchanged.`);
      });
  }
  $('#ue4ss-versions-modal').classList.remove('hidden');
}

const ue4ssNexusName = 'UE4SS for Star Wars Zero Company';

// Signed out: UE4SS comes from Nexus Mods and nowhere else, so the only ways
// forward are signing in (then the install runs) or looking at the page.
async function ue4ssSignInOrView(info) {
  const nx = (info && info.nexus) || {};
  const go = window.confirm(
    `UE4SS for Zero Company is installed from its Nexus Mods page (“${ue4ssNexusName}”${nx.version ? `, v${nx.version}` : ''}${nx.testedBuild ? `, tested on game build ${nx.testedBuild}` : ''}).\n\n` +
    'Sign in to Nexus Mods now? Your browser opens the Nexus sign-in; Mod Command installs UE4SS as soon as you are back.\n\n' +
    'Cancel shows the Nexus page instead.');
  if (!go) {
    openNexusDownload(ue4ssNexusName, (info && info.url) || (state.ue4ss && state.ue4ss.nexusUrl), { view: true });
    toast('Sign in at Settings → Nexus Mods to install UE4SS for Star Wars Zero Company.', 'info', 9000);
    return null;
  }
  const signedIn = await runNexusSignIn($('#btn-nexus-signin'), null, { join: true });
  if (!signedIn) return null;
  return runUe4ssInstall();
}

// Every one-click UE4SS install — first install, update, and the switch away
// from a stock/unknown build — funnels through here. It is always "UE4SS for
// Star Wars Zero Company" from Nexus Mods: no argument = its main file,
// { nexusFileId } = one specific file. A free account is sent to the embedded
// Nexus page; a signed-out one is offered the sign-in (or the page). Returns
// the install result, or null when nothing was installed.
async function runUe4ssInstall(arg, btn) {
  const untrack = trackProgress(btn, UE4SS_PROGRESS_KEY);
  let res;
  try { res = await call('installUe4ss', arg); } finally { untrack(); }
  if (!res) return null;
  if (res.needsSignIn) return ue4ssSignInOrView(res);
  if (res.opened === 'embed') {
    openEmbedAnswer(res, res.name);
    return null;
  }
  state = res.state;
  render();
  return res;
}
window.runUe4ssInstall = runUe4ssInstall; // reachable for verification harness

function ue4ssInstalledToast(res) {
  const r = res.report || {};
  const kept = r.carriedSettings && r.carriedSettings.length ? ` (${r.carriedSettings.length} of your UE4SS settings carried over)` : '';
  toast(res.switchedFrom
    ? `Switched to UE4SS for Star Wars Zero Company (${res.version}). Your UE4SS mods, mods.txt and settings were kept${kept}; the previous build is in ⧗ Versions.`
    : `UE4SS installed (${res.version}). Your UE4SS mods, mods.txt and settings were kept${kept}. Lua/DLL mods are supported.`);
}

$('#btn-install-ue4ss').addEventListener('click', () => ue4ssInstallFrom($('#btn-install-ue4ss')));
$('#btn-ue4ss-switch').addEventListener('click', () => ue4ssInstallFrom($('#btn-ue4ss-switch')));
async function ue4ssInstallFrom(btn) {
  btn.disabled = true;
  try {
    const res = await runUe4ssInstall(undefined, btn);
    if (res) ue4ssInstalledToast(res);
  } finally {
    btn.disabled = false;
    progressToastIdle();
  }
}
$('#chk-ue4ss-auto').addEventListener('change', (e) => saveSetting({ ue4ssAutoUpdate: e.target.checked }));
$('#btn-ue4ss-check').addEventListener('click', async () => {
  const btn = $('#btn-ue4ss-check');
  btn.disabled = true;
  try {
    const res = await call('ue4ssCheck');
    if (!res) return;
    state = res.state;
    render();
    const out = res.outcome || {};
    const up = state.ue4ss.update || {};
    if (out.action === 'none') toast(up.latest ? `UE4SS for Star Wars Zero Company is up to date (${up.currentBuild || up.latestBuild}).` : (state.ue4ss.installed ? 'UE4SS checked.' : `On Nexus: UE4SS for Star Wars Zero Company ${up.latestBuild || ''}.`));
    else if (out.action === 'switch-notice') toast(state.ue4ss.origin && state.ue4ss.origin.origin === 'stock' ? 'UE4SS installed is the stock build — press Switch to the Nexus build.' : 'Mod Command cannot tell which UE4SS is installed — press Switch to the Nexus build.', 'warn', 8000);
    else if (out.action === 'notified' || out.action === 'failed') toast(`UE4SS ${up.latestBuild} is on Nexus (you have ${up.currentBuild}) — press Update.`, 'warn', 8000);
  } finally {
    btn.disabled = false;
    progressToastIdle();
  }
});
$('#btn-install-zcsdk').addEventListener('click', async () => {
  const btn = $('#btn-install-zcsdk');
  btn.disabled = true;
  try { await installZcsdkRuntime(); } finally {
    btn.disabled = false;
    progressToastIdle();
  }
});

// Settings → ZCSDK Runtime → Remove: both parts together, after saying which
// installed SDK mods stop working without it.
$('#btn-remove-zcsdk').addEventListener('click', async () => {
  const deps = ((state.zcsdk && state.zcsdk.neededBy) || []).map((m) => m.name);
  const msg = deps.length
    ? `Remove the ZCSDK Runtime (ZCSDKBridge + ZCSDKLoader)?\n\n${deps.length} installed mod${deps.length === 1 ? '' : 's'} built with the Zero Company Mod SDK need${deps.length === 1 ? 's' : ''} it and will not work until you install it again:\n\n`
      + deps.map((n) => `• ${n}`).join('\n')
      + '\n\nMod Command will not put it back by itself until you install it again from here.'
    : 'Remove the ZCSDK Runtime (ZCSDKBridge + ZCSDKLoader)? No installed mod needs it right now.';
  if (!window.confirm(msg)) return;
  const btn = $('#btn-remove-zcsdk');
  btn.disabled = true;
  try {
    const res = await call('removeZcsdkRuntime');
    if (!res) return;
    state = res.state;
    render();
    toast(`ZCSDK Runtime removed${res.removed && res.removed.length ? ` (${res.removed.join(', ')})` : ''}.`
      + `${res.leftover && res.leftover.length ? ` ${res.leftover.join(' and ')} ${res.leftover.length === 1 ? 'is' : 'are'} still in ue4ss\\Mods — not installed by Mod Command, so left alone.` : ''}`, 'info', 9000);
  } finally {
    btn.disabled = false;
  }
});

// Settings → ZCSDK Runtime → Check for updates: re-read latest.json now.
$('#btn-check-zcsdk').addEventListener('click', async () => {
  const btn = $('#btn-check-zcsdk');
  btn.disabled = true;
  try {
    const res = await call('checkZcsdkRuntime');
    if (!res) return;
    state = res.state;
    render();
    const zc = res.status || {};
    if (!res.remote) toast('Could not reach GitHub (EnvianMods/ZCSDK-Runtime-Release) — the bundled runtime copy is still available.', 'warn', 7000);
    else if (zc.installed && zc.updateAvailable) toast(`ZCSDK Runtime ${res.remote.version} is available — press Update.`, 'info', 7000);
    else if (zc.installed) toast(`ZCSDK Runtime is up to date (latest release ${res.remote.version}).`);
    else toast(`Latest ZCSDK Runtime release: ${res.remote.version}. Press Install when an SDK mod needs it.`);
  } finally {
    btn.disabled = false;
  }
});

// Install the ZCSDK Runtime (newest GitHub release, else the bundled copy);
// fetches UE4SS first when it is missing. Returns true when the runtime ended
// up installed.
async function installZcsdkRuntime() {
  if (!state.ue4ss || !state.ue4ss.installed) {
    const go = window.confirm(
      'The ZCSDK Runtime runs on UE4SS, which is not installed yet.\n\n' +
      'Install UE4SS for Zero Company (the game-specific package from Nexus Mods) first, then the runtime?');
    if (!go) return false;
    const r = await runUe4ssInstall();
    if (!r) return false;
    toast(`UE4SS installed (${r.version}).`);
  }
  const res = await call('installZcsdkRuntime');
  if (!res) return false;
  state = res.state;
  pendingUe4ssOrder = null;
  render();
  toast(`ZCSDK Runtime ${res.version ? res.version + ' ' : ''}installed${res.source === 'github' ? ' from GitHub' : ''} — content mods built with the Zero Company Mod SDK are now discovered by the game.`);
  return true;
}

// After installs: SDK-built mods that found no working runtime → one offer.
async function offerZcsdkRuntime(needing) {
  if (!needing.length || (state.zcsdk && state.zcsdk.healthy)) return;
  const names = needing.map((r) => `“${r.name}”`).join(', ');
  const rt = state.zcsdk || {};
  const why = rt.installed ? 'is installed but not active' : 'is not installed';
  const one = needing.length === 1;
  const go = window.confirm(
    `${names} ${one ? 'is' : 'are'} built with the Zero Company Mod SDK and need${one ? 's' : ''} the ZCSDK Runtime, which ${why}.\n\n` +
    'Install the ZCSDK Runtime now? (Two UE4SS mods, ZCSDKBridge + ZCSDKLoader — the newest release from GitHub, or the bundled copy when offline.)');
  if (!go) {
    toast('You can install the ZCSDK Runtime any time from Settings → ZCSDK Runtime.', 'warn', 8000);
    return;
  }
  await installZcsdkRuntime();
}
// Applied at once, then saved (the save's render() finds it already applied).
$('#set-theme').addEventListener('change', (e) => { applyTheme(e.target.value); saveSetting({ theme: currentTheme() }); });
$('#chk-close-on-launch').addEventListener('change', (e) => saveSetting({ closeOnLaunch: e.target.checked }));
$('#chk-reduced-motion').addEventListener('change', (e) => saveSetting({ reducedMotion: e.target.checked }));
$('#set-nexus-via').addEventListener('change', (e) => saveSetting({ nexusDownloadVia: e.target.value }));
// Renames files in the game (every enabled pak mod is redeployed), so it has
// its own call; a refusal (game running, a name two mods share) leaves the
// switch where it was.
$('#chk-keep-pak-names').addEventListener('change', async (e) => {
  const on = e.target.checked;
  e.target.disabled = true;
  toast(on ? 'Switching pak files to their original names…' : 'Switching pak files back to load-order names…', 'info', 3000);
  const before = !!(state && state.settings.keepOriginalPakNames);
  pendingSettings.keepOriginalPakNames = on;
  try {
    const data = await call('setKeepPakNames', on);
    delete pendingSettings.keepOriginalPakNames;
    if (data) state = data; else if (state) state.settings.keepOriginalPakNames = before;
    render();
    e.target.checked = !!(state && state.settings.keepOriginalPakNames);
  } finally {
    delete pendingSettings.keepOriginalPakNames;
    e.target.disabled = false;
  }
});

async function saveSetting(patch) {
  const before = {};
  for (const k of Object.keys(patch)) before[k] = state && state.settings ? state.settings[k] : undefined;
  Object.assign(pendingSettings, patch);
  if (state && state.settings) Object.assign(state.settings, patch);
  let data = null;
  try {
    data = await call('saveSettings', patch);
  } finally {
    for (const k of Object.keys(patch)) if (pendingSettings[k] === patch[k]) delete pendingSettings[k];
  }
  if (data) state = data;
  else if (state && state.settings) for (const [k, v] of Object.entries(before)) if (!(k in pendingSettings)) state.settings[k] = v;
  render();
}

// ------------------------------------------------------------------ actions

async function refreshState() {
  const data = await call('getState');
  if (data) { state = data; render(); }
}

function installResultsToToasts(payload) {
  if (!payload) return;
  state = payload.state;
  pendingOrder = null;
  pendingUe4ssOrder = null;
  render();
  const needZcsdk = [];
  for (const r of payload.results) {
    if (r.ok && r.pendingFomod) {
      fomodQueue.push(r);
    } else if (r.ok && r.needsZcsdk) {
      needZcsdk.push(r);
    } else if (r.ok && r.note) {
      toast(r.message, 'info', 8000);
    } else if (r.ok) {
      toast(`Installed “${r.name}” (${TYPE_LABEL[r.modType] || r.modType})`);
      for (const w of r.warnings) toast(`${r.name}: ${w}`, 'warn', 6000);
    } else {
      toast(`${r.source}: ${r.error}`, 'error', 8000);
    }
  }
  processFomodQueue();
  offerZcsdkRuntime(needZcsdk);
}

$$('[data-action="install-archive"]').forEach((b) =>
  b.addEventListener('click', async () => installResultsToToasts(await call('installMods'))));
$$('[data-action="install-folder"]').forEach((b) =>
  b.addEventListener('click', async () => installResultsToToasts(await call('installFolder'))));

$$('[data-open]').forEach((b) =>
  b.addEventListener('click', () => call('openManagedPath', b.dataset.open)));
$$('[data-url]').forEach((b) =>
  b.addEventListener('click', () => call('openExternal', b.dataset.url)));

$('#btn-launch').addEventListener('click', async () => {
  // Freeze on + Steam install: a Steam launch runs Steam's update check, which
  // fails with "Disk write error" while an update is pending. Say so first.
  const det = state.detection || {};
  const uf = state.updateFreeze || {};
  if (uf.wanted && det.launcher === 'steam') {
    const go = window.confirm(
      'Update freeze is ON.\n\n' +
      'LAUNCH GAME goes through Steam, so Steam runs its update check first. While a game update is pending, Steam will refuse to start the game and show:\n' +
      '    "An error occurred while launching this game : Disk write error - ...\\appmanifest_2075800.acf"\n' +
      'That is the freeze blocking the update, not a broken install.\n\n' +
      'To play WITHOUT updating, use DIRECT LAUNCH instead (local exe, no update check).\n' +
      'To take the update, turn the freeze off in Settings first.\n\n' +
      'Launch through Steam anyway?');
    if (!go) {
      toast('Launch canceled — use DIRECT LAUNCH to play on your current build.', 'info', 6000);
      return;
    }
  }
  const data = await call('launchGame');
  if (data) toast('Launch signal sent to Steam. May the Force be with you.');
});
$('#btn-launch-direct').addEventListener('click', async () => {
  const data = await call('launchGameDirect');
  if (data) toast('Game launched directly.');
});
$('#btn-launch-local').addEventListener('click', async () => {
  const data = await call('launchGameDirect');
  if (data) toast('Game launched from the local exe — no Steam update check.');
});

// ------------------------------------------------------------------ drag & drop install

let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) {
    dragDepth += 1;
    $('#drop-overlay').classList.remove('hidden');
  }
});
window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) $('#drop-overlay').classList.add('hidden');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('#drop-overlay').classList.add('hidden');
  const paths = [...(e.dataTransfer ? e.dataTransfer.files : [])]
    .map((f) => window.zc.pathForFile(f))
    .filter(Boolean);
  if (!paths.length) return;
  installResultsToToasts(await call('installDropped', paths));
});

// ------------------------------------------------------------------ Holonet (Nexus browser)

// Live browse/featured/forge cards: each registers a rebuild function so state
// changes can refresh badges and Install/Installed buttons IN PLACE — no
// re-fetch from Nexus, no grid reset, scroll position kept.
const liveCards = new Map(); // element -> rebuild()
function registerLiveCard(el, rebuild) { liveCards.set(el, rebuild); }
function refreshBrowseCards() {
  for (const [el, rebuild] of [...liveCards]) {
    liveCards.delete(el);
    if (!el.isConnected) continue;
    el.replaceWith(rebuild()); // the rebuilt card re-registers itself
  }
}

const CATEGORIES = ['Gameplay', 'Outfits', 'User Interface', 'Miscellaneous', 'Characters', 'Visuals', 'Audio', 'Weapons', 'Utilities'];
const PAGE_SIZE = 24;
const browse = { mods: [], total: 0, offset: 0, loading: false, loaded: false, isPremium: false, signedIn: false };

for (const c of CATEGORIES) {
  const opt = document.createElement('option');
  opt.value = c;
  opt.textContent = c;
  $('#browse-category').appendChild(opt);
}

// Whether adult-tagged mods are listed is not a setting in this app: it is the
// signed-in Nexus account's own content preference, decided in the main
// process (adultAllowed()) and applied to every query there. Nothing here
// asks for it and nothing here can change it.
function browseParams() {
  return {
    query: $('#browse-search').value,
    category: $('#browse-category').value || null,
    sort: $('#browse-sort').value,
    count: PAGE_SIZE,
  };
}

async function loadBrowse(reset) {
  if (browse.loading) return;
  browse.loading = true;
  const statusEl = $('#browse-status');
  if (reset) {
    browse.offset = 0;
    browse.mods = [];
    $('#browse-grid').innerHTML = '';
    statusEl.classList.remove('hidden');
    statusEl.textContent = 'Contacting the holonet…';
  }
  try {
    const res = await window.zc.browseNexus({ ...browseParams(), offset: browse.offset });
    if (!res.ok) throw new Error(res.error);
    const { mods, totalCount, isPremium, signedIn } = res.data;
    browse.total = totalCount;
    browse.isPremium = isPremium;
    browse.signedIn = signedIn;
    browse.mods.push(...mods);
    browse.offset += mods.length;
    browse.loaded = true;
    statusEl.classList.add('hidden');
    for (const m of mods) $('#browse-grid').appendChild(buildBrowseCard(m));
    $('#browse-count').textContent = `${browse.mods.length} of ${totalCount} mod${totalCount === 1 ? '' : 's'}`;
    $('#tab-nexus-count').textContent = totalCount || '';
    $('#browse-more').classList.toggle('hidden', browse.offset >= totalCount);
    if (!totalCount) {
      statusEl.classList.remove('hidden');
      statusEl.textContent = 'No mods match that search.';
    }
  } catch (err) {
    statusEl.classList.remove('hidden');
    statusEl.textContent = `Holonet unreachable: ${err.message}`;
  } finally {
    browse.loading = false;
  }
}

function buildBrowseCard(m) {
  const card = document.createElement('div');
  card.className = 'browse-card';
  // Every exit path funnels through this: adds the version picker, and
  // registers the card so installs refresh it in place.
  const finishCard = () => {
    const acts = card.querySelector('.browse-actions');
    if (acts) acts.appendChild(makeHolonetVersionsBtn(m));
    registerLiveCard(card, () => buildBrowseCard(m));
    return card;
  };

  // Already in the hangar? (matched by Nexus origin on any installed entry)
  const inHangar = (state && state.mods ? state.mods : [])
    .filter((x) => x.origin && x.origin.type === 'nexus' && x.origin.modId === m.modId);
  const updateEntry = inHangar.find((x) => x.updateInfo && x.updateInfo.available);
  if (inHangar.length) {
    const tag = document.createElement('div');
    tag.className = 'featured-tag installed-tag';
    const allOff = inHangar.every((x) => !x.enabled);
    tag.textContent = updateEntry ? '⬆ UPDATE READY' : (allOff ? '✓ IN HANGAR · OFF' : '✓ IN HANGAR');
    // Optional files count towards "installed" but are not separate mods — say
    // so, rather than reporting them as extra entries.
    const optionals = inHangar.filter((x) => x.parentId && x.grouping !== 'pack');
    const tops = inHangar.filter((x) => !x.parentId);
    const optSuffix = optionals.length ? ` + ${optionals.length} optional file${optionals.length === 1 ? '' : 's'}` : '';
    tag.title = (tops.length === 1
      ? `Installed as “${tops[0].name}”${tops[0].version ? ` v${tops[0].version}` : ''}${tops[0].enabled ? '' : ' (disabled)'}`
      : `${tops.length || inHangar.length} entries from this mod are installed`) + optSuffix;
    card.appendChild(tag);
    card.classList.add('in-hangar');
  }

  const pic = document.createElement('div');
  pic.className = 'browse-pic';
  const img = document.createElement('img');
  img.src = m.picture || modPlaceholder();
  img.loading = 'lazy';
  img.alt = '';
  img.addEventListener('error', () => { img.src = modPlaceholder(); }, { once: true });
  pic.appendChild(img);

  const body = document.createElement('div');
  body.className = 'browse-body';
  const name = document.createElement('div');
  name.className = 'browse-name';
  name.textContent = m.name;
  name.title = m.name;
  const meta = document.createElement('div');
  meta.className = 'browse-meta';
  meta.textContent = `${m.author}${m.version ? ` · v${m.version}` : ''}${m.category ? ` · ${m.category}` : ''}`;
  const stats = document.createElement('div');
  stats.className = 'browse-stats';
  stats.textContent = `⭳ ${(m.downloads || 0).toLocaleString()}   ♥ ${(m.endorsements || 0).toLocaleString()}   ${new Date(m.updatedAt).toLocaleDateString()}`;
  const summary = document.createElement('div');
  summary.className = 'browse-summary';
  summary.textContent = m.summary;
  body.append(name, meta, stats, summary);
  // An adult-tagged mod is always flagged, so it is never a surprise which
  // card that is — and when the account asks for adult images to be blurred,
  // its thumbnail is blurred until the pointer is on it.
  if (m.adult) {
    const chip = document.createElement('span');
    chip.className = 'adult-chip';
    chip.textContent = '18+';
    chip.title = 'Nexus Mods flags this mod as adult content.';
    meta.prepend(chip);
    const nx = (state && state.nexus) || {};
    if (nx.user && nx.user.adultBlurImages) {
      pic.classList.add('adult-blur');
      pic.title = 'Blurred because your Nexus account asks for adult images to be blurred — hover to view.';
    }
  }

  const actions = document.createElement('div');
  actions.className = 'browse-actions';
  const installBtn = document.createElement('button');
  installBtn.className = 'btn tiny primary';
  if (inHangar.length && updateEntry) {
    installBtn.textContent = '⬆ Update';
    installBtn.title = `Update “${updateEntry.name}” to ${updateEntry.updateInfo.latest}`;
    installBtn.addEventListener('click', async () => {
      installBtn.disabled = true;
      const untrack = trackProgress(installBtn, progressKeyFor(updateEntry));
      try {
        const res = await call('updateMod', updateEntry.id);
        if (res && res.updated) { state = res.state; render(); toast(`“${updateEntry.name}” updated.`); }
        else if (res && res.opened === 'embed') openEmbedAnswer(res, updateEntry.name);
        else if (res && res.opened === 'website') toast('Files page opened — press “Mod Manager Download” and the update installs in place.', 'info', 8000);
      } finally {
        untrack();
        installBtn.disabled = false;
        progressToastIdle();
      }
    });
    const pageBtn0 = document.createElement('button');
    pageBtn0.className = 'btn ghost tiny';
    pageBtn0.textContent = 'Page ↗';
    pageBtn0.addEventListener('click', () => call('openExternal', m.url));
    actions.append(installBtn, pageBtn0);
    card.append(pic, body, actions);
    return finishCard();
  }
  if (inHangar.length) {
    installBtn.textContent = '✓ Installed';
    installBtn.disabled = true;
    installBtn.title = 'Already in the Hangar Bay — manage it there.';
    const pageBtn0 = document.createElement('button');
    pageBtn0.className = 'btn ghost tiny';
    pageBtn0.textContent = 'Page ↗';
    pageBtn0.addEventListener('click', () => call('openExternal', m.url));
    actions.append(installBtn, pageBtn0);
    card.append(pic, body, actions);
    return finishCard();
  }
  installBtn.textContent = '⭳ Install';
  installBtn.title = browse.isPremium
    ? 'Download and install directly'
    : 'Opens the mod’s Files tab — click “Mod Manager Download” there and it installs here automatically';
  installBtn.addEventListener('click', async () => {
    installBtn.disabled = true;
    const untrack = trackProgress(installBtn, `nexus:${m.modId}`);
    try {
      const res = await call('installRemote', m.modId, m.name);
      untrack();
      if (!res) return;
      if (res.choose) {
        // More than one current main file — the user picks which one.
        openNexusVersionsModal(m, {
          data: res,
          sub: 'This mod has more than one main file. Pick the one you want.',
          choice: true,
        });
      } else if (res.opened === 'embed') {
        openEmbedAnswer(res, m.name);
      } else if (res.opened === 'website') {
        toast(`Files page opened for “${m.name}” — press “Mod Manager Download” and it will install here automatically.`, 'info', 9000);
      } else if (res.pendingFomod) {
        state = res.state;
        render();
        toast(`“${m.name}” ships a guided installer — answer its steps to finish.`, 'info', 8000);
      } else if (res.installed) {
        state = res.state;
        render();
        toast(res.count > 1
          ? `Installed ${res.count} mods from “${m.name}” — each is its own entry.`
          : `Installed “${m.name}” from the holonet.`);
      }
    } finally {
      installBtn.disabled = false;
    }
  });
  const pageBtn = document.createElement('button');
  pageBtn.className = 'btn ghost tiny';
  pageBtn.textContent = 'Page ↗';
  pageBtn.addEventListener('click', () => call('openExternal', m.url));
  actions.append(installBtn, pageBtn);

  card.append(pic, body, actions);
  return finishCard();
}

// Version picker for Holonet cards: browse the mod's Nexus file list and
// install any version — switching an installed mod vaults the current one.
function makeHolonetVersionsBtn(m) {
  const btn = document.createElement('button');
  btn.className = 'btn ghost tiny';
  btn.textContent = '⧗';
  btn.title = 'Choose a version — install any file the mod page offers (needs a Nexus Mods sign-in)';
  btn.addEventListener('click', () => openNexusVersionsModal(m));
  return btn;
}

// opts.data / opts.sub / opts.choice: the Install button's main-file choice
// (only the mod's current main files, each installed via nexusInstallFile).
async function openNexusVersionsModal(m, opts = {}) {
  const data = opts.data || await call('nexusFileVersions', m.modId);
  if (!data) return;
  $('#nexus-versions-sub').textContent = opts.sub ? `“${m.name}” — ${opts.sub}` : `“${m.name}” — every file its Nexus page offers, newest first. ` +
    (data.isPremium
      ? 'Installing a different version replaces the installed one (the old version goes to the vault).'
      : 'Free accounts: the download starts on Nexus Mods. The version you pick opens at its own download page and installs here.');
  const list = $('#nexus-versions-list');
  list.innerHTML = '';
  if (!data.files.length) {
    const empty = document.createElement('div');
    empty.className = 'dim';
    empty.style.padding = '10px 4px';
    empty.textContent = 'The mod page lists no downloadable files.';
    list.appendChild(empty);
  }
  for (const f of data.files) {
    const row = document.createElement('div');
    row.className = 'import-row';
    const info = document.createElement('div');
    info.className = 'import-info';
    const name = document.createElement('div');
    name.className = 'import-name';
    name.textContent = `${f.name}${f.version ? ` — v${f.version}` : ''}`;
    const meta = document.createElement('div');
    meta.className = 'import-meta';
    meta.textContent = `${f.category}${f.sizeKb ? ` · ${(f.sizeKb / 1024).toFixed(1)} MB` : ''}${f.uploaded ? ` · ${new Date(f.uploaded).toLocaleDateString()}` : ''}`;
    info.append(name, meta);
    const act = document.createElement('button');
    act.className = 'btn tiny primary';
    {
      act.textContent = opts.choice ? '⭳ Install this file' : '⭳ Install this version';
      act.addEventListener('click', async () => {
        act.disabled = true;
        const untrack = trackProgress(act, `nexus:${m.modId}`);
        try {
          const res = await call('nexusInstallFile', m.modId, f.fileId, m.name);
          untrack();
          if (!res) return;
          if (res.opened === 'embed') {
            $('#nexus-versions-modal').classList.add('hidden');
            openEmbedAnswer(res, m.name);
          } else if (res.installed) {
            state = res.state;
            render();
            $('#nexus-versions-modal').classList.add('hidden');
            toast(res.switched
              ? `“${m.name}” switched to ${f.version ? 'v' + f.version : f.name} — the previous version is in the vault.`
              : `Installed “${m.name}” (${f.version ? 'v' + f.version : f.name}).`);
          } else if (res.pendingFomod) {
            state = res.state;
            render();
            $('#nexus-versions-modal').classList.add('hidden');
          }
        } finally {
          act.disabled = false;
          progressToastIdle();
        }
      });
    }
    row.append(info, act);
    list.appendChild(row);
  }
  $('#nexus-versions-modal').classList.remove('hidden');
}

// --------------------------------------------------- optional files
// Extras that ride alongside a mod. They come from two places and end up
// identical: the downloads the mod's Nexus page offers beside its main file,
// and mods the user installed themselves and chose to group under this one.
// Either way the result is its own entry nested under the mod on the Command
// Deck, with its own enable/disable switch — so a texture pack or a hotfix can
// be tried and dropped without touching the mod itself.
//
// The modal therefore has two sections: FROM THE NEXUS PAGE (only for a
// Nexus-linked mod) and ALREADY INSTALLED (always).

async function openOptionalFilesModal(mod) {
  $('#optional-files-title').textContent = `OPTIONAL FILES — ${mod.name}`;
  $('#optional-files-sub').textContent =
    `Extras that ride alongside “${mod.name}”: each gets its own on/off switch under this mod, ` +
    'and goes away if you uninstall it.';
  await renderNexusOptionalSection(mod);
  await renderGroupableSection(mod);
  $('#optional-files-modal').classList.remove('hidden');
}

// The mods already installed that may be grouped under this one — the manual
// half of the feature. No Nexus involved: the row simply moves under the parent.
async function renderGroupableSection(mod) {
  const list = $('#optional-group-list');
  list.innerHTML = '';
  $('#optional-group-hint').textContent =
    `Installed a mod's extras yourself? Group them under “${mod.name}” and they behave just like ` +
    'files downloaded from a mod page — nested, switchable, and removed with the mod.';
  const mods = await call('groupableMods', mod.id);
  if (!mods) return;
  if (!mods.length) {
    const empty = document.createElement('div');
    empty.className = 'dim';
    empty.style.padding = '10px 4px';
    empty.textContent = 'Every other installed mod is already grouped or is a parent itself.';
    list.appendChild(empty);
    return;
  }
  for (const m of mods) {
    const row = document.createElement('div');
    row.className = 'import-row optional-row groupable-row';
    const info = document.createElement('div');
    info.className = 'import-info';
    const name = document.createElement('div');
    name.className = 'import-name';
    const label = document.createElement('span');
    label.textContent = `${m.name}${m.version ? ` — v${m.version}` : ''}`;
    const badge = document.createElement('span');
    badge.className = `mod-badge badge-${m.modType}`;
    badge.textContent = TYPE_LABEL[m.modType] || m.modType;
    name.append(label, badge);
    const meta = document.createElement('div');
    meta.className = 'import-meta';
    meta.textContent = [
      m.origin.type === 'nexus' ? 'from Nexus' : (m.origin.type === 'github' ? 'from GitHub' : 'installed by you'),
      m.enabled ? 'active' : 'switched off',
    ].join(' · ');
    info.append(name, meta);

    const acts = document.createElement('div');
    acts.className = 'optional-acts';
    const btn = document.createElement('button');
    btn.className = 'btn tiny primary';
    btn.textContent = `⇲ Group under ${mod.name}`;
    btn.title = mod.enabled
      ? `Nest “${m.name}” under “${mod.name}” as an optional file. You can ungroup it again at any time.`
      : `Nest “${m.name}” under “${mod.name}”. “${mod.name}” is switched off, so “${m.name}” is switched off with it.`;
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      const data = await call('groupOptional', m.id, mod.id);
      if (!data) { btn.disabled = false; return; }
      state = data;
      optionalOpen.add(mod.id); // show where it landed
      render();
      $('#optional-files-modal').classList.add('hidden');
      toast(`“${m.name}” is now an optional file of “${mod.name}”.`);
    });
    acts.appendChild(btn);
    row.append(info, acts);
    list.appendChild(row);
  }
}

// The extras this mod's own Nexus page offers. Hidden entirely for a mod that
// is not linked to Nexus, and reduced to one line while signed out.
async function renderNexusOptionalSection(mod) {
  const section = $('#optional-nexus-section');
  const list = $('#optional-files-list');
  list.innerHTML = '';
  const linked = !!(mod.origin && mod.origin.type === 'nexus' && mod.origin.modId);
  section.classList.toggle('hidden', !linked);
  if (!linked) return;
  if (!(state.nexus && state.nexus.signedIn)) {
    const note = document.createElement('div');
    note.className = 'dim optional-signin-note';
    note.textContent = 'Sign in to Nexus Mods in Settings to list the page’s files.';
    list.appendChild(note);
    return;
  }
  const modId = mod.origin.modId;
  const data = await call('nexusOptionalFiles', modId);
  if (!data) return;
  const parentId = data.parentId || mod.id;
  $('#optional-files-title').textContent = `OPTIONAL FILES — ${data.mod.name || mod.name}`;
  $('#optional-files-sub').textContent = `Extra downloads this mod's Nexus page offers beside its main file. ` +
    `Each installs under “${mod.name}” with its own on/off switch, and is removed if you uninstall the mod. ` +
    (data.isPremium
      ? 'Installing one downloads it straight away.'
      : 'Free accounts: the download starts on Nexus Mods. The file you pick opens at its own download page and installs here as an optional file.');
  list.innerHTML = '';
  if (!data.files.length) {
    const empty = document.createElement('div');
    empty.className = 'dim';
    empty.style.padding = '10px 4px';
    empty.textContent = 'This mod offers no optional files.';
    list.appendChild(empty);
  }
  for (const f of data.files) {
    const row = document.createElement('div');
    row.className = 'import-row optional-row';
    const info = document.createElement('div');
    info.className = 'import-info';
    const name = document.createElement('div');
    name.className = 'import-name';
    const label = document.createElement('span');
    label.textContent = `${f.name}${f.version ? ` — v${f.version}` : ''}`;
    const chip = document.createElement('span');
    chip.className = `opt-chip ${OPT_CHIP_CLASS[f.category] || ''}`;
    chip.textContent = OPT_CHIP[f.category] || f.category;
    name.append(label, chip);
    const meta = document.createElement('div');
    meta.className = 'import-meta';
    meta.textContent = [
      f.sizeKb ? `${(f.sizeKb / 1024).toFixed(1)} MB` : null,
      f.uploaded ? new Date(f.uploaded).toLocaleDateString() : null,
    ].filter(Boolean).join(' · ');
    info.append(name, meta);
    if (f.description) {
      const desc = document.createElement('div');
      desc.className = 'optional-desc';
      desc.textContent = f.description;
      info.appendChild(desc);
    }

    const acts = document.createElement('div');
    acts.className = 'optional-acts';
    const install = async (btn, reinstall) => {
      btn.disabled = true;
      const untrack = trackProgress(btn, `nexus:${modId}:${f.fileId}`);
      try {
        const res = await call('nexusInstallOptional', modId, f.fileId, parentId);
        untrack();
        if (!res) return;
        if (res.opened === 'embed') {
          $('#optional-files-modal').classList.add('hidden');
          openEmbedAnswer(res, mod.name);
          return;
        }
        if (res.pendingFomod) {
          state = res.state;
          optionalOpen.add(parentId);
          render();
          $('#optional-files-modal').classList.add('hidden');
          toast(`“${f.name}” ships a guided installer — answer its steps to finish.`, 'info', 8000);
          return;
        }
        if (res.installed) {
          state = res.state;
          optionalOpen.add(res.parentId || parentId); // show what just landed
          render();
          $('#optional-files-modal').classList.add('hidden');
          toast(res.replaced
            ? `Optional file “${res.name || f.name}” updated under “${mod.name}”.`
            : `Optional file “${res.name || f.name}” installed under “${mod.name}”.`);
        }
      } finally {
        btn.disabled = false;
        $('#progress-toast').classList.add('hidden');
      }
    };

    if (f.installedAs) {
      const done = document.createElement('button');
      done.className = 'btn tiny';
      done.textContent = '✓ Installed';
      done.disabled = true;
      done.title = 'Already installed as an optional file of this mod — switch it off or remove it on the Command Deck.';
      acts.appendChild(done);
      {
        const again = document.createElement('button');
        again.className = 'btn ghost tiny';
        again.textContent = 'Reinstall';
        again.title = 'Download this file again and replace the installed copy (the old one goes to the version vault)';
        again.addEventListener('click', () => install(again, true));
        acts.appendChild(again);
      }
    } else {
      const act = document.createElement('button');
      act.className = 'btn tiny primary';
      act.textContent = '⭳ Install';
      act.title = `Install “${f.name}” as an optional file of “${mod.name}”`;
      act.addEventListener('click', () => install(act, false));
      acts.appendChild(act);
    }
    row.append(info, acts);
    list.appendChild(row);
  }
}

// --------------------------------------------------- featured transmissions (promoted authors)

const featured = { pool: [], fillers: [], offset: 0, timer: null, loaded: false };
const FEATURED_SLOTS = 3;
const FEATURED_INTERVAL_MS = 6000;

async function loadFeatured() {
  featured.loaded = true;
  try {
    const res = await window.zc.promotedMods();
    if (!res.ok) return;
    featured.pool = res.data.mods || [];
    featured.fillers = res.data.fillers || [];
    $('#featured-authors').textContent = (res.data.authors || []).length
      ? `by ${res.data.authors.join(', ')}` : '';
    renderFeatured(true);
  } catch (_) { /* strip stays hidden */ }
}

function renderFeatured(resetTimer) {
  const strip = $('#featured-strip');
  const slots = $('#featured-slots');
  if (!featured.pool.length && !featured.fillers.length) {
    strip.classList.add('hidden');
    stopFeaturedTimer();
    return;
  }
  strip.classList.remove('hidden');
  slots.classList.remove('featured-fade-in');
  slots.innerHTML = '';

  // Promoted mods first, cycling when there are more than fit.
  const n = featured.pool.length;
  const promotedShown = Math.min(FEATURED_SLOTS, n);
  const usedIds = new Set();
  for (let i = 0; i < promotedShown; i++) {
    const mod = featured.pool[(featured.offset + i) % n];
    usedIds.add(mod.modId);
    slots.appendChild(buildFeaturedCard(mod, false));
  }
  // Blank slots get random top mods from the main listing.
  let blank = FEATURED_SLOTS - promotedShown;
  const available = featured.fillers.filter((m) => !usedIds.has(m.modId));
  while (blank > 0 && available.length) {
    const pick = available.splice(Math.floor(Math.random() * available.length), 1)[0];
    slots.appendChild(buildFeaturedCard(pick, true));
    blank -= 1;
  }

  void slots.offsetWidth; // restart the fade animation
  slots.classList.add('featured-fade-in');
  if (resetTimer) {
    stopFeaturedTimer();
    // Keep rotating while there is variety: extra promoted mods to page through,
    // or filler slots that reshuffle each tick.
    const hasVariety = n > FEATURED_SLOTS
      || (n < FEATURED_SLOTS && featured.fillers.length > FEATURED_SLOTS - n);
    if (hasVariety && !(state && state.settings.reducedMotion)) {
      featured.timer = setInterval(() => {
        featured.offset = n ? (featured.offset + FEATURED_SLOTS) % n : 0;
        renderFeatured(false);
      }, FEATURED_INTERVAL_MS);
    }
  }
}

function stopFeaturedTimer() {
  if (featured.timer) { clearInterval(featured.timer); featured.timer = null; }
}

function buildFeaturedCard(m, isFiller) {
  const card = buildBrowseCard(m);
  card.classList.add('featured-card');
  if (isFiller) card.classList.add('filler-card');
  const tag = document.createElement('div');
  tag.className = `featured-tag${isFiller ? ' filler' : ''}`;
  tag.textContent = isFiller ? 'TOP RATED' : 'PROMOTED';
  card.prepend(tag);
  registerLiveCard(card, () => buildFeaturedCard(m, isFiller));
  return card;
}

$('#featured-strip')?.addEventListener('mouseenter', stopFeaturedTimer);
$('#featured-strip')?.addEventListener('mouseleave', () => renderFeatured(true));

let browseSearchTimer = null;
$('#browse-search').addEventListener('input', () => {
  clearTimeout(browseSearchTimer);
  browseSearchTimer = setTimeout(() => loadBrowse(true), 400);
});
$('#browse-category').addEventListener('change', () => loadBrowse(true));
$('#browse-sort').addEventListener('change', () => loadBrowse(true));
$('#browse-refresh').addEventListener('click', () => loadBrowse(true));
$('#browse-more').addEventListener('click', () => loadBrowse(false));
// An older build remembered a "show adult content" choice per machine. There
// is no such choice any more — the account's Nexus preference decides — so the
// leftover value is cleared. Storage can throw in a packaged app, hence guarded.
try { localStorage.removeItem('zc.holonet.showAdult'); } catch (_) { /* nothing to clear */ }

// ----------------------------------------------------- GitHub (curated repos)
// Renamed from "The Forge" — Forge is now the name of the SDK's own panel.
// The element ids, css classes and function names below keep the old spelling
// on purpose: none of them is user-visible and renaming them would churn every
// GitHub source path for nothing.

const forge = { mods: [], loaded: false, loading: false };

function setSourceTab(which) {
  $('#tab-nexus').classList.toggle('active', which === 'nexus');
  $('#tab-forge').classList.toggle('active', which === 'forge');
  $('#nexus-pane').classList.toggle('hidden', which !== 'nexus');
  $('#forge-pane').classList.toggle('hidden', which !== 'forge');
  if (which === 'forge' && !forge.loaded) loadForge();
}
$('#tab-nexus').addEventListener('click', () => setSourceTab('nexus'));
$('#tab-forge').addEventListener('click', () => setSourceTab('forge'));

async function loadForge() {
  if (forge.loading) return;
  forge.loading = true;
  const statusEl = $('#forge-status');
  statusEl.classList.remove('hidden');
  statusEl.textContent = 'Contacting GitHub…';
  $('#forge-grid').innerHTML = '';
  try {
    const res = await window.zc.browseGithub({ query: $('#forge-search').value, sort: $('#forge-sort').value });
    if (!res.ok) throw new Error(res.error);
    forge.mods = res.data.mods;
    forge.loaded = true;
    statusEl.classList.add('hidden');
    for (const m of forge.mods) $('#forge-grid').appendChild(buildForgeCard(m));
    $('#forge-grid').appendChild(buildSuggestCard());
    $('#forge-count').textContent = `${forge.mods.length} curated repo${forge.mods.length === 1 ? '' : 's'}`;
    $('#tab-forge-count').textContent = res.data.allowlistCount || forge.mods.length || '';
    if (!forge.mods.length) statusEl.classList.remove('hidden'), statusEl.textContent = 'No curated repos match.';
  } catch (err) {
    statusEl.classList.remove('hidden');
    statusEl.textContent = `GitHub is unreachable: ${err.message}`;
  } finally {
    forge.loading = false;
  }
}

function buildForgeCard(m) {
  const card = document.createElement('div');
  card.className = 'browse-card forge-card';
  if (!m.release) card.classList.add('no-release');

  const tag = document.createElement('div');
  tag.className = 'featured-tag filler';
  tag.textContent = 'GITHUB';
  card.appendChild(tag);

  const inHangar = (state && state.mods ? state.mods : [])
    .filter((x) => x.origin && x.origin.type === 'github' && x.origin.repo === m.fullName);
  if (inHangar.length) {
    const instTag = document.createElement('div');
    instTag.className = 'featured-tag installed-tag';
    instTag.textContent = inHangar.every((x) => !x.enabled) ? '✓ IN HANGAR · OFF' : '✓ IN HANGAR';
    instTag.title = `Installed as “${inHangar[0].name}”${inHangar[0].version ? ` ${inHangar[0].version}` : ''}`;
    card.appendChild(instTag);
    card.classList.add('in-hangar');
  }

  const body = document.createElement('div');
  body.className = 'browse-body';
  const name = document.createElement('div');
  name.className = 'browse-name';
  name.textContent = m.name;
  name.title = m.fullName;
  const meta = document.createElement('div');
  meta.className = 'browse-meta';
  meta.textContent = `${m.author}${m.release ? ` · ${m.release.tag}` : ' · no release yet'}`;
  const stats = document.createElement('div');
  stats.className = 'browse-stats';
  stats.textContent = `★ ${m.stars}   ${new Date(m.updatedAt).toLocaleDateString()}${m.release ? `   ${(m.release.size / 1048576).toFixed(1)} MB` : ''}`;
  const summary = document.createElement('div');
  summary.className = 'browse-summary';
  summary.textContent = m.summary;
  body.append(name, meta, stats, summary);

  const actions = document.createElement('div');
  actions.className = 'browse-actions';
  const installBtn = document.createElement('button');
  installBtn.className = 'btn tiny primary';
  const forgeUpdate = inHangar.find((x) => x.updateInfo && x.updateInfo.available);
  if (forgeUpdate) {
    installBtn.textContent = '⬆ Update';
    installBtn.title = `Update “${forgeUpdate.name}” to ${forgeUpdate.updateInfo.latest}`;
    installBtn.addEventListener('click', async () => {
      installBtn.disabled = true;
      const untrack = trackProgress(installBtn, progressKeyFor(forgeUpdate));
      try {
        const res = await call('updateMod', forgeUpdate.id);
        if (res && res.updated) { state = res.state; render(); toast(`“${forgeUpdate.name}” updated.`); }
        else if (res && res.opened === 'embed') openEmbedAnswer(res, forgeUpdate.name);
      } finally {
        untrack();
        installBtn.disabled = false;
        progressToastIdle();
      }
    });
  } else if (inHangar.length) {
    installBtn.textContent = '✓ Installed';
    installBtn.disabled = true;
    installBtn.title = 'Already in the Hangar Bay — manage it there.';
  } else if (m.release) {
    installBtn.textContent = '⭳ Install';
    installBtn.addEventListener('click', async () => {
      installBtn.disabled = true;
      try {
        const res = await call('installGithub', m.fullName);
        if (!res || res.cancelled) return;
        if (res.pendingFomod) {
          state = res.state;
          render();
          toast(`“${m.name}” ships a guided installer — answer its steps to finish.`, 'info', 8000);
        } else if (res.installed) {
          state = res.state;
          render();
          toast(res.count > 1
            ? `Installed ${res.count} mods from “${m.name}” — each is its own entry.`
            : `Installed “${m.name}” from GitHub.`);
        }
      } finally {
        installBtn.disabled = false;
        progressToastIdle();
      }
    });
  } else {
    installBtn.textContent = 'No release';
    installBtn.disabled = true;
  }
  const pageBtn = document.createElement('button');
  pageBtn.className = 'btn ghost tiny';
  pageBtn.textContent = 'Repo ↗';
  pageBtn.addEventListener('click', () => call('openExternal', m.url));
  actions.append(installBtn, pageBtn);

  card.append(body, actions);
  registerLiveCard(card, () => buildForgeCard(m));
  return card;
}

function buildSuggestCard() {
  const card = document.createElement('div');
  card.className = 'suggest-card';
  const p = document.createElement('div');
  p.className = 'suggest-text';
  p.textContent = 'Made a mod?';
  const btn = document.createElement('button');
  btn.className = 'btn tiny';
  btn.textContent = 'Suggest it on Discord ↗';
  btn.addEventListener('click', () => call('openExternal', 'https://discord.gg/YNPCA6qRq3'));
  card.append(p, btn);
  return card;
}

let forgeSearchTimer = null;
$('#forge-search').addEventListener('input', () => {
  clearTimeout(forgeSearchTimer);
  forgeSearchTimer = setTimeout(() => loadForge(), 350);
});
$('#forge-sort').addEventListener('change', () => loadForge());
$('#forge-refresh').addEventListener('click', () => loadForge());

// Lazy-load the grid + featured strip the first time the view opens.
$('.nav-item[data-view="browse"]').addEventListener('click', () => {
  if (!browse.loaded) { loadBrowse(true); $('#tab-nexus-count').textContent = ''; }
  if (!featured.loaded) loadFeatured();
  if (!forge.loaded) loadForge(); // fills the tab count even before first visit
});

// ------------------------------------------------------------------ Config Editor

const cfg = {
  list: [], listLoaded: false,
  file: null,      // entry from config-list
  lines: [],       // file content as lines (single source of truth)
  eol: '\n',
  mode: 'structured',
  dirty: false,
};

async function loadConfigList() {
  const data = await call('configList');
  if (!data) return;
  cfg.list = data;
  cfg.listLoaded = true;
  renderConfigList();
}

function renderConfigList() {
  const box = $('#config-list');
  box.innerHTML = '';
  const groups = new Map();
  for (const e of cfg.list) {
    if (!groups.has(e.group)) groups.set(e.group, []);
    groups.get(e.group).push(e);
  }
  for (const [group, entries] of groups) {
    const h = document.createElement('div');
    h.className = 'config-group';
    h.textContent = group.toUpperCase();
    box.appendChild(h);
    for (const e of entries) {
      const row = document.createElement('button');
      row.className = 'config-file';
      if (cfg.file && cfg.file.path === e.path) row.classList.add('active');
      if (!e.exists) row.classList.add('missing');
      const name = document.createElement('span');
      name.className = 'config-file-name';
      name.textContent = e.label;
      row.appendChild(name);
      const badge = document.createElement('span');
      badge.className = 'config-file-badge';
      badge.textContent = e.exists ? `${(e.size / 1024).toFixed(1)} KB` : (e.canCreate ? 'create' : 'missing');
      row.appendChild(badge);
      if (e.note) row.title = e.note;
      row.addEventListener('click', () => openConfig(e));
      if (group === 'Custom') {
        row.addEventListener('contextmenu', async (ev) => {
          ev.preventDefault();
          if (!window.confirm(`Remove “${e.label}” from the Config Editor list? The file itself is not deleted.`)) return;
          const list = await call('configRemoveCustom', e.path);
          if (list) { cfg.list = list; renderConfigList(); }
        });
        row.title = (e.note ? e.note + ' — ' : '') + 'right-click to remove from list';
      }
      box.appendChild(row);
    }
  }
}

function confirmDiscard() {
  return !cfg.dirty || window.confirm('Discard unsaved changes to the current file?');
}

async function openConfig(entry) {
  if (!confirmDiscard()) return;
  if (!entry.exists && !entry.canCreate) {
    toast('That file does not exist.', 'warn');
    return;
  }
  const data = await call('configRead', entry.path);
  if (!data) return;
  const content = data.content == null ? '' : data.content;
  cfg.file = entry;
  cfg.eol = content.includes('\r\n') ? '\r\n' : '\n';
  cfg.lines = content.split(/\r?\n/);
  cfg.dirty = false;
  cfg.mode = isIniFile(entry) ? 'structured' : 'raw';
  renderEditor();
  renderConfigList();
  if (data.content == null) {
    toast(`${entry.label} doesn't exist yet — it will be created when you save.`, 'info', 6000);
  }
}

function isIniFile(entry) {
  return /\.(ini|cfg)$/i.test(entry.path);
}

function setDirty(d) {
  cfg.dirty = d;
  $('#config-dirty').classList.toggle('hidden', !d);
  $('#btn-config-save').disabled = !d;
}

function syncFromRaw() {
  cfg.lines = $('#config-raw').value.split('\n');
}

function renderEditor() {
  const has = !!cfg.file;
  $('#config-toolbar').classList.toggle('hidden', !has);
  $('#config-placeholder').classList.toggle('hidden', has);
  $('#config-structured').classList.add('hidden');
  $('#config-raw').classList.add('hidden');
  if (!has) return;

  $('#config-filename').textContent = cfg.file.label;
  $('#config-filepath').textContent = cfg.file.path;
  setDirty(cfg.dirty);
  const iniCapable = isIniFile(cfg.file);
  $('#btn-config-mode').classList.toggle('hidden', !iniCapable);
  $('#btn-config-mode').textContent = cfg.mode === 'structured' ? 'Raw view' : 'Structured view';

  if (cfg.mode === 'structured' && iniCapable) {
    renderStructured();
    $('#config-structured').classList.remove('hidden');
  } else {
    $('#config-raw').value = cfg.lines.join('\n');
    $('#config-raw').classList.remove('hidden');
  }
}

// Line-preserving structured INI view: only values are editable; keys, comments,
// ordering and duplicate (+/-) keys stay exactly as they are in the file.
function renderStructured() {
  const box = $('#config-structured');
  box.innerHTML = '';
  let currentSectionEl = null;
  let kvCount = 0;
  let otherCount = 0;

  const makeSection = (title) => {
    const wrap = document.createElement('div');
    wrap.className = 'ini-section';
    const h = document.createElement('div');
    h.className = 'ini-section-title';
    h.textContent = title;
    wrap.appendChild(h);
    box.appendChild(wrap);
    return wrap;
  };

  cfg.lines.forEach((raw, idx) => {
    const sectionMatch = raw.match(/^\s*\[(.+)\]\s*$/);
    if (sectionMatch) {
      currentSectionEl = makeSection(`[${sectionMatch[1]}]`);
      return;
    }
    const eq = raw.indexOf('=');
    const trimmed = raw.trim();
    const isComment = trimmed.startsWith(';') || trimmed.startsWith('#');
    if (eq > 0 && !isComment && trimmed) {
      kvCount += 1;
      if (!currentSectionEl) currentSectionEl = makeSection('(no section)');
      const row = document.createElement('label');
      row.className = 'ini-row';
      const key = document.createElement('span');
      key.className = 'ini-key';
      key.textContent = raw.slice(0, eq).trim();
      key.title = key.textContent;
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'ini-value text-input';
      input.value = raw.slice(eq + 1);
      input.addEventListener('input', () => {
        cfg.lines[idx] = raw.slice(0, eq + 1) + input.value;
        setDirty(true);
      });
      row.append(key, input);
      currentSectionEl.appendChild(row);
    } else if (trimmed) {
      otherCount += 1;
    }
  });

  if (!kvCount) {
    const empty = document.createElement('div');
    empty.className = 'config-placeholder-inline dim';
    empty.textContent = cfg.lines.join('').trim()
      ? 'No key=value entries found — switch to Raw view to edit this file.'
      : 'Empty file — switch to Raw view to add content, or paste a mod\'s recommended settings there.';
    box.appendChild(empty);
  } else if (otherCount) {
    const note = document.createElement('div');
    note.className = 'config-placeholder-inline dim';
    note.textContent = `${otherCount} comment/other line(s) not shown — Raw view has the complete file.`;
    box.appendChild(note);
  }
}

$('#btn-config-mode').addEventListener('click', () => {
  if (cfg.mode === 'raw') syncFromRaw();
  cfg.mode = cfg.mode === 'structured' ? 'raw' : 'structured';
  renderEditor();
});
$('#config-raw').addEventListener('input', () => setDirty(true));
$('#btn-config-reload').addEventListener('click', () => {
  if (!cfg.file) return;
  const entry = cfg.file;
  cfg.dirty = false;
  openConfig(entry);
});
$('#btn-config-folder').addEventListener('click', () => cfg.file && call('configOpenFolder', cfg.file.path));
$('#btn-config-save').addEventListener('click', async () => {
  if (!cfg.file) return;
  if (cfg.mode === 'raw') syncFromRaw();
  const content = cfg.lines.join(cfg.eol);
  const res = await call('configSave', cfg.file.path, content);
  if (!res) return;
  cfg.list = res.list;
  const updated = cfg.list.find((e) => e.path === cfg.file.path);
  if (updated) cfg.file = updated;
  setDirty(false);
  renderConfigList();
  toast(`${cfg.file.label} saved${res.backedUp ? ' (original kept as .zcbak)' : ''}.`);
});
$('#btn-config-add').addEventListener('click', async () => {
  const list = await call('configAddCustom');
  if (list) { cfg.list = list; renderConfigList(); }
});
$('#btn-open-config').addEventListener('click', () => {
  if (!cfg.listLoaded) loadConfigList();
  $('#config-modal').classList.remove('hidden');
});

// ------------------------------------------------------------------ import existing mods

$$('[data-close-modal]').forEach((b) =>
  b.addEventListener('click', () => $(`#${b.dataset.closeModal}`).classList.add('hidden')));

// ------------------------------------------------------------ Nexus download panel (embedded)
// The free-account path: browse the mod's real Files page inside an isolated
// <webview>; the "Mod Manager Download" nxm:// link is caught in the main
// process and installed (main.js). Faithful render — the page is shown untouched.
// This panel surfaces download progress from the same events the install
// pipeline already emits, and closes itself once the mod is installed.
const nexusDl = { open: false, sawProgress: false, done: false, target: '', challenge: false };
const NEXUS_LOGIN_URL = 'https://users.nexusmods.com/auth/sign_in';

// Panel diagnostics for the log and the support report (main.js /
// lib/nexus-panel.js). Silent: a failure here never shows a toast.
async function panelCall(fn, ...args) {
  try {
    const res = await window.zc[fn](...args);
    return res && res.ok ? res.data : null;
  } catch (_) { return null; }
}
function panelEvent(kind, d = {}) { panelCall('nexusPanelEvent', { kind, ...d }); }

// Nexus sometimes serves its own "Something went wrong" page, or a page whose
// scripts/styles it refused. The panel says so and offers Reload and Open in
// browser; it never reloads by itself. Runs INSIDE the guest page, so it must
// stay self-contained.
function nexusErrorPageCheck() {
  const t = (document.body && document.body.innerText) || '';
  return /something went wrong/i.test(t) && /discover some new collections/i.test(t);
}
function showNexusTrouble(text) {
  const box = $('#nexus-dl-trouble');
  if (!box) return;
  if (!text) { box.classList.add('hidden'); return; }
  $('#nexus-dl-trouble-text').textContent = text;
  box.classList.remove('hidden');
}
async function checkNexusPage(view) {
  let url = '';
  try { url = view.getURL(); } catch (_) {}
  if (!/^https?:/i.test(url)) return;
  let title = '';
  try { title = view.getTitle(); } catch (_) {}
  const challenge = /^just a moment/i.test(title);
  if (challenge && !nexusDl.challenge) panelEvent('challenge', { url });
  if (!challenge && nexusDl.challenge) panelEvent('challenge-passed', { url });
  nexusDl.challenge = challenge;
  if (/users\.nexusmods\.com\/auth/i.test(url)) panelEvent('signin-page', { url });
  if (challenge) {
    showNexusTrouble('Nexus Mods is checking this browser. Complete the check here. If it keeps failing, choose “My web browser” in Settings → Nexus Mods, or use Open in browser.');
    return;
  }
  let oops = false;
  try { oops = !!(await view.executeJavaScript(`(${nexusErrorPageCheck.toString()})()`, true)); } catch (_) {}
  if (oops) {
    panelEvent('oops', { url });
    showNexusTrouble('Nexus Mods showed its “Something went wrong” page. Reload it, or open the page in your browser.');
    return;
  }
  let id = null;
  try { id = view.getWebContentsId(); } catch (_) {}
  const errs = id ? await panelCall('nexusPanelPageErrors', id, false) : null;
  if (errs && errs.refusedNexus >= errs.threshold) {
    panelEvent('blocked', { url, count: errs.refusedNexus });
    showNexusTrouble(`Parts of this Nexus Mods page didn’t load (${errs.refusedNexus} refused). Reload it, or open the page in your browser.`);
    return;
  }
  showNexusTrouble(null);
}

function setNexusPill(text, kind) {
  const status = $('#nexus-dl-status');
  if (!status) return;
  status.textContent = text;
  status.className = 'nexus-dl-pill' + (kind ? ' ' + kind : '');
}

// opts.view: just SHOW a mod page for the user to check (e.g. verifying a link
// candidate) — same isolated in-app panel, but labelled as a page view rather
// than a pending download.
function openNexusDownload(name, url, opts = {}) {
  const modal = $('#nexus-dl-modal');
  const view = $('#nexus-dl-view');
  if (!modal || !view) return;
  nexusDl.open = true; nexusDl.sawProgress = false; nexusDl.done = false; nexusDl.target = url;
  nexusDl.viewOnly = !!opts.view;
  nexusDl.challenge = false;
  showNexusTrouble(null);
  panelEvent('open', { target: url, view: !!opts.view });
  const title = $('#nexus-dl-title');
  if (title) title.textContent = opts.view ? 'NEXUS PAGE' : 'NEXUS DOWNLOAD';
  $('#nexus-dl-sub').textContent = name || 'Nexus Mods';
  setNexusPill(opts.view ? 'Viewing — close to return' : 'Loading…', opts.view ? '' : 'busy');
  $('#nexus-dl-progress').classList.add('hidden');
  $('#nexus-dl-progress-bar').style.width = '0%';
  view.src = url;
  modal.classList.remove('hidden');
  // Some Nexus ad/tracker subresources retry and can delay did-stop-loading;
  // settle the pill and re-check the account state after a few seconds so the
  // panel never looks stuck on "Loading…".
  setTimeout(() => {
    if (nexusDl.open && !nexusDl.sawProgress && !nexusDl.done) {
      const s = $('#nexus-dl-status');
      if (s && /Loading/.test(s.textContent)) setNexusPill('Awaiting “Mod Manager Download”', '');
      refreshNexusAccount();
    }
  }, 5000);
}
window.openNexusDownload = openNexusDownload; // reachable for verification harness

// Opens a main-process answer { opened:'embed', url, name, file?, hint? }:
// the in-app panel, or the player's own web browser when Settings says so.
function openEmbedAnswer(res, fallbackName) {
  const name = res.name || fallbackName;
  if (nexusViaBrowser()) { openBrowserDownload(res, name); return; }
  openNexusDownload(name, res.url);
  if (res.hint) toast(res.hint, 'info', 9000);
}

// ------------------------------------------ free downloads in the web browser
// Settings -> Nexus Mods -> "Where to finish free downloads" = My web browser:
// the file's download page (or, for Install, the Files tab) opens in the
// system browser, where the player is usually signed in already. Nothing is
// clicked for them. Nexus's Slow download hands back nxm://, which reaches
// this app through the OS handler. Each download waits as a chip until main
// reports its nxm:// ('nxm-received'), for 15 minutes at most.
const NEXUS_BROWSER_WAIT_MS = 15 * 60 * 1000;
const nexusPending = new Map(); // `${modId}:${fileId}` (or `${modId}:*`) -> { name, timer }

function nexusViaBrowser() {
  return !!(state && state.settings && state.settings.nexusDownloadVia === 'browser');
}

function renderNexusPending() {
  const box = $('#nexus-pending');
  if (!box) return;
  box.innerHTML = '';
  for (const [key, p] of nexusPending) {
    const chip = document.createElement('div');
    chip.className = 'nexus-pending-chip';
    chip.title = 'Press Slow download on the Nexus Mods page in your browser. The file installs here when Nexus hands it over.';
    const label = document.createElement('span');
    label.textContent = `Waiting for Nexus download… ${p.name}`;
    const x = document.createElement('button');
    x.className = 'nexus-pending-x';
    x.textContent = '✕';
    x.title = 'Stop waiting for this download';
    x.setAttribute('aria-label', `Stop waiting for ${p.name}`);
    x.addEventListener('click', () => clearNexusPending(key));
    chip.append(label, x);
    box.appendChild(chip);
  }
}

function clearNexusPending(key) {
  const p = nexusPending.get(key);
  if (!p) return false;
  clearTimeout(p.timer);
  nexusPending.delete(key);
  renderNexusPending();
  return true;
}

// Once: nxm:// links don't open in Mod Command yet, so explain what
// registering takes over and offer it. Resolves once the player has chosen.
function askNxmRegistration() {
  return new Promise((resolve) => {
    const modal = $('#nxm-browser-modal');
    const reg = $('#btn-nxm-browser-register');
    const skip = $('#btn-nxm-browser-skip');
    const done = async (register) => {
      modal.classList.add('hidden');
      reg.onclick = null; skip.onclick = null;
      if (register) {
        const data = await call('registerNxm');
        if (data) { state = data; render(); toast('nxm:// links now open in Mod Command.'); }
      }
      await saveSetting({ nxmBrowserPrompted: true });
      resolve();
    };
    reg.onclick = () => done(true);
    skip.onclick = () => done(false);
    modal.classList.remove('hidden');
  });
}

async function openBrowserDownload(res, name) {
  const modId = res.file ? res.file.modId : Number((/\/mods\/(\d+)/.exec(res.url || '') || [])[1]) || null;
  if (!modId) { openNexusDownload(name, res.url); return; }
  const key = res.file ? `${modId}:${res.file.fileId}` : `${modId}:*`;
  const registered = () => !!(state && state.nexus && state.nexus.nxmRegistered);
  if (!registered() && !(state.settings && state.settings.nxmBrowserPrompted)) await askNxmRegistration();
  const opened = res.file
    ? await call('openNexusFilePage', modId, res.file.fileId)
    : await call('openExternal', res.url);
  if (!opened) return;
  clearNexusPending(key);
  const timer = setTimeout(() => {
    if (clearNexusPending(key)) toast(`No download arrived from Nexus for “${name}”. Press the button again to retry.`, 'warn', 8000);
  }, NEXUS_BROWSER_WAIT_MS);
  nexusPending.set(key, { name, timer });
  renderNexusPending();
  if (registered()) {
    toast(`“${name}” opened in your web browser. Press Slow download there and it installs here.`, 'info', 7000);
  } else {
    toast(`“${name}” opened in your web browser, but nxm:// links don't open in Mod Command, so the download can't come back here. Register the handler in Settings → Nexus Mods.`, 'warn', 10000);
  }
}

function closeNexusDownload() {
  if (nexusDl.open) panelEvent('close');
  nexusDl.open = false;
  const modal = $('#nexus-dl-modal');
  const view = $('#nexus-dl-view');
  if (modal) modal.classList.add('hidden');
  // Stop background media/network in the guest once the panel is dismissed.
  try { if (view) view.src = 'about:blank'; } catch (_) {}
}

// Progress + completion for the panel, driven by the shared install events.
function nexusDlProgress(view) {
  if (!nexusDl.open || nexusDl.done) return;
  nexusDl.sawProgress = true;
  $('#nexus-dl-progress').classList.remove('hidden');
  $('#nexus-dl-progress-label').textContent = view.text;
  $('#nexus-dl-progress-bar').style.width = `${view.pct ?? 100}%`;
  setNexusPill('Downloading…', 'busy');
}
function nexusDlMaybeComplete() {
  if (!nexusDl.open || !nexusDl.sawProgress || nexusDl.done) return;
  nexusDl.done = true;
  $('#nexus-dl-progress-bar').style.width = '100%';
  $('#nexus-dl-progress-label').textContent = 'Installed';
  setNexusPill('Installed ✓', 'done');
  setTimeout(closeNexusDownload, 1600);
}
function nexusDlError() {
  if (!nexusDl.open) return;
  setNexusPill('Download failed — try again', '');
  nexusDl.sawProgress = false;
  $('#nexus-dl-progress').classList.add('hidden');
}

// Is the page in the embedded Nexus panel signed in? Runs INSIDE the guest
// page (serialised with Function.prototype.toString, so it must stay
// self-contained) and reads it once: { state: 'in' | 'out' | 'unknown',
// signal, name }. Measured on the live site: the header of an ANONYMOUS page
// already carries a profile menu — a guest avatar avatars.nexusmods.com/0/100,
// the name "guest" and a <form action=".../auth/sign_out"> — so none of those
// may count as signed in. A signed-in page's avatar is
// avatars.nexusmods.com/<member id>/… (the old "/avatars/" path never matches
// it) and its logout is a button in that form, not a link. Strongest of all
// is the page's own server-rendered flag (isLoggedIn: true|false).
function nexusPageState() {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05;
  };
  const q = (sels) => { const out = []; for (const sel of sels) { try { out.push(...document.querySelectorAll(sel)); } catch (_) {} } return out; };
  // 1. The page's own flag (server-rendered, so it cannot be "late").
  let flag = null;
  for (const sc of document.querySelectorAll('script:not([src])')) {
    const m = /\bisLoggedIn["']?\s*:\s*(true|false)\b/.exec(sc.textContent || '');
    if (m) { flag = m[1] === 'true'; break; }
  }
  // 2. Header account markers.
  let avatar = null; // 'member' | 'guest' | null
  for (const img of q(['header img.profile-pic', 'header img[alt="Profile image" i]', 'header img[src*="avatars.nexusmods.com"]', 'header img[src*="/avatars/"]', '.user-profile-menu img'])) {
    const m = /(?:avatars\.nexusmods\.com|\/avatars)\/(?:u\/)?(\d+)(?:\/|$)/i.exec(img.getAttribute('src') || '');
    if (!m) continue;
    if (m[1] !== '0') { avatar = 'member'; break; }
    avatar = 'guest';
  }
  let name = '';
  let guest = false;
  for (const el of q(['.user-profile-menu-username', 'header [data-e2eid="user-name"]', 'header a[href*="/users/"][title]'])) {
    const t = (el.getAttribute('title') || el.textContent || '').trim();
    if (!t) continue;
    if (/^\s*guest\s*$/i.test(t)) { guest = true; continue; }
    name = t.slice(0, 60); break;
  }
  const logout = [...document.querySelectorAll('a[href], button, input[type="submit"]')].some((el) => {
    if (!visible(el)) return false;
    if (el.tagName === 'A' && /(?:sign|log)[-_ ]?out/i.test(el.getAttribute('href') || '')) return true;
    return /^\s*(?:log|sign)\s*-?\s*out\s*$/i.test((el.innerText || el.value || '').trim());
  });
  const login = q(['a#login', '.nav-games-unauthenticated a', 'header a[href*="/auth/sign_in"]'])
    .some((el) => visible(el) && /^\s*(?:log|sign)\s*in\s*$/i.test((el.innerText || el.textContent || '').trim()));
  let state = 'unknown';
  let signal = null;
  if (flag === true) { state = 'in'; signal = 'page flag isLoggedIn'; }
  else if (flag === false) { state = 'out'; signal = 'page flag isLoggedIn=false'; }
  else if (avatar === 'member') { state = 'in'; signal = 'account avatar'; }
  else if (name) { state = 'in'; signal = 'account name in header'; }
  else if (guest || avatar === 'guest') { state = 'out'; signal = 'guest profile'; }
  else if (logout) { state = 'in'; signal = 'logout link'; }
  else if (login) { state = 'out'; signal = 'Log in button'; }
  if (state !== 'in') name = '';
  return { state, signal, name };
}

// The sign-in page, with a way back to the exact file the panel has open (the
// way Nexus's own "Log in" buttons do it).
function nexusSignInUrl() {
  const back = nexusDl.target && /^https:\/\/(?:www\.)?nexusmods\.com\//i.test(nexusDl.target) ? nexusDl.target : '';
  return back ? `${NEXUS_LOGIN_URL}?redirect_url=${encodeURIComponent(back)}` : NEXUS_LOGIN_URL;
}

// Detect whether the embedded Nexus session is signed in (and the account
// name) by reading the loaded page with nexusPageState. Only a POSITIVE
// marker counts as signed in; anything else offers the sign-in.
async function refreshNexusAccount() {
  const view = $('#nexus-dl-view');
  const chip = $('#nexus-dl-account');
  if (!view || !chip) return;
  let res = null;
  try {
    res = await view.executeJavaScript(`(${nexusPageState.toString()})()`, true);
  } catch (_) { return; }
  if (!res) return;
  // The page said neither: the session's account cookie (by name) fills in.
  if (res.state === 'unknown') {
    const sig = await panelCall('nexusPanelCookieSignal');
    if (sig) { res.state = 'in'; res.signal = `account cookie ${sig}`; }
  }
  if (nexusDl.open) { let u = ''; try { u = view.getURL(); } catch (_) {} panelEvent('signed-in', { state: res.state, signal: res.signal, url: u }); }
  res.loggedIn = res.state === 'in';
  if (res.loggedIn) {
    chip.textContent = res.name ? `◈ ${res.name}` : '◈ Signed in';
    chip.classList.add('in');
    chip.title = 'Signed in to Nexus Mods in this panel';
    // If they just signed in on the auth page, return them to the mod.
    let cur = ''; try { cur = view.getURL(); } catch (_) {}
    if (nexusDl.target && /users\.nexusmods\.com\/auth/i.test(cur)) {
      try { view.loadURL(nexusDl.target); } catch (_) {}
    }
  } else {
    chip.textContent = '◈ Sign in to Nexus';
    chip.classList.remove('in');
    chip.title = 'Sign in to Nexus Mods so downloads work';
    if (nexusDl.open && !nexusDl.sawProgress && !nexusDl.done) {
      setNexusPill('Sign in, then press “Mod Manager Download”', '');
    }
  }
}

(() => {
  const view = $('#nexus-dl-view');
  if (!view) return;
  view.addEventListener('did-start-loading', () => {
    if (nexusDl.open && !nexusDl.done) setNexusPill('Loading…', 'busy');
  });
  view.addEventListener('did-stop-loading', () => {
    if (nexusDl.open && !nexusDl.sawProgress && !nexusDl.done) {
      setNexusPill('Awaiting “Mod Manager Download”', '');
    }
    refreshNexusAccount();
    if (nexusDl.open) checkNexusPage(view);
  });
  // A new page in the panel starts a fresh count of refused subresources.
  // (Nexus also changes pages in place — the same fresh count then.)
  const freshPageCount = () => {
    let id = null;
    try { id = view.getWebContentsId(); } catch (_) {}
    if (id) panelCall('nexusPanelPageErrors', id, true);
  };
  view.addEventListener('did-navigate', freshPageCount);
  view.addEventListener('did-navigate-in-page', (e) => { if (e.isMainFrame) freshPageCount(); });
  const tReload = $('#nexus-dl-trouble-reload');
  if (tReload) tReload.addEventListener('click', () => { showNexusTrouble(null); try { view.reload(); } catch (_) {} });
  const tExt = $('#nexus-dl-trouble-ext');
  if (tExt) tExt.addEventListener('click', () => {
    let u = 'about:blank';
    try { u = view.getURL(); } catch (_) {}
    if (u && u.startsWith('http')) call('openExternal', u);
  });
  const reload = $('#nexus-dl-reload');
  if (reload) reload.addEventListener('click', () => { try { view.reload(); } catch (_) {} });
  const ext = $('#nexus-dl-ext');
  if (ext) ext.addEventListener('click', () => {
    let u = 'about:blank';
    try { u = view.getURL(); } catch (_) {}
    if (u && u.startsWith('http')) call('openExternal', u);
  });
  const acct = $('#nexus-dl-account');
  if (acct) acct.addEventListener('click', () => {
    if (acct.classList.contains('in')) return;
    const url = nexusSignInUrl();
    try { view.loadURL(url); } catch (_) { view.src = url; }
  });
  // The shared [data-close-modal] handler hides the panel; also blank the guest.
  const closeBtn = document.querySelector('[data-close-modal="nexus-dl-modal"]');
  if (closeBtn) closeBtn.addEventListener('click', closeNexusDownload);
})();

async function openImportModal(opts = {}) {
  const candidates = await call('scanUnmanaged');
  if (!candidates) return;
  const managerSources = await call('scanManagerSources');
  const orphans = (managerSources && managerSources.orphans) || [];
  const sources = (managerSources && managerSources.sources) || [];
  const list = $('#import-list');
  list.innerHTML = '';

  // Manager section: orphaned library entries (checkbox — adopted with the
  // rest) and detected manager data folders (one-click import each).
  const mgrSection = $('#import-manager-section');
  const mgrList = $('#import-manager-list');
  mgrList.innerHTML = '';
  mgrSection.classList.toggle('hidden', !(orphans.length || sources.length));
  // Adopting can replace installed mods: never under a running game.
  const running = !!(managerSources && managerSources.gameRunning);
  const runNote = $('#import-game-running');
  if (runNote) runNote.classList.toggle('hidden', !running);
  $('#btn-import-adopt').disabled = running;
  $('#btn-import-adopt').title = running ? 'Close Star Wars Zero Company first — adopting can replace installed mods whose files the game has loaded.' : '';
  // Orphaned archive entries are never pre-ticked: each says what adopting it
  // does, and one that would replace an installed mod says so in plain words
  // (and the Adopt button asks again). Old copies of the ZCSDK Runtime are
  // not adoptable at all — they get a separate, explicit clean-up button.
  const vLabel = (v) => (v ? `v${v}` : 'an unversioned copy');
  for (const o of orphans) {
    const info = document.createElement('div');
    info.className = 'import-info';
    const name = document.createElement('div');
    name.className = 'import-name';
    name.textContent = o.version ? `${o.name} v${o.version}` : o.name;
    const meta = document.createElement('div');
    meta.className = 'import-meta';
    if (o.runtimeCopy) {
      const row = document.createElement('div');
      row.className = 'import-row';
      meta.textContent = `Old ZCSDK Runtime copy · ${o.fileCount} file(s) · orphaned archive entry — not adoptable (the runtime is installed from Settings → ZCSDK Runtime); safe to clean up`;
      info.append(name, meta);
      const btn = document.createElement('button');
      btn.className = 'btn tiny ghost';
      btn.textContent = '🗑 Clean up';
      btn.title = 'Deletes this stray copy from the mod archive. Your installed ZCSDK Runtime and the game are not touched.';
      btn.addEventListener('click', async () => {
        if (!window.confirm(`Delete the old ZCSDK Runtime copy “${name.textContent}” from the mod archive?\n\nYour installed ZCSDK Runtime and the game are not touched.`)) return;
        btn.disabled = true;
        const res = await call('cleanRuntimeCopy', o.dirName);
        if (!res) { btn.disabled = false; return; }
        state = res.state;
        render();
        row.remove();
        toast(`Removed the old ZCSDK Runtime copy (${res.name}${res.version ? ` v${res.version}` : ''}) from the mod archive.`);
      });
      row.append(info, btn);
      mgrList.appendChild(row);
      continue;
    }
    const row = document.createElement('label');
    row.className = 'import-row';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = false;
    check.dataset.candidateId = o.id;
    const e = o.effect || { action: 'new' };
    let what;
    if (e.action === 'replace' || e.action === 'reinstall') {
      what = `REPLACES your installed ${e.installedName} ${vLabel(e.installedVersion)} with ${vLabel(e.incoming)}`
        + `${e.installedEnabled ? '' : ' (kept off)'}`;
      check.dataset.replaces = `${o.name}: replaces your installed ${e.installedName} ${vLabel(e.installedVersion)} with ${vLabel(e.incoming)}`;
      meta.classList.add('warn');
    } else if (e.action === 'archive') {
      what = `older than your installed ${e.installedName} ${vLabel(e.installedVersion)} — added to its ⧗ Versions only`;
    } else {
      what = 'installs as a new mod';
    }
    meta.textContent = `${TYPE_LABEL[o.modType] || o.modType} · ${o.fileCount} file(s) · orphaned archive entry (no mod record) · ${what}`;
    info.append(name, meta);
    row.append(check, info);
    mgrList.appendChild(row);
  }
  for (const s of sources) {
    const row = document.createElement('div');
    row.className = 'import-row';
    const info = document.createElement('div');
    info.className = 'import-info';
    const name = document.createElement('div');
    name.className = 'import-name';
    name.textContent = s.label;
    const meta = document.createElement('div');
    meta.className = 'import-meta';
    meta.textContent = `${s.path} · ${s.kind === 'modcommand' ? 'full restore (names, versions, origins, profiles)' : `${s.entries} mod folder(s)`}`;
    info.append(name, meta);
    const btn = document.createElement('button');
    btn.className = 'btn tiny primary';
    btn.textContent = '⇲ Import';
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try { await runManagerImport(s.path); } finally { btn.disabled = false; }
    });
    row.append(info, btn);
    mgrList.appendChild(row);
  }

  if (!candidates.length && !orphans.length && !sources.length) {
    if (opts.auto) return; // silent when the automatic first scan finds nothing
    toast('Nothing found to import automatically. “Import from a manager folder…” inside this dialog can target any location by hand.', 'info', 8000);
  }
  if (opts.auto) {
    toast(`First scan found ${candidates.length + orphans.length + sources.length} existing mod source(s) — review and adopt below.`, 'info', 9000);
  }
  for (const c of candidates) {
    const row = document.createElement('label');
    row.className = 'import-row';
    const check = document.createElement('input');
    check.type = 'checkbox';
    // Nothing in the dialog is pre-ticked: you pick what to adopt.
    check.checked = false;
    check.dataset.candidateId = c.id;
    const info = document.createElement('div');
    info.className = 'import-info';
    const name = document.createElement('div');
    name.className = 'import-name';
    name.textContent = c.name;
    const meta = document.createElement('div');
    meta.className = 'import-meta';
    meta.textContent = `${TYPE_LABEL[c.modType] || c.modType} · ${c.files.length} file${c.files.length === 1 ? '' : 's'} · ${c.location}${c.active ? '' : ' · currently inactive'}`;
    info.append(name, meta);
    // A ZC Unlocked add-on whose pack folder is also somewhere else ZC
    // Unlocked looks (it uses only one copy of a folder).
    if (c.duplicateOf && c.duplicateOf.length) {
      const dup = document.createElement('div');
      dup.className = 'import-meta warn';
      dup.textContent = `⚠ Duplicate — the same add-on folder is also at ${c.duplicateOf
        .map((d) => `${d.location}${d.managed ? ` (managed as “${d.name}”)` : ''}${d.active ? '' : ' (off)'}`).join(', ')}. ZC Unlocked uses only one copy of a folder (the higher version=, then the newer addon.ini) — keep one.`;
      info.appendChild(dup);
    }
    row.append(check, info);
    list.appendChild(row);
  }
  $('#import-modal').classList.remove('hidden');
}

$('#btn-import').addEventListener('click', () => openImportModal());

// Link mods — find Nexus source candidates for every unlinked installed mod
// (md5 for loose paks, a name search for UE4SS mods), then walk them ONE AT A
// TIME in a wizard: best match first, a search box for when the recommended
// matches are wrong, Skip to leave a mod unlinked, Cancel to stop anywhere.
const CONF_LABEL = { md5: 'file hash match', archive: 'archive name match', file: 'file name match', filepart: 'similar file name', exact: 'exact title', strong: 'likely', weak: 'possible', author: 'same author' };
$('#btn-link-mods').addEventListener('click', async () => {
  const btn = $('#btn-link-mods');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = '⇄ Matching…';
  try {
    const res = await call('linkMods');
    if (!res) return;
    state = res.state;
    render();
    if (res.checked === 0) {
      toast('Every installed mod is already linked to a source.', 'info', 6000);
      return;
    }
    if (!res.signedIn) {
      toast('Linking mods needs a Nexus Mods sign-in. Sign in from Settings.', 'warn', 8000);
      return;
    }
    startLinkWizard(res.suggestions);
  } finally {
    btn.disabled = false;
    btn.textContent = label;
    progressToastIdle();
  }
});

// ---- Link wizard state -----------------------------------------------------
let lwQueue = [];        // suggestions still to walk ({id, name, modType, candidates})
let lwIndex = 0;         // position in lwQueue
let lwSelected = null;   // { modId, label } chosen for the current mod, or null
let lwLinked = [];       // names linked so far this run
let lwSearchTimer = null;

function startLinkWizard(suggestions) {
  lwQueue = suggestions;
  lwIndex = 0;
  lwLinked = [];
  // Only one dialog may own the screen: close the per-mod LINK UPDATE SOURCE
  // modal if it is open, and clear a drag overlay left behind by a cancelled
  // drop, so nothing can sit over the wizard and swallow clicks.
  $('#link-modal').classList.add('hidden');
  $('#drop-overlay').classList.add('hidden');
  dragDepth = 0;
  $('#link-wizard-modal').classList.remove('hidden');
  renderLinkWizardStep();
}

// One selectable result row; clicking it becomes the pending choice.
function lwResultRow(modId, label) {
  const row = document.createElement('button');
  row.className = 'link-result';
  row.dataset.modId = String(modId);
  row.textContent = label;
  row.addEventListener('click', () => lwSelect(modId, label, row));
  return row;
}

function lwSelect(modId, label, row) {
  lwSelected = { modId, label };
  $$('#link-wizard-modal .link-result').forEach((r) => r.classList.remove('selected'));
  if (row) row.classList.add('selected');
  $('#lw-selected').textContent = `Will link to: ${label}`;
  $('#btn-lw-link').disabled = false;
  $('#btn-lw-view').disabled = false;
}

function renderLinkWizardStep() {
  const s = lwQueue[lwIndex];
  if (!s) { finishLinkWizard(); return; }
  lwSelected = null;
  $('#lw-step').textContent = String(lwIndex + 1);
  $('#lw-total').textContent = String(lwQueue.length);
  $('#lw-mod-name').textContent = `“${s.name}”`;
  $('#lw-mod-type').textContent = s.modType === 'ue4ss-mod' ? 'UE4SS' : '';
  $('#lw-selected').textContent = 'Pick a match above, or search for it.';
  $('#btn-lw-link').disabled = true;
  $('#lw-search').value = '';
  $('#lw-search-results').innerHTML = '';

  // Recommended matches live in a dropdown: only the best shows until opened.
  const sel = $('#lw-candidates');
  sel.innerHTML = '';
  const none = $('#lw-nomatch');
  if (!s.candidates.length) {
    none.classList.remove('hidden');
    sel.disabled = true;
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = '— no recommended match —';
    sel.appendChild(opt);
    $('#btn-lw-view').disabled = true;
  } else {
    none.classList.add('hidden');
    sel.disabled = false;
    for (const c of s.candidates) {
      const opt = document.createElement('option');
      opt.value = String(c.modId);
      opt.textContent = lwCandidateLabel(c);
      opt.dataset.name = c.name;
      sel.appendChild(opt);
    }
    // The best match is pre-selected so the common case is a single click.
    sel.selectedIndex = 0;
    lwSelect(s.candidates[0].modId, lwCandidateLabel(s.candidates[0]), null);
  }
  // Put the caret in the search box so typing works the moment a step appears.
  setTimeout(() => { try { $('#lw-search').focus(); } catch (_) {} }, 0);
}

function lwCandidateLabel(c) {
  const bits = [c.name];
  if (c.author) bits.push(`— ${c.author}`);
  if (c.version) bits.push(`· v${c.version}`);
  bits.push(`· ${CONF_LABEL[c.confidence] || c.confidence}`);
  return bits.join(' ');
}

// Choosing another recommendation from the dropdown makes it the pending pick.
$('#lw-candidates').addEventListener('change', () => {
  const sel = $('#lw-candidates');
  const opt = sel.options[sel.selectedIndex];
  if (!opt || !opt.value) return;
  lwSelect(Number(opt.value), opt.textContent, null);
});

// Verify before linking: open the selected mod's Nexus page in the in-app
// panel (the same isolated webview the download flow uses), never externally.
$('#btn-lw-view').addEventListener('click', () => {
  if (!lwSelected) return;
  const url = `https://www.nexusmods.com/starwarszerocompany/mods/${lwSelected.modId}`;
  openNexusDownload(lwSelected.label.split(' — ')[0], url, { view: true });
});

// Search Nexus by name for when none of the recommended matches is right.
$('#lw-search').addEventListener('input', () => {
  clearTimeout(lwSearchTimer);
  lwSearchTimer = setTimeout(async () => {
    const q = $('#lw-search').value.trim();
    const box = $('#lw-search-results');
    box.innerHTML = '';
    if (q.length < 2) return;
    const current = lwQueue[lwIndex];
    const res = await window.zc.searchLinkMods(q, current ? current.id : null);
    if (!res.ok) return;
    if ($('#lw-search').value.trim() !== q) return; // a newer search superseded this one
    if (!res.data.length) {
      const empty = document.createElement('div');
      empty.className = 'lm-none dim';
      empty.textContent = 'No Nexus mods match that title or author.';
      box.appendChild(empty);
      return;
    }
    for (const m of res.data) {
      const bits = [m.name, `— ${m.author}`];
      if (m.version) bits.push(`· v${m.version}`);
      if (m.fileMatch) bits.push('· file name match');
      else if (m.filePart) bits.push('· similar file name');
      const row = lwResultRow(m.modId, bits.join(' '));
      if (m.fileMatch) row.classList.add('best');
      box.appendChild(row);
    }
  }, 350);
});

function lwAdvance() {
  lwIndex += 1;
  renderLinkWizardStep();
}

$('#btn-lw-link').addEventListener('click', async () => {
  const s = lwQueue[lwIndex];
  if (!s || !lwSelected) return;
  const btn = $('#btn-lw-link');
  btn.disabled = true;
  try {
    const res = await call('linkOrigin', s.id, 'nexus', String(lwSelected.modId));
    if (!res) { btn.disabled = false; return; }
    state = res.state;
    render();
    lwLinked.push(s.name);
    lwAdvance();
  } catch (_) {
    btn.disabled = false;
  }
});

$('#btn-lw-skip').addEventListener('click', () => lwAdvance());

$('#btn-lw-cancel').addEventListener('click', () => {
  const remaining = lwQueue.length - lwIndex;
  finishLinkWizard(remaining);
});

function finishLinkWizard(remaining = 0) {
  $('#link-wizard-modal').classList.add('hidden');
  const n = lwLinked.length;
  if (n) {
    toast(`Linked ${n} mod${n === 1 ? '' : 's'} to Nexus — updates now tracked: “${lwLinked.join('”, “')}”.${remaining ? ` ${remaining} left unlinked.` : ''}`, 'info', 9000);
  } else if (remaining) {
    toast(`Stopped — ${remaining} mod${remaining === 1 ? '' : 's'} left unlinked. Link them any time from their LOCAL badge.`, 'info', 6000);
  } else {
    toast('No mods were linked. Link any mod by hand from its LOCAL badge.', 'info', 6000);
  }
  lwQueue = [];
  lwIndex = 0;
  lwLinked = [];
  lwSelected = null;
}

// The automatic first scan waits for the setup wizard to close, so the two
// dialogs never stack on a brand-new install.
let pendingFirstScan = false;
function maybeRunFirstScan() {
  if (!pendingFirstScan) return;
  pendingFirstScan = false;
  openImportModal({ auto: true });
}

// Restore/import from a manager data folder (auto-detected row or hand-picked).
async function runManagerImport(dirPath) {
  const res = await call('importManagerFolder', dirPath);
  if (!res || res.cancelled) return;
  state = res.state;
  render();
  const r = res.results;
  const bits = [`Imported ${r.imported.length} mod(s)`];
  if (r.profiles) bits.push(`${r.profiles} profile(s)`);
  if (r.vault) bits.push(`${r.vault} archived version(s)`);
  if (r.identified) bits.push(`${r.identified} identified on Nexus`);
  toast(`${bits.join(', ')}.${r.skipped.length ? ` ${r.skipped.length} already installed.` : ''}`, 'info', 9000);
  for (const e of (r.errors || []).slice(0, 3)) toast(e, 'error', 7000);
  $('#import-modal').classList.add('hidden');
}

$('#btn-import-folder').addEventListener('click', () => runManagerImport(undefined));

$('#btn-import-adopt').addEventListener('click', async () => {
  const checked = $$('#import-list input:checked, #import-manager-list input:checked');
  const ids = checked.map((c) => c.dataset.candidateId);
  if (!ids.length) { toast('Select at least one mod to adopt.', 'warn'); return; }
  // Ticked archive entries that replace an installed mod: say exactly what
  // happens and ask once more.
  const replacing = checked.filter((c) => c.dataset.replaces);
  if (replacing.length) {
    const go = window.confirm(`Adopting ${replacing.length === 1 ? 'this entry replaces an installed mod' : `these ${replacing.length} entries replace installed mods`}:\n\n`
      + replacing.map((c) => `• ${c.dataset.replaces}`).join('\n')
      + '\n\nThe installed version is kept in ⧗ Versions. Continue?');
    if (!go) return;
  }
  const allowReplace = replacing.map((c) => c.dataset.candidateId);
  const btn = $('#btn-import-adopt');
  btn.disabled = true;
  try {
    const res = await call('adoptMods', ids, allowReplace);
    if (!res) return;
    state = res.state;
    render();
    $('#import-modal').classList.add('hidden');
    const ok = res.results.filter((r) => r.ok);
    const identified = ok.filter((r) => r.identified);
    toast(`Adopted ${ok.length} mod${ok.length === 1 ? '' : 's'}.${identified.length ? ` ${identified.length} identified on Nexus (updates now tracked).` : ''}`, 'info', 8000);
    for (const r of res.results.filter((x) => !x.ok)) toast(`${r.name}: ${r.error}`, 'error', 7000);
    const unlinked = ok.length - identified.length;
    if (unlinked > 0) toast(`${unlinked} adopted mod(s) have no update source — click their LOCAL badge to link one.`, 'info', 9000);
  } finally {
    btn.disabled = false;
  }
});

// ------------------------------------------------------------------ link update source

let linkTarget = null;
let linkSearchTimer = null;

async function openLinkModal(mod) {
  linkTarget = mod;
  $('#link-wizard-modal').classList.add('hidden'); // one dialog at a time
  $('#link-mod-name').textContent = `“${mod.name}”`;
  // Already linked? Show the current source with View / Unlink; the sections
  // below then act as "relink" (link-origin simply replaces the origin).
  const cur = $('#link-current');
  const o = mod.origin && mod.origin.type !== 'local' ? mod.origin : null;
  if (o) {
    $('#link-current-text').textContent = o.type === 'nexus'
      ? `◈ Nexus mod ${o.modId}${o.version ? ` · v${o.version}` : ''}`
      : `⎇ ${o.repo}${o.tag ? ` · ${o.tag}` : ''}`;
    cur.classList.remove('hidden');
  } else {
    cur.classList.add('hidden');
  }
  $('#link-nexus-search').value = '';
  $('#link-nexus-ref').value = '';
  $('#link-nexus-results').innerHTML = '';
  const sel = $('#link-github-repo');
  sel.innerHTML = '<option value="">— curated repos —</option>';
  $('#link-modal').classList.remove('hidden');
  try {
    const res = await window.zc.browseGithub({});
    if (res.ok) {
      for (const r of res.data.mods) {
        const opt = document.createElement('option');
        opt.value = r.fullName;
        opt.textContent = r.fullName;
        sel.appendChild(opt);
      }
    }
  } catch (_) {}
}

$('#link-nexus-search').addEventListener('input', () => {
  clearTimeout(linkSearchTimer);
  linkSearchTimer = setTimeout(async () => {
    const q = $('#link-nexus-search').value.trim();
    const box = $('#link-nexus-results');
    box.innerHTML = '';
    if (q.length < 2) return;
    const res = await window.zc.browseNexus({ query: q, sort: 'downloads', count: 5 });
    if (!res.ok) return;
    for (const m of res.data.mods) {
      const row = document.createElement('button');
      row.className = 'link-result';
      row.textContent = `${m.name} — ${m.author}${m.version ? ` · v${m.version}` : ''}`;
      row.addEventListener('click', () => doLink('nexus', String(m.modId)));
      box.appendChild(row);
    }
  }, 350);
});

async function doLink(type, ref) {
  if (!linkTarget) return;
  const res = await call('linkOrigin', linkTarget.id, type, ref);
  if (!res) return;
  state = res.state;
  render();
  $('#link-modal').classList.add('hidden');
  toast(`Linked to ${res.linked} — updates are now tracked.`);
}

// Current-source actions (linked mods only). View keeps Nexus in-app via the
// isolated panel; GitHub has no in-app viewer so it opens externally.
$('#btn-link-open').addEventListener('click', () => {
  const o = linkTarget && linkTarget.origin;
  if (!o || o.type === 'local') return;
  if (o.type === 'nexus') openNexusDownload(linkTarget.name, `https://www.nexusmods.com/starwarszerocompany/mods/${o.modId}`, { view: true });
  else call('openExternal', `https://github.com/${o.repo}`);
});

$('#btn-link-unlink').addEventListener('click', async () => {
  if (!linkTarget) return;
  const btn = $('#btn-link-unlink');
  btn.disabled = true;
  try {
    const res = await call('unlinkOrigin', linkTarget.id);
    if (!res) return;
    state = res.state;
    render();
    $('#link-modal').classList.add('hidden');
    toast(`“${linkTarget.name}” is now LOCAL — no update source${res.unlinked ? ` (was ${res.unlinked})` : ''}. Link it again any time from its badge.`, 'info', 7000);
  } finally {
    btn.disabled = false;
  }
});

$('#btn-link-nexus').addEventListener('click', () => {
  const ref = $('#link-nexus-ref').value.trim();
  if (!ref) { toast('Paste a Nexus mod URL or ID first.', 'warn'); return; }
  doLink('nexus', ref);
});
$('#btn-link-github').addEventListener('click', () => {
  const ref = $('#link-github-repo').value;
  if (!ref) { toast('Pick a curated repo first.', 'warn'); return; }
  doLink('github', ref);
});

// ------------------------------------------------------------------ FOMOD guided installer
// The installer script arrives as raw XML; it is parsed here (DOMParser), shown
// as the author's own steps, and only a source→destination copy list goes back.

const fomodQueue = [];
let fomodWiz = null; // active wizard state

function fomodParseFiles(el) {
  const out = [];
  for (const child of el.children) {
    const tag = child.tagName.toLowerCase();
    if (tag !== 'file' && tag !== 'folder') continue;
    out.push({
      source: child.getAttribute('source') || '',
      destination: child.getAttribute('destination'),
      priority: parseInt(child.getAttribute('priority') || '0', 10) || 0,
    });
  }
  return out;
}

function fomodParseDep(el) {
  const tag = el.tagName.toLowerCase();
  if (tag === 'dependencies' || tag === 'visible' || tag === 'moduledependencies') {
    const children = [...el.children].map(fomodParseDep).filter(Boolean);
    return { op: (el.getAttribute('operator') || 'And').toLowerCase(), children };
  }
  if (tag === 'flagdependency') {
    return { flag: el.getAttribute('flag') || '', value: el.getAttribute('value') || '' };
  }
  // File/game/tool version conditions have no meaning for Zero Company (no
  // plugin system) — reported and treated as unmet, mirroring what the page says.
  return { unsupported: tag };
}

function fomodEvalDep(dep, flags, warnings) {
  if (!dep) return true;
  if (dep.unsupported) {
    warnings.add(`Condition type "${dep.unsupported}" does not apply to Zero Company — treated as unmet.`);
    return false;
  }
  if (dep.children) {
    if (!dep.children.length) return true;
    return dep.op === 'or'
      ? dep.children.some((c) => fomodEvalDep(c, flags, warnings))
      : dep.children.every((c) => fomodEvalDep(c, flags, warnings));
  }
  return (flags.get(dep.flag) || '') === dep.value;
}

// Plugin type under current flags: Required | Recommended | Optional | NotUsable | CouldBeUsable
function fomodPluginType(plugin, flags, warnings) {
  const td = plugin.typeDescriptor;
  if (!td) return 'Optional';
  if (td.type) return td.type;
  for (const p of td.patterns || []) {
    if (fomodEvalDep(p.dep, flags, warnings)) return p.type;
  }
  return td.defaultType || 'Optional';
}

function fomodParseConfig(xmlText) {
  const doc = new DOMParser().parseFromString(xmlText, 'text/xml');
  if (doc.querySelector('parsererror')) throw new Error('The installer script is not valid XML.');
  const q = (root, sel) => root ? [...root.querySelectorAll(sel)] : [];
  const cfg = { moduleName: '', requiredFiles: [], steps: [], conditionalInstalls: [] };
  const nameEl = doc.querySelector('config > moduleName');
  cfg.moduleName = nameEl ? nameEl.textContent.trim() : '';

  const reqEl = doc.querySelector('config > requiredInstallFiles');
  if (reqEl) cfg.requiredFiles = fomodParseFiles(reqEl);

  for (const stepEl of q(doc, 'config > installSteps > installStep')) {
    const step = { name: stepEl.getAttribute('name') || '', visible: null, groups: [] };
    const visEl = stepEl.querySelector(':scope > visible');
    if (visEl) {
      // <visible> either wraps a <dependencies> block or holds conditions directly.
      const inner = visEl.querySelector(':scope > dependencies');
      step.visible = fomodParseDep(inner || visEl);
    }
    for (const groupEl of q(stepEl, ':scope > optionalFileGroups > group')) {
      const group = {
        name: groupEl.getAttribute('name') || '',
        type: groupEl.getAttribute('type') || 'SelectAny',
        plugins: [],
      };
      for (const plugEl of q(groupEl, ':scope > plugins > plugin')) {
        const imageEl = plugEl.querySelector(':scope > image');
        const plugin = {
          name: plugEl.getAttribute('name') || '',
          description: (plugEl.querySelector(':scope > description') || {}).textContent || '',
          image: imageEl ? imageEl.getAttribute('path') : null,
          files: [],
          conditionFlags: [],
          typeDescriptor: null,
        };
        const filesEl = plugEl.querySelector(':scope > files');
        if (filesEl) plugin.files = fomodParseFiles(filesEl);
        for (const flagEl of q(plugEl, ':scope > conditionFlags > flag')) {
          plugin.conditionFlags.push({ name: flagEl.getAttribute('name') || '', value: flagEl.textContent.trim() });
        }
        const tdEl = plugEl.querySelector(':scope > typeDescriptor');
        if (tdEl) {
          const typeEl = tdEl.querySelector(':scope > type');
          const depTypeEl = tdEl.querySelector(':scope > dependencyType');
          if (typeEl) plugin.typeDescriptor = { type: typeEl.getAttribute('name') || 'Optional' };
          else if (depTypeEl) {
            const dt = {
              defaultType: (depTypeEl.querySelector(':scope > defaultType') || { getAttribute: () => 'Optional' }).getAttribute('name') || 'Optional',
              patterns: [],
            };
            for (const patEl of q(depTypeEl, ':scope > patterns > pattern')) {
              const depEl = patEl.querySelector(':scope > dependencies');
              const tEl = patEl.querySelector(':scope > type');
              dt.patterns.push({
                dep: depEl ? fomodParseDep(depEl) : null,
                type: tEl ? (tEl.getAttribute('name') || 'Optional') : 'Optional',
              });
            }
            plugin.typeDescriptor = dt;
          }
        }
        group.plugins.push(plugin);
      }
      step.groups.push(group);
    }
    cfg.steps.push(step);
  }

  for (const patEl of q(doc, 'config > conditionalFileInstalls > patterns > pattern')) {
    const depEl = patEl.querySelector(':scope > dependencies');
    const filesEl = patEl.querySelector(':scope > files');
    cfg.conditionalInstalls.push({
      dep: depEl ? fomodParseDep(depEl) : null,
      files: filesEl ? fomodParseFiles(filesEl) : [],
    });
  }
  return cfg;
}

function processFomodQueue() {
  if (fomodWiz || !fomodQueue.length) return;
  const job = fomodQueue.shift();
  try {
    const cfg = fomodParseConfig(job.moduleXml);
    fomodWiz = {
      sessionId: job.sessionId,
      name: (job.info && job.info.name) || cfg.moduleName || job.name,
      cfg,
      answers: new Map(),   // stepIdx -> [Set(pluginIdx) per group]
      history: [],          // visited step indexes, in order
      warnings: new Set(),
      imageCache: new Map(),
    };
    const first = fomodNextStep(-1);
    if (first === -1) {
      // A script with no visible steps still installs its required files.
      fomodFinish();
      return;
    }
    fomodWiz.history.push(first);
    fomodRenderStep();
    $('#fomod-modal').classList.remove('hidden');
  } catch (err) {
    toast(`${job.source}: ${err.message} Falling back is not possible — install the archive folders manually.`, 'error', 9000);
    call('fomodCancel', job.sessionId);
    fomodWiz = null;
    processFomodQueue();
  }
}

// Flags produced by the selections on every step up to (not including) history position n.
function fomodFlagsUpTo(n) {
  const flags = new Map();
  for (let i = 0; i < n; i++) {
    const stepIdx = fomodWiz.history[i];
    const step = fomodWiz.cfg.steps[stepIdx];
    const sel = fomodWiz.answers.get(stepIdx);
    if (!sel) continue;
    step.groups.forEach((g, gi) => {
      for (const pi of sel[gi] || []) {
        for (const f of g.plugins[pi].conditionFlags) flags.set(f.name, f.value);
      }
    });
  }
  return flags;
}

function fomodNextStep(fromIdx) {
  const flags = fomodFlagsUpTo(fomodWiz ? fomodWiz.history.length : 0);
  for (let i = fromIdx + 1; i < fomodWiz.cfg.steps.length; i++) {
    if (fomodEvalDep(fomodWiz.cfg.steps[i].visible, flags, fomodWiz.warnings)) return i;
  }
  return -1;
}

function fomodShowDetail(plugin) {
  $('#fomod-detail-name').textContent = plugin ? plugin.name : '';
  $('#fomod-detail-desc').textContent = plugin ? (plugin.description || '').trim() : '';
  const imgBox = $('#fomod-detail-image');
  if (!plugin || !plugin.image) { imgBox.classList.add('hidden'); return; }
  const key = plugin.image;
  const cached = fomodWiz.imageCache.get(key);
  if (cached !== undefined) {
    if (cached) { $('#fomod-image').src = cached; imgBox.classList.remove('hidden'); }
    else imgBox.classList.add('hidden');
    return;
  }
  imgBox.classList.add('hidden');
  window.zc.fomodImage(fomodWiz.sessionId, key).then((res) => {
    const dataUrl = res.ok ? res.data : null;
    fomodWiz.imageCache.set(key, dataUrl);
    // Only show if this plugin is still the one under the cursor/selection.
    if (dataUrl && $('#fomod-detail-name').textContent === plugin.name) {
      $('#fomod-image').src = dataUrl;
      imgBox.classList.remove('hidden');
    }
  });
}

function fomodRenderStep() {
  const stepIdx = fomodWiz.history[fomodWiz.history.length - 1];
  const step = fomodWiz.cfg.steps[stepIdx];
  const flags = fomodFlagsUpTo(fomodWiz.history.length - 1);
  $('#fomod-title').textContent = `GUIDED INSTALL — ${fomodWiz.name.toUpperCase()}`;
  $('#fomod-stepname').textContent = step.name || `Step ${fomodWiz.history.length}`;
  $('#fomod-progress').textContent = `step ${fomodWiz.history.length}`;
  $('#btn-fomod-back').disabled = fomodWiz.history.length < 2;
  fomodShowDetail(null);

  // Restore this step's selections if the user has been here before; otherwise defaults.
  let saved = fomodWiz.answers.get(stepIdx);
  if (!saved) {
    saved = step.groups.map((g) => {
      const sel = new Set();
      const types = g.plugins.map((p) => fomodPluginType(p, flags, fomodWiz.warnings));
      if (g.type === 'SelectAll') {
        g.plugins.forEach((_, i) => sel.add(i));
      } else {
        types.forEach((t, i) => { if (t === 'Required' || t === 'Recommended') sel.add(i); });
        if ((g.type === 'SelectExactlyOne') && !sel.size) {
          const firstUsable = types.findIndex((t) => t !== 'NotUsable');
          if (firstUsable !== -1) sel.add(firstUsable);
        }
        if (g.type === 'SelectExactlyOne' || g.type === 'SelectAtMostOne') {
          // Radio semantics — keep only the first default.
          const first = [...sel][0];
          sel.clear();
          if (first !== undefined) sel.add(first);
        }
      }
      return sel;
    });
    fomodWiz.answers.set(stepIdx, saved);
  }

  const box = $('#fomod-groups');
  box.innerHTML = '';
  const TYPE_HINT = {
    SelectExactlyOne: 'choose one',
    SelectAtMostOne: 'choose one or none',
    SelectAtLeastOne: 'choose at least one',
    SelectAll: 'all required',
    SelectAny: 'choose any',
  };
  step.groups.forEach((g, gi) => {
    const wrap = document.createElement('div');
    wrap.className = 'fomod-group';
    const title = document.createElement('div');
    title.className = 'fomod-group-title';
    title.textContent = g.name;
    const hint = document.createElement('span');
    hint.className = 'fomod-group-hint dim';
    hint.textContent = ` — ${TYPE_HINT[g.type] || g.type}`;
    title.appendChild(hint);
    wrap.appendChild(title);

    const radio = g.type === 'SelectExactlyOne' || g.type === 'SelectAtMostOne';
    g.plugins.forEach((p, pi) => {
      const type = fomodPluginType(p, flags, fomodWiz.warnings);
      const row = document.createElement('label');
      row.className = 'fomod-option';
      const input = document.createElement('input');
      input.type = radio ? 'radio' : 'checkbox';
      if (radio) input.name = `fomod-g${gi}`;
      input.checked = saved[gi].has(pi);
      const locked = type === 'Required' || type === 'NotUsable' || g.type === 'SelectAll';
      input.disabled = locked;
      if (type === 'NotUsable') {
        row.classList.add('notusable');
        row.title = 'Unavailable — a condition this option needs is not met.';
        input.checked = false;
        saved[gi].delete(pi);
      }
      input.addEventListener('change', () => {
        if (radio) {
          saved[gi].clear();
          if (input.checked) saved[gi].add(pi);
          // Uncheck siblings visually (radio handles it, sets need syncing).
        } else if (input.checked) saved[gi].add(pi);
        else saved[gi].delete(pi);
        fomodShowDetail(p);
        // A changed answer can hide or reveal later steps — refresh the button.
        const last = fomodNextStep(stepIdx) === -1;
        $('#btn-fomod-next').textContent = last ? '⊕ Install' : 'Next →';
      });
      row.addEventListener('mouseenter', () => fomodShowDetail(p));
      const nameSpan = document.createElement('span');
      nameSpan.className = 'fomod-option-name';
      nameSpan.textContent = p.name;
      const typeTag = document.createElement('span');
      typeTag.className = `fomod-option-type t-${type.toLowerCase()}`;
      typeTag.textContent = type === 'Optional' ? '' : type.toUpperCase();
      row.append(input, nameSpan, typeTag);
      wrap.appendChild(row);
    });
    box.appendChild(wrap);
  });

  const warnBox = $('#fomod-warnings');
  if (fomodWiz.warnings.size) {
    warnBox.textContent = [...fomodWiz.warnings].join(' ');
    warnBox.classList.remove('hidden');
  } else {
    warnBox.classList.add('hidden');
  }

  const isLast = fomodNextStep(stepIdx) === -1;
  $('#btn-fomod-next').textContent = isLast ? '⊕ Install' : 'Next →';

  // Open with the first selected (or first) option's description showing,
  // instead of an empty pane waiting for a hover.
  const firstGroup = step.groups[0];
  if (firstGroup && firstGroup.plugins.length) {
    const sel = [...(saved[0] || [])][0];
    fomodShowDetail(firstGroup.plugins[sel !== undefined ? sel : 0]);
  }
}

function fomodValidateStep() {
  const stepIdx = fomodWiz.history[fomodWiz.history.length - 1];
  const step = fomodWiz.cfg.steps[stepIdx];
  const saved = fomodWiz.answers.get(stepIdx);
  for (let gi = 0; gi < step.groups.length; gi++) {
    const g = step.groups[gi];
    const n = saved[gi].size;
    if (g.type === 'SelectExactlyOne' && n !== 1) return `“${g.name}”: choose exactly one option.`;
    if (g.type === 'SelectAtMostOne' && n > 1) return `“${g.name}”: choose at most one option.`;
    if (g.type === 'SelectAtLeastOne' && n < 1) return `“${g.name}”: choose at least one option.`;
  }
  return null;
}

async function fomodFinish() {
  const files = [...fomodWiz.cfg.requiredFiles];
  for (const stepIdx of fomodWiz.history) {
    const step = fomodWiz.cfg.steps[stepIdx];
    const saved = fomodWiz.answers.get(stepIdx);
    if (!saved) continue;
    step.groups.forEach((g, gi) => {
      for (const pi of saved[gi] || []) files.push(...g.plugins[pi].files);
    });
  }
  const finalFlags = fomodFlagsUpTo(fomodWiz.history.length);
  for (const ci of fomodWiz.cfg.conditionalInstalls) {
    if (fomodEvalDep(ci.dep, finalFlags, fomodWiz.warnings)) files.push(...ci.files);
  }
  // Priority order: low first, so higher-priority copies land last and win.
  files.sort((a, b) => a.priority - b.priority);
  const selections = files.map((f) => ({ source: f.source, destination: f.destination }));
  const sessionId = fomodWiz.sessionId;
  const name = fomodWiz.name;
  $('#fomod-modal').classList.add('hidden');
  fomodWiz = null;
  const res = await call('fomodComplete', sessionId, selections);
  if (res) {
    state = res.state;
    pendingOrder = null;
    render();
    toast(`Installed “${res.name}” (${TYPE_LABEL[res.modType] || res.modType}) via guided install.`);
    for (const w of res.warnings || []) toast(`${res.name}: ${w}`, 'warn', 6000);
  } else {
    toast(`Guided install of “${name}” failed — nothing was deployed.`, 'error', 8000);
  }
  processFomodQueue();
}

$('#btn-fomod-next').addEventListener('click', () => {
  if (!fomodWiz) return;
  const problem = fomodValidateStep();
  if (problem) { toast(problem, 'warn', 6000); return; }
  const current = fomodWiz.history[fomodWiz.history.length - 1];
  const next = fomodNextStep(current);
  if (next === -1) { fomodFinish(); return; }
  fomodWiz.history.push(next);
  fomodRenderStep();
});

$('#btn-fomod-back').addEventListener('click', () => {
  if (!fomodWiz || fomodWiz.history.length < 2) return;
  // Back takes the newest answer away along with everything it decided; the
  // step returned to keeps its selections exactly as left.
  fomodWiz.history.pop();
  fomodRenderStep();
});

$('#btn-fomod-cancel').addEventListener('click', () => {
  if (!fomodWiz) return;
  const sessionId = fomodWiz.sessionId;
  $('#fomod-modal').classList.add('hidden');
  fomodWiz = null;
  call('fomodCancel', sessionId);
  toast('Guided install canceled — nothing was installed.');
  processFomodQueue();
});

// ------------------------------------------------------------------ push events (nxm installs, download progress)

let launcherUpdateUrl = null;
function showLauncherBanner(info) {
  launcherUpdateUrl = info.url;
  $('#launcher-banner-text').textContent =
    `Launcher update available — v${info.latest} (you have v${info.current})${info.notes ? `: ${info.notes}` : ''}`;
  $('#launcher-banner').classList.remove('hidden');
}
$('#launcher-banner-get').addEventListener('click', () => {
  if (launcherUpdateUrl) call('openExternal', launcherUpdateUrl);
});
$('#launcher-banner-dismiss').addEventListener('click', () => $('#launcher-banner').classList.add('hidden'));

window.zc.onEvent((payload) => {
  if (payload.type === 'sdk-update') {
    // The hourly background check finished. A state, never a toast.
    if (sdkLink.status) sdkLink.status.update = payload.info;
    sdkUpdateRender(payload.info);
    return;
  }
  if (payload.type === 'sdk-links') {
    // The asset file's `sdk` block landed (startup, or the hourly re-check).
    // The pitch repaints where-to-get-it without a restart.
    sdkLink.links = payload.links || { sdk: null, source: 'none' };
    if (sdkLink.status) sdkLink.status.links = sdkLink.links;
    sdkLinkRender();
    return;
  }
  if (payload.type === 'sdk-link-remeasure') {
    // The window changed size; the hosted SDK view needs the new rect.
    sdkLinkSync();
    return;
  }
  if (payload.type === 'launcher-update') {
    showLauncherBanner(payload.info);
    return;
  }
  if (payload.type === 'fomod-pending') {
    // A Nexus/GitHub download turned out to be a guided installer.
    fomodQueue.push(payload.job);
    processFomodQueue();
    return;
  }
  if (payload.type === 'first-scan') {
    pendingFirstScan = true;
    if ($('#setup-modal').classList.contains('hidden')) maybeRunFirstScan();
    return;
  }
  if (payload.type === 'zcsdk-heal-ask') {
    // Self-heal found the runtime the installed SDK mods need missing or
    // incomplete, and putting it back means a download: ask first.
    const n = payload.dependents || 0;
    const what = payload.sigsMissing ? 'missing its UE4SS signature files'
      : (/incomplete/i.test(payload.reason || '') ? 'incomplete' : 'missing or switched off');
    const go = window.confirm(
      `The ZCSDK Runtime is ${what}, `
      + `and ${n} installed SDK mod${n === 1 ? '' : 's'} need${n === 1 ? 's' : ''} it.\n\n`
      + `Download and install ZCSDK Runtime ${payload.version || ''} from GitHub now?`);
    if (go) installZcsdkRuntime().finally(() => progressToastIdle());
    else toast('The ZCSDK Runtime is not in place — install it from Settings → ZCSDK Runtime.', 'warn', 9000);
    return;
  }
  if (payload.type === 'toast') {
    toast(payload.message, payload.kind || 'info', 7000);
    if (payload.kind === 'error') nexusDlError();
  } else if (payload.type === 'state') {
    state = payload.state;
    pendingOrder = null;
    pendingUe4ssOrder = null;
    render();
    // A state refresh after download progress means the embedded install finished.
    nexusDlMaybeComplete();
  } else if (payload.type === 'progress') {
    // The strips repaint on the next frame (renderDownloads).
    noteDownload(payload);
    inlineProgressUpdate(payload); // and the button that started it
  } else if (payload.type === 'nxm-received') {
    clearNexusPending(`${payload.modId}:${payload.fileId}`);
    clearNexusPending(`${payload.modId}:*`);
  }
});

// ------------------------------------------------------------------ first-run setup assistant

function refreshSetupModal() {
  if (!state) return;
  const det = state.detection || {};
  $('#setup-game-status').textContent = det.found ? '✔ DETECTED' : '⚠ NOT FOUND';
  $('#setup-game-status').className = `setup-status ${det.found ? 'good' : 'warn'}`;
  $('#setup-game-note').textContent = det.found
    ? `Found the ${{ steam: 'Steam', ea: 'EA App', manual: 'manually installed' }[det.launcher] || ''} edition${det.buildId ? ` (build ${det.buildId})` : ''} — nothing to do here.`
    : 'The game was not auto-detected. Set the game folder in Settings → Paths after finishing setup.';
  const signedIn = state.nexus && state.nexus.signedIn;
  $('#setup-signin-status').textContent = signedIn ? '✔ SIGNED IN' : '· NEEDED';
  $('#setup-signin-status').className = `setup-status ${signedIn ? 'good' : ''}`;
  $('#btn-setup-signin').disabled = !!signedIn;
  $('#btn-setup-signin').textContent = signedIn
    ? `✔ Signed in as ${(state.nexus.user && state.nexus.user.name) || 'your Nexus account'}`
    : 'Sign in with Nexus Mods';
  const nxm = state.nexus && state.nexus.nxmRegistered;
  $('#setup-nxm-status').textContent = nxm ? '✔ REGISTERED' : '· NEEDED';
  $('#setup-nxm-status').className = `setup-status ${nxm ? 'good' : ''}`;
  $('#btn-setup-nxm').disabled = !!nxm;
  $('#btn-setup-nxm').textContent = nxm ? '✔ One-click downloads active' : 'Register nxm:// handler';
}

function openSetupModal() {
  refreshSetupModal();
  $('#setup-modal').classList.remove('hidden');
}

async function closeSetupModal(finished) {
  $('#setup-modal').classList.add('hidden');
  const data = await call('saveSettings', { onboarded: true });
  if (data) { state = data; render(); }
  maybeRunFirstScan();
  if (!finished) {
    toast('Setup skipped — the Nexus sign-in and one-click downloads live in Settings whenever you need them.', 'info', 8000);
  } else {
    const ready = state.nexus && state.nexus.signedIn && state.nexus.nxmRegistered;
    toast(ready
      ? 'Mission-ready: press “Mod Manager Download” on any Nexus mod and it installs here.'
      : 'Setup saved — anything you left out is waiting in Settings.', 'info', 8000);
  }
}

$('#btn-setup-signin').addEventListener('click', (e) => runNexusSignIn(e.currentTarget, refreshSetupModal));

$('#btn-setup-nxm').addEventListener('click', async () => {
  const data = await call('registerNxm');
  if (data) {
    state = data;
    render();
    refreshSetupModal();
    toast('nxm:// links now open in Mod Command.');
  }
});

$('#btn-setup-finish').addEventListener('click', () => closeSetupModal(true));
$('#btn-setup-skip').addEventListener('click', () => closeSetupModal(false));
$('#btn-rerun-setup').addEventListener('click', () => openSetupModal());

// ------------------------------------------------------------------ boot

refreshState().then(() => {
  runDiagnostics();
  if (!state) return;
  const ready = state.nexus && state.nexus.signedIn && state.nexus.nxmRegistered;
  if (!state.settings.onboarded) {
    if (ready) {
      // Existing install that's already fully configured — mark and move on.
      call('saveSettings', { onboarded: true }).then((d) => { if (d) state = d; });
    } else {
      openSetupModal();
    }
  }
});

/* =======================================================================
   SDK LINK — the host half, and all of it.

   Mod Command has no Forge panel. When an SDK is linked, lib/sdk-link.js
   parks a WebContentsView running the SDK'S OWN page over #content, and
   everything inside that view (doctor, templates, scaffolding, CHECK,
   BUILD, DEPLOY, the console) belongs to the SDK. This block only:

     • measures #content and tells main where to put the view
     • shows the view on the Forge nav item and hides it on every other
     • renders the ◆ SDK Settings card (link / detect / unlink / errors)
     • dims or lights the ◆ Forge nav item with the link

   Every failure is a sentence on the Settings card. Nothing here can stop
   the rest of the app rendering.
   ======================================================================= */

// Where to get the SDK is NOT written here, and it is not written in the main
// process either: the operator publishes it in the asset repo's
// launcher-version.json and it arrives on status().links as
// { sdk: { url, updateUrl } | null, source }. No url = no button.
const sdkLink = { status: null, links: { sdk: null, source: 'none' }, update: null };

// The Get control's label is written from where the url ACTUALLY points, never
// from a constant or from anything the file claims — so it cannot say Nexus and
// open GitHub. Main only passes a url on here if it can open it, and the
// pattern below is lib/external-url.js's own list cut down to those two sites,
// so a label is never written for a url that could not open. Anything else:
// no claim at all, just the external-link arrow.
function sdkGetLabels(url) {
  const site = /^https:\/\/(?:www\.|next\.)?(nexusmods\.com|github\.com)\//.exec(String(url || ''));
  const where = !site ? '' : site[1] === 'nexusmods.com' ? ' on Nexus' : ' on GitHub';
  return {
    button: `⇓ Get the Zero Company Mod SDK${where || ' ↗'}`,
    link: `Get the Zero Company Mod SDK${where} ↗`,
  };
}

// The hosted view covers the whole content area, padding included: the SDK's
// own page brings its own gutter (its embedded stylesheet trims it), so the
// host must not pay for it twice.
function sdkLinkBounds() {
  const r = $('#content').getBoundingClientRect();
  return {
    x: Math.round(r.left), y: Math.round(r.top),
    width: Math.round(r.width), height: Math.round(r.height),
  };
}

// The hosted view is shown ONLY when an SDK is linked AND the Forge view is
// the open one. Unlinked, the same nav item shows the pitch instead, which is
// ordinary host markup and needs no view at all.
function sdkLinkVisible() {
  return !!(sdkLink.status && sdkLink.status.linked)
    && !!document.querySelector('#view-forge.active');
}

// One call does both jobs — show/hide and re-measure — because the answer to
// "where" is only meaningful together with "whether".
function sdkLinkSync() {
  if (!window.zc.sdkLink) return;
  const visible = sdkLinkVisible();
  window.zc.sdkLink.view({ visible, bounds: visible ? sdkLinkBounds() : null }).catch(() => {});
}

function sdkLinkRender() {
  const s = sdkLink.status || { linked: false, sdkPath: null, error: null };
  sdkLink.links = s.links || sdkLink.links || { sdk: null, source: 'none' };

  // The nav item is ALWAYS there; without an SDK it is dimmed and lands on
  // the pitch. Discoverability is the whole point: a modder who has never
  // heard of the SDK has to be able to find out it exists.
  $('#nav-forge').classList.toggle('dim', !s.linked);
  $('#forge-pitch').classList.toggle('hidden', !!s.linked);
  $('#forge-fallback').classList.toggle('hidden', !s.linked);
  // ONE Get button on the pitch, ONE Get link on the card, both the published
  // url. Nothing published yet and nothing cached: no button, one dim line —
  // "Point Mod Command at an installed SDK" stays, because that path needs no
  // network at all.
  const getUrl = (sdkLink.links.sdk && sdkLink.links.sdk.url) || null;
  const labels = getUrl ? sdkGetLabels(getUrl) : null;
  $('#btn-pitch-get').classList.toggle('hidden', !getUrl);
  $('#pitch-get-none').classList.toggle('hidden', !!getUrl);
  $('#link-sdk-get').classList.toggle('hidden', !getUrl);
  if (labels) {
    $('#btn-pitch-get').textContent = labels.button;
    $('#link-sdk-get').textContent = labels.link;
  }
  $('#set-sdk-update-row').classList.toggle('hidden', !s.linked);
  $('#set-sdk-paths-row').classList.toggle('hidden', !s.linked);

  const pathEl = $('#set-sdk-path');
  const noteEl = $('#set-sdk-note');
  const helpEl = $('#set-sdk-help');
  $('#btn-goto-forge').classList.toggle('hidden', !s.linked);
  $('#btn-unlink-sdk').classList.toggle('hidden', !s.sdkPath);
  helpEl.classList.toggle('hidden', !!s.linked);

  $('#link-sdk-whatsnew').classList.toggle('hidden', !(s.linked && s.hasChangelog));
  if (s.linked) {
    pathEl.textContent = s.sdkPath;
    pathEl.className = 'setting-value mono';
    sdkNoteRender();
  } else if (s.error) {
    pathEl.textContent = s.sdkPath || 'No SDK linked';
    pathEl.className = 'setting-value mono';
    noteEl.textContent = s.error;
    noteEl.className = 'setting-value bad';
  } else {
    pathEl.textContent = 'No SDK linked';
    pathEl.className = 'setting-value mono dim';
    noteEl.textContent = 'No SDK linked — install the Zero Company Mod SDK and point here.';
    noteEl.className = 'setting-value dim';
  }

  $('#forge-fallback-text').textContent = s.linked
    ? 'Starting the Mod SDK…'
    : (s.error || 'No SDK linked.');
  sdkUpdateRender(s.linked ? s.update : null);
  sdkLinkSync();
}

// The linked card's one-line identity: the INSTALLED SDK (tools/version.json,
// from status().installed, falling back to the update answer's `installed`)
// with its public name when the update answer knows it, then the workbench
// manifest's own sdkUiVersion (display only — it is not the SDK's version and
// can lag it), the contract and the Mod Command floor.
//   current  -> "1.29.6 (public 1.0.3)"
//   update   -> "1.29.6 (newest public 1.0.4)"
function sdkVersionLabel(s, info) {
  const installed = (s && s.installed) || (info && info.installed) || null;
  if (!installed) return '(version unknown)';
  let pub = '';
  if (info && info.publicVersion && (!info.installed || info.installed === installed)) {
    if (info.state === 'current') pub = ` (public ${info.publicVersion})`;
    else if (info.state === 'update') pub = ` (newest public ${info.publicVersion})`;
  }
  return `${installed}${pub}`;
}

function sdkNoteRender() {
  const s = sdkLink.status;
  if (!s || !s.linked) return;
  const m = s.manifest || {};
  const info = sdkLink.update || s.update || null;
  const cli = s.cliPath && s.cliPath !== s.sdkPath ? ` · CLI runs against ${s.cliPath}` : '';
  const noteEl = $('#set-sdk-note');
  noteEl.textContent = `${m.name || 'Mod SDK'} ${sdkVersionLabel(s, info)} · workbench UI ${m.sdkUiVersion || 'dev'} · UI contract ${m.contract} · needs Mod Command ${m.minModCommand}+ (this is ${s.hostVersion})${cli}`;
  noteEl.className = 'setting-value dim';
}

// ---- the SDK's own update file ----------------------------------------
// Four states and only one of them is loud. `unknown` covers offline and
// not-yet-published alike and NEVER becomes a toast — same rule as the
// launcher's own check, which simply shows no banner when it cannot reach
// GitHub.
let sdkUpdateUrl = null;

function sdkUpdateRender(info) {
  const line = $('#set-sdk-update');
  const get = $('#btn-sdk-update-get');
  const badge = $('#nav-forge-badge');
  if (!line) return;
  sdkLink.update = info || null;
  sdkNoteRender();
  sdkUpdateUrl = (info && info.url) || null;
  const installed = (info && info.installed) || 'unknown';
  let cls = 'dim';
  let msg = '—';
  if (info && info.state === 'unsupported') {
    msg = 'This SDK does not publish an update file.';
  } else if (info && info.state === 'update') {
    cls = 'warn';
    const name = info.publicVersion ? `${info.publicVersion} (sdk ${info.latest})` : info.latest;
    // Label from where the url ACTUALLY points, not from `preferred`: a file
    // that prefers Nexus but only carries a GitHub url must not say Nexus.
    const where = (info.urlSource || info.preferred) === 'github' ? 'GitHub' : 'Nexus';
    msg = `SDK update available: ${name} — Get it on ${where}. You have ${installed}.${info.notes ? ` ${info.notes}` : ''}`;
  } else if (info && info.state === 'current') {
    msg = `SDK ${installed} — up to date${info.publicVersion ? ` (public ${info.publicVersion})` : ''}.`;
  } else if (info) {
    msg = `SDK ${installed} — update state unknown (the update file could not be read).`;
  }
  line.textContent = msg;
  line.className = `setting-value ${cls}`;
  const showGet = !!(info && info.state === 'update' && sdkUpdateUrl);
  get.classList.toggle('hidden', !showGet);
  if (showGet) get.textContent = `Get it on ${(info.urlSource || info.preferred) === 'github' ? 'GitHub' : 'Nexus'} ↗`;
  badge.textContent = info && info.state === 'update' ? '⇧' : '';
}

async function sdkCheckUpdate(force) {
  if (!window.zc.sdkLink) return;
  if (force) { $('#set-sdk-update').textContent = 'Checking…'; $('#set-sdk-update').className = 'setting-value dim'; }
  const res = await window.zc.sdkLink.checkUpdate({ force: !!force });
  sdkUpdateRender(res && res.ok ? res.data : null);
}

async function sdkLinkCall(fn) {
  if (!window.zc.sdkLink) return null;
  const res = await window.zc.sdkLink[fn]();
  if (!res || !res.ok) { toast((res && res.error) || `${fn} failed`, 'error', 6000); return null; }
  sdkLink.status = res.data;
  sdkLinkRender();
  return res.data;
}

// The view floats above the page, so it must be hidden the instant the user
// leaves the Forge — this runs AFTER the nav handler at the top of the file,
// so the `active` classes are already correct.
$$('.nav-item').forEach((btn) => btn.addEventListener('click', sdkLinkSync));
window.addEventListener('resize', sdkLinkSync);

$('#btn-browse-sdk-settings').addEventListener('click', async () => {
  const d = await sdkLinkCall('browse');
  if (d && d.linked) toast(`Linked ${d.manifest.name} ${d.manifest.sdkUiVersion}.`, 'success');
  else if (d && d.error) toast(d.error, 'error', 7000);
});

$('#btn-detect-sdk').addEventListener('click', async () => {
  const d = await sdkLinkCall('detect');
  if (d && d.linked) toast(`Found the SDK at ${d.sdkPath}.`, 'success', 6000);
  else if (d) toast(d.error || 'No SDK found.', 'error', 7000);
});

$('#btn-unlink-sdk').addEventListener('click', async () => {
  const d = await sdkLinkCall('unlink');
  if (d) toast('SDK unlinked.', 'info');
});

$('#btn-goto-forge').addEventListener('click', () => $('.nav-item[data-view="forge"]').click());

// "Paths & dependencies…": the SDK's own paths live in the hosted page's
// Settings, so switch to the Forge view (which shows the view) and ask the
// page to open them — { type: 'open-settings' } on the SDK's event channel.
async function sdkOpenSettings(key) {
  if (!window.zc.sdkLink || !(sdkLink.status && sdkLink.status.linked)) return null;
  $('.nav-item[data-view="forge"]').click();
  const res = await window.zc.sdkLink.openSettings(key ? { key } : {}).catch(() => null);
  return res && res.ok ? res.data : null;
}
$('#btn-sdk-open-settings').addEventListener('click', () => sdkOpenSettings());

function sdkGetOpen() {
  const url = sdkLink.links.sdk && sdkLink.links.sdk.url;
  if (url) call('openExternal', url);
}

$('#link-sdk-get').addEventListener('click', (e) => { e.preventDefault(); sdkGetOpen(); });

// "What's new in the SDK": the linked SDK's own docs/CHANGELOG.md, through the
// host's openPath (main resolves the path inside the linked tree).
$('#link-sdk-whatsnew').addEventListener('click', async (e) => {
  e.preventDefault();
  if (!window.zc.sdkLink || !window.zc.sdkLink.openChangelog) return;
  const res = await window.zc.sdkLink.openChangelog().catch(() => null);
  const d = res && res.ok ? res.data : null;
  if (!d || !d.opened) toast((d && d.error) || (res && res.error) || 'Could not open the SDK changelog.', 'error', 6000);
});

// ---- the Get-the-SDK view's two buttons ----
$('#btn-pitch-get').addEventListener('click', sdkGetOpen);
$('#btn-pitch-point').addEventListener('click', () => {
  $('.nav-item[data-view="settings"]').click();
  $('#set-sdk-path').scrollIntoView({ block: 'center', behavior: 'smooth' });
  $('#btn-detect-sdk').focus();
});

$('#btn-sdk-update-check').addEventListener('click', () => sdkCheckUpdate(true));
$('#btn-sdk-update-get').addEventListener('click', () => { if (sdkUpdateUrl) call('openExternal', sdkUpdateUrl); });

// Ask once at startup. main.js only tries to link on this first call, so a
// broken SDK folder costs the window nothing.
sdkLinkCall('status').then((s) => { if (s && s.linked) sdkCheckUpdate(false); });
// Reachable for the verification harness.
window.sdkLinkState = sdkLink;
window.sdkLinkRefresh = () => sdkLinkCall('status');
window.sdkCheckUpdate = sdkCheckUpdate;
