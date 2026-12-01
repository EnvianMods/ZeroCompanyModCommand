'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

// ------------------------------------------------- runtime integrity check
// The portable exe unpacks the whole Electron runtime into
// %TEMP%\ZeroCompanyModCommand (see package.json build.portable.unpackDirName)
// and runs it from there. Antivirus products have been seen quarantining files
// straight out of that folder — ffmpeg.dll most often — which leaves the app
// dead at launch or silently broken. Check the runtime DLLs before anything
// else runs so the user gets an explanation and a folder to whitelist instead
// of a bare Windows error box.
//
// LIMITATION: ffmpeg.dll is imported by the Electron executable itself, so when
// THAT is the quarantined file Windows fails the launch before any JavaScript
// runs and this check never executes. It catches the lazily loaded graphics
// DLLs (and reports ffmpeg.dll too, for the cases where we do get to run).
// The DLLs the Electron runtime ships next to the exe. Electron 44 links ANGLE
// into the exe, so libEGL.dll / libGLESv2.dll no longer exist — listing them
// would make every packaged launch report them "missing".
const RUNTIME_DLLS = ['ffmpeg.dll', 'd3dcompiler_47.dll', 'dxcompiler.dll', 'dxil.dll', 'vk_swiftshader.dll', 'vulkan-1.dll'];

function checkRuntimeFiles() {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  const dir = path.dirname(process.execPath);
  let missing = [];
  try {
    missing = RUNTIME_DLLS.filter((name) => !fs.existsSync(path.join(dir, name)));
  } catch {
    return; // never let the check itself stop the app
  }
  if (missing.length === 0) return;
  const message = [
    'Part of the app runtime is missing from the folder it was unpacked into:',
    '',
    dir,
    '',
    'Missing: ' + missing.join(', '),
    '',
    'This is almost always antivirus: the portable exe unpacks itself into that',
    'folder on every launch, and the security software quarantined the file(s)',
    'again right after they were written. Reinstalling or re-downloading will',
    'not help on its own.',
    '',
    'To fix it:',
    '  1. Restore the listed file(s) from your antivirus quarantine, and',
    '  2. Add the folder above to your antivirus exclusions (it keeps the same',
    '     name every launch, so one exclusion is enough), then',
    '  3. Run Zero Company Mod Command again.',
  ].join('\n');
  try {
    dialog.showErrorBox('Zero Company Mod Command — runtime files missing', message);
  } catch {
    // showErrorBox can throw on a headless/broken session; exiting is still right
  }
  app.exit(1);
}
checkRuntimeFiles();

const { Store, SECRET_SETTINGS } = require('./lib/store');
const themes = require('./lib/themes');
const steam = require('./lib/steam');
const { ModEngine, GAME_UNKNOWN_MESSAGE, isZcsdkRuntimeRecord, compareVersions, addonKeyOf, MODS_REL, LOGIC_MODS_REL, WIN64_REL, UE4SS_MODS_REL, GAME_MODS_REL } = require('./lib/mods');
const { findSevenZip, bundledSevenZip } = require('./lib/archive');
const nexus = require('./lib/nexus');
const nexusHttp = require('./lib/nexus-http');
const nexusBrowser = require('./lib/nexus-browser');
const webDownloads = require('./lib/web-downloads');
// Before 'ready': every renderer, cross-site iframe (Cloudflare's challenge
// frame in the Nexus panel) and worker gets the same identified user agent the
// persist:nexus session gets below. Without it those surfaces use Electron's
// default UA and one Cloudflare check sees two identities.
try { app.userAgentFallback = nexusHttp.identifiedUserAgent(app.userAgentFallback); } catch (_) {}
const oauth = require('./lib/nexus-oauth');
const ue4ssDl = require('./lib/ue4ss');
const zcsdkRt = require('./lib/zcsdk');
const retocDl = require('./lib/retoc');
const configs = require('./lib/configs');
const { getPromotedAuthors } = require('./lib/featured');
const github = require('./lib/github');
const ea = require('./lib/ea');
const { checkLauncherUpdate, cachedInfo: cachedLauncherInfo, parseSdkBlock } = require('./lib/launcher-update');
const { isAllowedExternalUrl, isNexusPageUrl, isWebUrl } = require('./lib/external-url');
const { log, logText } = require('./lib/log');
const { redactSecrets, registerSecret, registerAccountName } = require('./lib/redact');
const report = require('./lib/report');
const nexusPanel = require('./lib/nexus-panel');
// SDK LINK: Mod Command hosts the Zero Company Mod SDK's OWN UI when one is
// installed. It carries no copy of that UI — see lib/sdk-link.js and
// docs/SDK_LINK.md.
const sdkLink = require('./lib/sdk-link');
const { configureWebPermissions, lockWebContentsDevices } = require('./lib/web-permissions');

// App data (settings, staging, indexes) lives in the OS per-user app-data
// folder — %APPDATA%\ZeroCompanyModCommand on Windows — never beside the exe.
// (The mod ARCHIVE is separate: it lives in the game folder, see below.)
// Running from source keeps using ./data so a dev checkout stays self-contained.
const APPDATA_DIR_NAME = 'ZeroCompanyModCommand';

function resolveDataDir() {
  if (process.env.ZC_DATA_DIR) return process.env.ZC_DATA_DIR; // test harness override
  if (!app.isPackaged && !process.env.PORTABLE_EXECUTABLE_DIR) return path.join(__dirname, 'data');
  const dir = path.join(app.getPath('appData'), APPDATA_DIR_NAME);
  // A pre-1.9.0 data folder (next to the portable exe, or under userData) is
  // moved into place once — copied, verified, then renamed aside as a backup.
  const { migrateLegacyDataDir } = require('./lib/storage');
  const legacy = [
    process.env.PORTABLE_EXECUTABLE_DIR && path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'ZeroCompanyModCommand-data'),
    path.join(app.getPath('userData'), 'data'),
  ].filter(Boolean);
  for (const old of legacy) if (migrateLegacyDataDir(old, dir)) break;
  return dir;
}

const store = new Store(resolveDataDir());
const engine = new ModEngine(store);
// ZCSDK Runtime integrity: once a latest.json with a SHA-256 was seen,
// hashless entries are refused from then on (anti-downgrade).
zcsdkRt.configure({
  hashSeen: !!store.settings.zcsdkHashSeen,
  onHashSeen: () => { store.settings.zcsdkHashSeen = true; try { store.save(); } catch (_) {} },
  warn: (m) => log('warn', m),
});
// Records written before v1.9.20 get their UE4SS deploy folder recorded (the
// folder they are in now — nothing moves). fullState() repeats it for
// records an archive restore brings back later.
try { engine.migrateUe4ssFolders(); } catch (e) { log('warn', `UE4SS folder migration: ${e.message}`); }
let win = null;

// Is Star Wars Zero Company running from the configured game folder? Asked
// before every change that takes files out of the game or puts them back.
// Answers 'running' | 'not-running' | 'unknown' (lib/steam.js
// gameRunningState, cached there for a few seconds); 'unknown' — the check
// could not finish — is treated as running by every change (refused with
// "Couldn't confirm … is closed") and makes background work wait, exactly
// like a running game. No game folder = nothing to guard.
steam._setGameRunningLog((level, msg) => log(level, msg));
function gameRunningNow(opts) {
  const gp = store.settings.gamePath;
  if (!gp) return 'not-running';
  return steam.gameRunningState(gp, opts).state;
}
function gameIsRunningOrUnknown(opts) { return gameRunningNow(opts) !== 'not-running'; }
engine.gameRunning = gameRunningNow;
// UE4SS installs, switches and restores: the running game has UE4SS loaded.
function assertGameClosedForUe4ss() {
  const st = gameRunningNow();
  if (st === 'unknown') throw new Error(`${GAME_UNKNOWN_MESSAGE} (The running game would have UE4SS loaded.) Nothing was changed.`);
  if (st !== 'not-running') throw new Error(GAME_RUNNING_UE4SS);
}

// ---------------------------------------------------------- mod archive location
// The archive (library/backups/versions + a mirrored manifest) lives in the
// GAME folder by default — <game>\ModCommandArchive — so mods survive app
// updates and deletions, and a fresh install can restore everything from it.
// settings.storageDir overrides with a custom location.

const storageLib = require('./lib/storage');
const { ARCHIVE_DIR_NAME } = storageLib;

function resolveStorageRoot() {
  return storageLib.resolveStorageRoot(store.settings, store.dataDir);
}

// Re-point (and migrate) the archive whenever the resolved location changes —
// at startup, when the game folder is set, or when the user picks a custom dir.
function ensureStorage() {
  const desired = resolveStorageRoot();
  if (path.resolve(desired) === path.resolve(store.storageRoot)) return null;
  // A pre-1.9.0 archive under the old folder name sits beside where the new
  // one belongs: rename it in place (same volume, atomic, keeps everything
  // including the mirrored manifest) rather than copying it entry by entry.
  if (store.settings.gamePath && !store.settings.storageDir) {
    const legacy = path.join(store.settings.gamePath, storageLib.LEGACY_ARCHIVE_DIR_NAME);
    if (fs.existsSync(legacy)) {
      // Files in the legacy folder other than its mirrored manifest.
      const legacyContent = () => storageLib.countFilesRec(legacy) - (fs.existsSync(path.join(legacy, 'manager-data.json')) ? 1 : 0);
      if (!fs.existsSync(desired)) {
        try {
          fs.renameSync(legacy, desired);
          log('info', `mod archive renamed ${storageLib.LEGACY_ARCHIVE_DIR_NAME} -> ${storageLib.ARCHIVE_DIR_NAME}`);
        } catch (err) {
          log('warn', `could not rename the legacy archive folder (${err.message}); migrating entries instead`);
          fs.mkdirSync(desired, { recursive: true });
          storageLib.migrateStorage(legacy, desired);
        }
      } else if (legacyContent() === 0) {
        // An older build ran after the rename and re-created an empty legacy
        // folder (plus, at most, a stale mirror): drop it so nothing lingers.
        try { fs.rmSync(legacy, { recursive: true, force: true }); log('info', `removed empty legacy archive folder ${storageLib.LEGACY_ARCHIVE_DIR_NAME}`); } catch (_) {}
      } else {
        // Both populated: merge the legacy entries in (never clobbering an
        // entry that already exists under the new name), then drop the shell.
        const res = storageLib.migrateStorage(legacy, desired);
        log('info', `merged ${res.moved} entr(y/ies) from a re-created ${storageLib.LEGACY_ARCHIVE_DIR_NAME} into ${storageLib.ARCHIVE_DIR_NAME}`);
        try { if (legacyContent() === 0) fs.rmSync(legacy, { recursive: true, force: true }); } catch (_) {}
      }
    }
  }
  fs.mkdirSync(desired, { recursive: true });
  const res = storageLib.migrateStorage(store.storageRoot, desired);
  store.setStorageRoot(desired);
  store.save(); // also writes the mirrored manifest into the new root
  log('info', `mod archive moved to ${desired} (${res.moved} entr(y/ies) migrated)`);
  return { root: desired, moved: res.moved };
}

// Fresh install + an archive already sitting in the game folder (or the custom
// location): restore every mod, profile, and vault entry from it.
async function autoRestoreFromArchive() {
  if (store.mods.length) return null;
  const manifest = path.join(store.storageRoot, 'manager-data.json');
  if (path.resolve(store.storageRoot) === path.resolve(store.dataDir) || !fs.existsSync(manifest)) return null;
  try {
    const results = await engine.restoreFromData(store.storageRoot, { pruneImported: true, keepGameFiles: true });
    if (results.imported.length || results.profiles || results.vault) {
      log('info', `auto-restored from archive: ${results.imported.length} mod(s), ${results.profiles} profile(s), ${results.vault} vault entr(y/ies)`);
      return results;
    }
  } catch (err) {
    log('error', `archive auto-restore failed: ${err.message}`);
  }
  return null;
}

// ---------------------------------------------------------- Nexus sign-in at rest
// Nexus Mods' guidelines forbid third-party apps from collecting a user's own
// credentials, so the app signs the user in with OAuth 2.0 (Authorization Code
// + PKCE, see lib/nexus-oauth.js) and keeps only the tokens Nexus issues. They are
// encrypted with the OS user's credentials (DPAPI on Windows) via Electron
// safeStorage. They are NEVER written to disk in plain text: without a secure
// OS key store (safeStorage unavailable, or Linux's obfuscation-only
// basic_text backend) they are kept in memory for this session only and the
// user signs in again next time. A plaintext copy an older build wrote is
// migrated on startup and deleted. Tokens never reach the renderer, and the
// redactor (lib/redact.js) masks them anywhere they might appear in the log,
// the support report or an error.

const SIGN_IN_REQUIRED = 'Sign in to Nexus Mods in Settings first.';
const SIGN_IN_EXPIRED = 'Your Nexus Mods sign-in expired or was revoked. Sign in again in Settings.';
const REFRESH_MARGIN_MS = 60 * 1000; // refresh this long before the token lapses

let nexusTokens = null; // { access_token, refresh_token, expires_at, obtained_at }
// Tokens with no secure home on this system live here, for this session only.
let sessionOnlyTokens = null;

// Linux: ask Chromium for a real keyring instead of letting it fall back to
// `basic_text` on a desktop it does not recognise (tiling WMs, gamescope…).
// KDE is auto-detected to kwallet already; an explicit --password-store wins.
if (process.platform === 'linux' && !app.commandLine.hasSwitch('password-store')) {
  const desktop = String(process.env.XDG_CURRENT_DESKTOP || '').toLowerCase();
  if (!/kde|plasma/.test(desktop)) app.commandLine.appendSwitch('password-store', 'gnome-libsecret');
}

// Is there a SECURE place to keep the tokens? isEncryptionAvailable() alone is
// not enough on Linux, where it is also true for the obfuscation-only
// basic_text backend. ZC_TEST_NO_SECURE_STORE=1 simulates "no store" in dev
// runs only (ignored when packaged).
function secureTokenStore() {
  if (!app.isPackaged && process.env.ZC_TEST_NO_SECURE_STORE === '1') return { available: false, backend: 'test-disabled' };
  let available = false;
  let backend = null;
  try { available = safeStorage.isEncryptionAvailable(); } catch (_) {}
  if (process.platform === 'linux') {
    try { backend = safeStorage.getSelectedStorageBackend(); } catch (_) {}
    if (!backend || backend === 'basic_text' || backend === 'unknown') available = false;
  }
  return { available, backend };
}

function registerTokenSecrets(t) {
  if (!t) return;
  registerSecret(t.access_token);
  registerSecret(t.refresh_token);
}
let nexusRefreshInFlight = null;
let nexusSignInFlow = null;
let legacyCredentialsDropped = false;

function loadNexusTokens() {
  const s = store.settings;
  // Plaintext tokens an older build wrote when the OS store was unavailable:
  // encrypted now, or kept for this session only — and gone from disk.
  if (s.nexusOAuth) {
    let plain = null;
    try { plain = typeof s.nexusOAuth === 'string' ? JSON.parse(s.nexusOAuth) : s.nexusOAuth; } catch (_) {}
    s.nexusOAuth = null;
    if (plain && plain.access_token) {
      registerTokenSecrets(plain);
      if (!s.nexusOAuthEncrypted) {
        saveNexusTokens(plain);
        log('info', `nexus sign-in: plaintext tokens removed from settings — ${sessionOnlyTokens ? 'no secure OS key store, kept for this session only' : 'now encrypted with the OS key store'}`);
      } else {
        store.save();
        log('info', 'nexus sign-in: removed leftover plaintext tokens (encrypted ones are stored)');
      }
    } else {
      store.save();
    }
  }
  if (sessionOnlyTokens) return sessionOnlyTokens;
  if (!s.nexusOAuthEncrypted) return null;
  let raw = null;
  try {
    if (secureTokenStore().available) raw = safeStorage.decryptString(Buffer.from(s.nexusOAuthEncrypted, 'base64'));
  } catch (_) { /* wrong OS user / corrupted blob / keyring locked — treat as signed out */ }
  if (!raw) {
    log('warn', 'nexus sign-in: the stored tokens could not be decrypted on this system — signed out');
    return null;
  }
  try {
    const t = JSON.parse(raw);
    if (t && t.access_token) { registerTokenSecrets(t); return t; }
  } catch (_) {}
  return null;
}

// Never plaintext on disk: encrypted with the OS key store, else in memory for
// this session only.
function saveNexusTokens(tokens) {
  store.settings.nexusOAuth = null;
  sessionOnlyTokens = null;
  if (!tokens) {
    store.settings.nexusOAuthEncrypted = null;
  } else if (secureTokenStore().available) {
    registerTokenSecrets(tokens);
    store.settings.nexusOAuthEncrypted = safeStorage.encryptString(JSON.stringify(tokens)).toString('base64');
  } else {
    registerTokenSecrets(tokens);
    store.settings.nexusOAuthEncrypted = null;
    sessionOnlyTokens = tokens;
  }
  store.save();
}

// Remove credential fields from every settings copy this app itself writes
// besides its own settings file: a leftover atomic-write .tmp and the
// manager-data.json mirror in the mod archive (Store.save() writes the
// mirror without them, but its empty-store guard can skip a rewrite, so an
// older mirror is cleaned here explicitly). The encrypted blob is kept out of
// the mirror too: it belongs to this machine's OS account and has no use in
// a game-folder backup.
function scrubSecretsFromDisk() {
  const files = [`${store.file}.tmp`];
  if (store.storageRoot && path.resolve(store.storageRoot) !== path.resolve(store.dataDir)) {
    files.push(path.join(store.storageRoot, 'manager-data.json'));
  }
  for (const file of files) {
    try {
      if (!fs.existsSync(file)) continue;
      if (file.endsWith('.tmp')) { fs.rmSync(file, { force: true }); continue; }
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const st = raw && raw.settings;
      if (!st || !SECRET_SETTINGS.some((k) => k in st)) continue;
      for (const k of SECRET_SETTINGS) delete st[k];
      fs.writeFileSync(file, JSON.stringify(raw, null, 2));
      log('info', 'removed stored credentials from the archive manifest mirror');
    } catch (err) {
      log('error', `could not scrub credentials from a settings copy: ${err.message}`);
    }
  }
}

// A token set fresh from the token endpoint. The access token's RS256 signature
// is verified against Nexus's public key BEFORE anything it claims (the
// username, the premium flag) is trusted or stored.
function applyNexusTokens(fresh) {
  const next = {
    access_token: fresh.access_token,
    // A refresh response may omit the refresh token — keep the one we have.
    refresh_token: fresh.refresh_token || (nexusTokens && nexusTokens.refresh_token) || null,
    expires_at: fresh.expires_at,
    obtained_at: fresh.obtained_at,
  };
  const who = oauth.userFromToken(next.access_token); // throws on a token we cannot verify
  nexusTokens = next;
  saveNexusTokens(next);
  registerAccountName(who.name);
  nexusUser = {
    name: who.name,
    isPremium: who.isPremium,
    // Until the account's own preferences come back, adult content is hidden.
    adult: false, adultBlurImages: false, ageVerified: false,
  };
  // Every fresh token — sign-in and refresh alike — re-reads the account's
  // content preferences, so a change made on nexusmods.com lands here.
  refreshNexusPreferences().catch(() => {});
  return next;
}

// --------------------------------------------------------- adult content
//
// THE one place that decides whether adult-tagged mods are listed. There is no
// in-app opt-in and no way to reach them while signed out: the answer is the
// signed-in account's own Nexus content preference, which Nexus itself gates
// behind its age verification. This app never second-guesses it in the other
// direction, and every listing path (browse, category, search, the featured
// strip and its backfill, the Link wizard) is handed this answer rather than
// deciding for itself.
function adultAllowed() {
  return !!(nexusSignedIn() && nexusUser && nexusUser.adult === true);
}

// Fold what /users/validate.json says into the cached user WITHOUT losing the
// content preferences already read from the account.
function mergeNexusUser(patch) {
  nexusUser = {
    adult: false, adultBlurImages: false, ageVerified: false,
    ...(nexusUser || {}),
    ...(patch || {}),
  };
  return nexusUser;
}

// Ask Nexus what this account's content preferences are and cache them on
// nexusUser. Any failure leaves adult content hidden.
async function refreshNexusPreferences() {
  if (!nexusSignedIn() || !nexusUser) return null;
  let prefs;
  try {
    prefs = await nexus.userPreferences(await nexusAccessToken());
  } catch (_) {
    prefs = { adult: false, adultBlurImages: false, ageVerified: false };
  }
  if (!nexusUser) return null;
  const changed = nexusUser.adult !== prefs.adult || nexusUser.adultBlurImages !== prefs.adultBlurImages;
  Object.assign(nexusUser, prefs);
  if (changed) {
    log('info', `nexus account preferences: adult content ${prefs.adult ? 'shown' : 'hidden'}`
      + `${prefs.adult && prefs.adultBlurImages ? ', images blurred' : ''}`);
    try { sendEvent({ type: 'state', state: fullState() }); } catch (_) {}
  }
  return prefs;
}

function nexusSignOutLocal() {
  nexusTokens = null;
  sessionOnlyTokens = null;
  nexusUser = null;
  store.settings.nexusOAuth = null;
  store.settings.nexusOAuthEncrypted = null;
  store.save();
}

// Sync "have we got credentials?" — the presence check every feature gate uses.
function nexusSignedIn() {
  return !!(nexusTokens && nexusTokens.access_token);
}

async function refreshNexusTokens() {
  if (nexusRefreshInFlight) return nexusRefreshInFlight;
  nexusRefreshInFlight = (async () => {
    if (!nexusTokens || !nexusTokens.refresh_token) {
      nexusSignOutLocal();
      throw new Error(SIGN_IN_EXPIRED);
    }
    let fresh;
    try {
      fresh = await oauth.refreshTokens(nexusTokens.refresh_token);
    } catch (err) {
      // A 4xx means the grant is gone — the user revoked the app on their
      // Nexus account page, or the refresh token lapsed. That is a sign-out.
      if (err && err.revoked) {
        log('info', 'nexus sign-in: the refresh grant was refused — signed out');
        nexusSignOutLocal();
        sendEvent({ type: 'state', state: fullState() });
        throw new Error(SIGN_IN_EXPIRED);
      }
      throw err;
    }
    log('info', 'nexus sign-in: access token refreshed');
    return applyNexusTokens(fresh);
  })();
  const flow = nexusRefreshInFlight;
  flow.catch(() => {}).then(() => { if (nexusRefreshInFlight === flow) nexusRefreshInFlight = null; });
  return flow;
}

// The async counterpart to nexusSignedIn(): a usable access token, refreshed
// proactively when the current one is about to lapse.
async function nexusAccessToken() {
  if (!nexusSignedIn()) throw new Error(SIGN_IN_REQUIRED);
  if (nexusTokens.expires_at && Date.now() >= nexusTokens.expires_at - REFRESH_MARGIN_MS) {
    await refreshNexusTokens();
  }
  return nexusTokens.access_token;
}

// One Nexus API call with a live token; a 401 buys exactly one refresh + retry.
async function withNexusToken(fn) {
  const token = await nexusAccessToken();
  try {
    return await fn(token);
  } catch (err) {
    if (!err || !err.nexusUnauthorized) throw err;
    const fresh = await refreshNexusTokens();
    return fn(fresh.access_token);
  }
}

// Settings that builds before the OAuth sign-in wrote: the user's own stored
// Nexus credential, plaintext and OS-encrypted. Names only — nothing in this
// app reads, sends or migrates them; they exist here solely so the values can
// be deleted off disk. Spelled through a shared prefix so a search of the
// source for the old credential name finds no live use anywhere.
const LEGACY_NEXUS_PREFIX = 'nexusApi';
const LEGACY_NEXUS_SETTING_KEYS = [`${LEGACY_NEXUS_PREFIX}Key`, `${LEGACY_NEXUS_PREFIX}KeyEncrypted`];

// Startup: a credential left behind by an older build is DROPPED, never
// migrated and never used. The renderer is told once, so a user whose
// downloads suddenly ask for a sign-in learns why.
function dropLegacyNexusCredentials() {
  const s = store.settings;
  const had = LEGACY_NEXUS_SETTING_KEYS.some((k) => !!s[k]);
  let present = false;
  for (const k of LEGACY_NEXUS_SETTING_KEYS) {
    if (k in s) { present = true; delete s[k]; }
  }
  if (present) store.save();
  if (had) log('info', 'dropped a Nexus credential left by an older build — the app signs in with OAuth now');
  return had;
}

function initNexusAuth() {
  legacyCredentialsDropped = dropLegacyNexusCredentials();
  nexusTokens = loadNexusTokens();
  if (!nexusTokens) return;
  // Name and premium status come from the token itself (expiry is ignored here:
  // a lapsed token is still proof of who signed in, and the next API call
  // refreshes it). A token we cannot verify is refused outright.
  try {
    const who = oauth.userFromToken(nexusTokens.access_token, { ignoreExpiry: true });
    registerAccountName(who.name);
    // Adult content stays hidden until the account's own preferences answer.
    nexusUser = { name: who.name, isPremium: who.isPremium, adult: false, adultBlurImages: false, ageVerified: false };
    refreshNexusPreferences().catch(() => {});
  } catch (err) {
    log('error', `stored Nexus access token failed verification (${err.message}) — signed out`);
    nexusSignOutLocal();
  }
}

// The whole browser round trip: listen on loopback, open the authorization page
// in the system browser, wait for the callback, swap the code for tokens. A
// second call while one is pending joins the pending flow.
let nexusSignInServer = null;
function nexusSignIn() {
  if (nexusSignInFlow) return nexusSignInFlow;
  const flow = (async () => {
    const verifier = oauth.makeVerifier();
    const state = oauth.randomState();
    const server = await oauth.startCallbackServer({ state });
    nexusSignInServer = server;
    try {
      const url = oauth.buildAuthorizeUrl({ state, codeChallenge: oauth.challengeFor(verifier) });
      log('info', `nexus sign-in: listening on ${server.redirectUri}, opening the authorization page in the browser`);
      await shell.openExternal(url);
      const { code } = await server.result;
      // The browser step is done: a Cancel from here on would cancel nothing.
      if (nexusSignInServer === server) nexusSignInServer = null;
      applyNexusTokens(await oauth.exchangeCode({ code, codeVerifier: verifier }));
      log('info', `nexus sign-in: signed in as ${nexusUser.name}${nexusUser.isPremium ? ' (premium)' : ''}`);
      return fullState();
    } finally {
      if (nexusSignInServer === server) nexusSignInServer = null;
      server.close();
    }
  })();
  nexusSignInFlow = flow;
  flow.catch(() => {}).then(() => { if (nexusSignInFlow === flow) nexusSignInFlow = null; });
  return flow;
}

// ---------------------------------------------------------- single instance / nxm

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

function nxmFromArgv(argv) {
  return argv.find((a) => typeof a === 'string' && a.startsWith('nxm://')) || null;
}

app.on('second-instance', (_e, argv) => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
  const url = nxmFromArgv(argv);
  if (url) handleNxm(url);
});

// Sends push events (toasts, state refreshes, progress) to the renderer.
function sendEvent(payload) {
  if (win && !win.isDestroyed()) win.webContents.send('zc-event', payload);
}

// A download that turned out to carry a FOMOD script: hand the wizard job to
// the renderer (its answers come back through fomod-complete, with the origin
// riding the engine session).
function forwardFomod(result, sourceLabel) {
  sendEvent({
    type: 'fomod-pending',
    job: {
      sessionId: result.sessionId, moduleXml: result.moduleXml,
      info: result.info, name: result.name, source: sourceLabel,
    },
  });
}

// engine.install result → array of installed mod records (empty for pendingFomod).
function installedMods(res) {
  if (res.pendingFomod) return [];
  return res.multi ? res.mods : [res];
}

// A ZC Unlocked add-on whose pack folder was already in the game: Mod
// Command took that copy over and updated it in place instead of adding a
// second copy (lib/mods.js _installOverAddonCopy) — say so.
function toastAddonAdopted(mods) {
  for (const m of mods) {
    if (m && m.addonAdopted) sendEvent({ type: 'toast', kind: 'info', message: m.addonAdopted.message });
    // An add-on installed before ZC Unlocked waits in the library: say so on
    // every install path, under the entry's current name (one-click installs
    // rename it after the Nexus page).
    if (m && m.needsZcu && m.modType === 'zcu-addon') {
      const cur = m.id ? store.getMod(m.id) : null;
      const name = (cur && cur.name) || m.name;
      sendEvent({ type: 'toast', kind: 'warn', message: `“${name}” is a ZC Unlocked add-on and needs ZC Unlocked — install it first. The add-on is kept and is deployed as soon as ZC Unlocked is in the game.` });
    }
  }
  // 050_ZCA paks with no addon.ini: kept off (they would never register).
  const zca = mods.filter((m) => m && m.id && store.getMod(m.id) && store.getMod(m.id).zcaPaks)
    .map((m) => store.getMod(m.id));
  if (zca.length) {
    sendEvent({ type: 'toast', kind: 'warn', message: zcaKeptOffMessage(zca) });
  }
}

function zcaKeptOffMessage(mods) {
  return `${mods.length === 1 ? `“${mods[0].name}” is` : `${mods.length} entries (${mods.map((m) => m.name).join(', ')}) are`} ZC Unlocked add-on paks (050_ZCA_…_P) without an addon.ini — they would not register, so they were kept in the library switched off, not put in ~mods. Install the add-on edition (with addon.ini) of this mod instead.`;
}

// "Reinstall as ZC Unlocked add-on" (lib/mods.js reinstallAsAddon): what the
// renderer gets back, and the toasts.
function zcaOutSummary(out) {
  return { removed: out.removed, failed: out.failed, notCovered: out.notCovered, mods: out.mods.map((m) => ({ id: m.id, name: m.name, modType: m.modType })) };
}
function toastZcaReinstall(out) {
  const what = out.mods.map((m) => `“${m.name}”`).join(', ');
  sendEvent({ type: 'toast', kind: 'info', message: `Reinstalled as a ZC Unlocked add-on: ${what}. The old pak entries (${out.removed.join(', ')}) and their ~mods copies were removed.` });
  if (out.notCovered.length) sendEvent({ type: 'toast', kind: 'warn', message: `Not in that archive, so left as they were: ${out.notCovered.join(', ')} — reinstall those from the archive that has them.` });
  if (out.failed.length) sendEvent({ type: 'toast', kind: 'warn', message: out.failed.slice(0, 3).join(' · ') });
  toastAddonAdopted(out.mods);
}

// A free account's "Reinstall as ZC Unlocked add-on" from Nexus: the Files
// page opens in the panel, the player presses "Mod Manager Download"
// themselves, and the nxm:// link for that mod (handleNxm) finishes the
// reinstall instead of a plain install. Keyed by Nexus mod id; taken by the
// first nxm:// link for that mod (before its download starts), dropped when
// the panel closes without one, stale after an hour.
const pendingZcaReinstall = new Map();
const PENDING_ZCA_MS = 60 * 60 * 1000;
function takePendingZcaReinstall(modId) {
  const p = pendingZcaReinstall.get(Number(modId));
  if (!p) return null;
  pendingZcaReinstall.delete(Number(modId));
  if (Date.now() - p.at > PENDING_ZCA_MS) return null;
  const ids = p.ids.filter((id) => store.getMod(id));
  return ids.length ? ids : null;
}

// ---------------------------------------------------------- free-account file pages
// Where the file is already known (update, versions, optional files, UE4SS),
// a free account's panel opens at that file's own download page
// (nexus.fileDownloadPage) instead of the whole Files tab. Install keeps the
// Files tab: a mod can have several main files and the player picks there.
// What the click was FOR travels separately: an optional file pressed on a
// particular mod row must land under that row, and the nxm:// link cannot say
// so. Entries expire, so a stale one never re-parents a later download.
const pendingWebDownloads = webDownloads.createPendingWebDownloads();

function embedDownload(modId, fileId, name, { parentId = null } = {}) {
  const url = nexus.fileDownloadPage(modId, fileId);
  pendingWebDownloads.remember(modId, fileId, parentId);
  return { opened: 'embed', url, name, file: { modId: Number(modId), fileId: Number(fileId) } };
}

function pinPlanToParent(plan, modId, fileId, updates, parentMod) {
  return webDownloads.pinPlanToParent(plan, store.mods, modId, fileId, updates, parentMod, nexus.updateChain);
}

// ---------------------------------------------------------- optional files
// A Nexus mod page offers several downloads. The MAIN file IS the mod; the
// OPTIONAL / UPDATE / MISCELLANEOUS files are extras meant to sit ALONGSIDE it.
// So where a download lands depends on its category:
//
//   MAIN, OLD_VERSION (a version switch)  → replaces the mod's PARENT entries
//   OPTIONAL / UPDATE / MISCELLANEOUS     → installs as a CHILD of the parent
//                                           (replacing the child it supersedes),
//                                           or, with no parent installed, as an
//                                           ordinary top-level entry.
//
// Every Nexus install records origin.category + origin.fileName from here on;
// records written before this feature have no category and count as MAIN.
function planNexusInstall(modId, fileId, data, fileMeta) {
  const files = (data && data.files) || [];
  const file = fileMeta || files.find((f) => f.file_id === fileId) || null;
  const category = (file && file.category_name) || 'MAIN';
  const base = {
    category,
    fileName: (file && file.file_name) || null,
    fileLabel: (file && file.name) || null,
    version: (file && file.version) || null,
    parentId: null, childId: null, childFileId: null,
  };
  const entries = store.mods.filter((m) => m.origin && m.origin.type === 'nexus' && m.origin.modId === modId);
  const parents = entries.filter((m) => !m.parentId);
  if (!nexus.OPTIONAL_CATEGORIES.has(category)) {
    return { ...base, mode: parents.length ? 'replace-parent' : 'top-level' };
  }
  const parent = parents[0] || null;
  if (!parent) return { ...base, mode: 'top-level' };
  const child = entries.find((m) => m.parentId === parent.id && (
    m.origin.fileId === fileId
    || (m.origin.fileId != null && nexus.updateChain(data && data.updates, m.origin.fileId).includes(fileId))
  )) || null;
  return {
    ...base,
    mode: child ? 'replace-child' : 'child',
    parentId: parent.id,
    childId: child ? child.id : null,
    childFileId: child ? child.origin.fileId : null,
  };
}

// An optional file is named after the FILE ("Extra Skins"), not after the mod
// page — the parent row already carries the mod's name.
function nameOptionalChild(mods, plan) {
  if (mods.length !== 1 || !mods[0].id) return;
  const label = plan.fileLabel || (plan.fileName || '').replace(/\.(zip|7z|rar)$/i, '');
  if (!label) return;
  try { engine.rename(mods[0].id, label); } catch (_) {}
}

// Nexus file descriptions are light HTML ("<br />" and entities) — the modal
// shows them as plain text.
function plainText(html, limit = 320) {
  const s = String(html || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#0?39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > limit ? `${s.slice(0, limit - 1)}…` : s;
}

const protocolArgs = () => {
  // Portable builds must register the on-disk exe, not the temp-extracted one.
  if (process.env.PORTABLE_EXECUTABLE_FILE) return { exe: process.env.PORTABLE_EXECUTABLE_FILE, args: [] };
  if (app.isPackaged) return { exe: process.execPath, args: [] };
  return { exe: process.execPath, args: [app.getAppPath()] };
};

// Files whose nxm:// is being handled. The site can hand the same file over
// twice (a second press of the download button, or the link seen by two of
// the catch paths — will-navigate, will-redirect, a window-open, the OS
// handler); the second is dropped instead of starting a parallel download of
// the same file into the same staging file.
const nxmInFlight = new Set();

// What happened in the embedded Nexus panel, for the log and the support
// report (lib/nexus-panel.js). It only observes; the page is shown untouched.
const panelDiary = nexusPanel.createPanelDiary({ log });

async function handleNxm(rawUrl) {
  let busyKey = null;
  try {
    const link = nexus.parseNxm(rawUrl);
    busyKey = `${link.modId}:${link.fileId}`;
    if (nxmInFlight.has(busyKey)) {
      log('info', `nxm: mod ${link.modId} file ${link.fileId} is already downloading — duplicate link ignored`);
      sendEvent({ type: 'toast', message: 'That file is already downloading.' });
      busyKey = null;
      return;
    }
    nxmInFlight.add(busyKey);
    // Taken now, while the panel that asked for it is still open: closing the
    // panel during the download must not turn this into a plain install.
    const migrateIds = link.modId === ue4ssDl.NEXUS_MOD_ID ? null : takePendingZcaReinstall(link.modId);
    if (panelDiary.current) panelDiary.event('nxm', { modId: link.modId, fileId: link.fileId });
    // Ends the renderer's "Waiting for Nexus download" chip for this file
    // (free downloads finished in the player's own web browser).
    sendEvent({ type: 'nxm-received', modId: link.modId, fileId: link.fileId });
    // Which row asked for it (an optional file's row). Only read here: it is
    // taken after the install went through, so a failed try keeps it.
    const pendingWeb = pendingWebDownloads.peek(link.modId, link.fileId);
    const token = await nexusAccessToken();
    sendEvent({ type: 'toast', message: `Nexus download requested (mod ${link.modId})…` });
    let info = null;
    try { info = await nexus.modInfo(link.modId, token); } catch (_) {}
    // Authoritative filename + version from the file API — CDN URLs aren't
    // reliable for the name, and the page-level mod version is free text. The
    // whole files payload (not just this file) comes along because the file's
    // CATEGORY and the update chain decide whether this download replaces the
    // mod or joins it as an optional file.
    let filesData = { files: [], updates: [] };
    try { filesData = await nexus.filesData(link.modId, token); } catch (_) {}
    let fileMeta = filesData.files.find((f) => f.file_id === link.fileId) || null;
    if (!fileMeta) { try { fileMeta = await nexus.fileInfo(link.modId, link.fileId, token); } catch (_) {} }
    const fileName = (fileMeta && fileMeta.file_name) || null;
    const uri = await nexus.downloadLink(link, token);
    const dest = await nexus.downloadToFile(uri, store.stagingDir, fileName, (got, total, dl) => {
      sendEvent({ type: 'progress', key: `nexus:${link.modId}:${link.fileId}`, label: info ? info.name : `mod ${link.modId}`, received: got, total, ...dl });
    });
    try {
      // Where does this file belong — is it the mod itself, or an extra that
      // rides alongside the installed main file? (see planNexusInstall)
      let plan = planNexusInstall(link.modId, link.fileId, filesData, fileMeta);
      // A free account's click on a specific mod row (an optional file, an
      // optional file's update): that row is the parent, as on the premium path.
      const pinnedParent = pendingWeb && pendingWeb.parentId ? store.getMod(pendingWeb.parentId) : null;
      if (pinnedParent) plan = pinPlanToParent(plan, link.modId, link.fileId, filesData.updates, pinnedParent);
      const version = (fileMeta && fileMeta.version) || (info ? info.version : null);
      const origin = { type: 'nexus', modId: link.modId, fileId: link.fileId, version, category: plan.category, fileName };
      // The UE4SS for Star Wars Zero Company page: keep the current runtime
      // first, and record the install so updates can be tracked.
      const isUe4ssPage = link.modId === ue4ssDl.NEXUS_MOD_ID;
      if (isUe4ssPage) {
        assertGameClosedForUe4ss();
        keepCurrentUe4ss();
      }
      if (migrateIds) {
        // "Reinstall as ZC Unlocked add-on" (free account): this download is
        // the add-on edition for entries installed as plain paks.
        const out = await engine.reinstallAsAddon(migrateIds, dest, { origin, version });
        toastZcaReinstall(out);
      } else if (plan.mode === 'replace-parent' || plan.mode === 'replace-child') {
        const isChild = plan.mode === 'replace-child';
        const match = isChild
          ? { type: 'nexus', modId: link.modId, fileId: plan.childFileId }
          : { type: 'nexus', modId: link.modId };
        const res = await engine.replaceOrigin(match, dest, origin, version, { parentId: plan.parentId });
        if (res.pendingFomod) {
          forwardFomod(res, info ? info.name : `mod ${link.modId}`);
        } else {
          const names = installedMods(res).map((m) => m.name).join('”, “');
          sendEvent({ type: 'toast', message: isChild
            ? `Updated the optional file “${names}”${version ? ` to v${version}` : ''}.`
            : `Updated “${names}” to ${version ? 'v' + version : 'the latest version'}.` });
          toastAddonAdopted(installedMods(res));
        }
      } else {
        const res = await engine.install(dest, { origin, version, parentId: plan.parentId, packTitle: info && info.name ? info.name : undefined });
        if (res.pendingFomod) {
          forwardFomod(res, info ? info.name : `mod ${link.modId}`);
        } else if (res.modType === 'ue4ss-runtime') {
          if (isUe4ssPage) recordNexusUe4ss({ fileId: link.fileId, version, asset: fileName, publishedAt: fileMeta && fileMeta.uploaded_timestamp ? new Date(fileMeta.uploaded_timestamp * 1000).toISOString() : null });
          log('info', `UE4SS runtime from Nexus mod ${link.modId} file ${link.fileId} installed (${ue4ssReportText(res.report)})`);
          sendEvent({ type: 'toast', message: `UE4SS runtime installed from Nexus${version ? ` (v${version})` : ''}. Your UE4SS mods, mods.txt and settings were kept.` });
        } else if (plan.mode === 'child') {
          const mods = installedMods(res);
          nameOptionalChild(mods, plan);
          const parentName = (store.getMod(plan.parentId) || {}).name || (info ? info.name : `mod ${link.modId}`);
          sendEvent({ type: 'toast', message: `Installed the optional file “${(plan.fileLabel || mods[0].name)}” under “${parentName}”.` });
          toastAddonAdopted(mods);
        } else {
          const mods = installedMods(res);
          if (mods.length === 1 && mods[0].id && info && info.name) {
            try { engine.rename(mods[0].id, info.name); } catch (_) {}
          }
          const label = mods.length === 1
            ? `Installed “${info && info.name ? info.name : mods[0].name}” from Nexus Mods.`
            : `Installed ${mods.length} mods from “${info && info.name ? info.name : path.basename(dest)}” as one pack.`;
          sendEvent({ type: 'toast', message: label });
          toastAddonAdopted(mods);
        }
      }
    } finally {
      fs.rmSync(dest, { force: true });
    }
    if (pendingWeb) pendingWebDownloads.take(link.modId, link.fileId);
    sendEvent({ type: 'state', state: fullState() });
  } catch (err) {
    log('error', `nxm install failed: ${err.message}`);
    sendEvent({ type: 'toast', kind: 'error', message: err.message });
  } finally {
    if (busyKey) nxmInFlight.delete(busyKey);
  }
}

// ---------------------------------------------------------- update checks

// One v1 request per Nexus-linked mod, so this is exactly the kind of loop
// that must not eat the user's quota. `background` (the startup/hourly run)
// keeps the reserve; the Hangar's "Check updates" button is the user asking,
// so it spends freely — but it still refuses to start when Nexus has already
// said there is nothing left, and it still honours Retry-After.
async function checkForUpdates({ background = false } = {}) {
  const results = { checked: 0, updates: 0, errors: [], limited: null, skippedNexus: null };
  const nexusMods = store.mods.filter((m) => m.origin && m.origin.type === 'nexus');
  // Would this run leave the user without a reserve? Then don't start it.
  let skipNexus = false;
  if (background && nexusSignedIn() && nexusMods.length) {
    // One v1 request per linked mod: if that would not fit above the reserve,
    // the whole Nexus pass waits for the reset rather than half-running.
    const plan = nexusHttp.backgroundPlan(nexusMods.length);
    if (!plan.ok) {
      skipNexus = true;
      results.skippedNexus = { reason: plan.reason, retryAt: plan.retryAt || null };
      log('info', `update check: skipping the Nexus part for ${nexusMods.length} linked mod(s) — ${plan.reason}`);
    }
  }
  for (const mod of store.mods) {
    const origin = mod.origin;
    if (!origin || origin.type === 'local') continue;
    if (origin.type === 'nexus' && skipNexus) continue;
    results.checked += 1;
    try {
      if (origin.type === 'nexus' && nexusSignedIn()) {
        // Re-check the reserve every time round: another part of the app may
        // have spent the quota while this loop was running.
        if (background) {
          const allowed = nexusHttp.backgroundAllowed();
          if (!allowed.ok) {
            results.checked -= 1;
            skipNexus = true;
            results.skippedNexus = { reason: allowed.reason, retryAt: allowed.retryAt || null };
            log('info', `update check: stopping the Nexus part — ${allowed.reason}`);
            continue;
          }
        }
        // The site's file-update chain decides (see nexus.resolveUpdate) — the
        // page-level "Mod version" field is free text authors rarely maintain.
        const data = await withNexusToken((t) => nexus.filesData(origin.modId, t, { background }));
        // An optional/update/misc file is its own line on the mod page: only
        // the site's update chain may move it. Falling back to the newest MAIN
        // file would "update" an optional extra into the mod's main download.
        const optional = !!(origin.category && origin.category !== 'MAIN');
        const r = nexus.resolveUpdate(data, origin, compareVersions, { noPrimaryFallback: optional });
        if (r.target) {
          mod.updateInfo = {
            available: true, latest: r.target.version || r.target.name, current: r.current,
            fileId: r.target.file_id, fileName: r.target.file_name || null,
            auto: !!(nexusUser && nexusUser.isPremium), source: 'nexus',
            url: `https://www.nexusmods.com/${nexus.GAME_DOMAIN}/mods/${origin.modId}?tab=files`,
          };
          results.updates += 1;
        } else {
          mod.updateInfo = null;
        }
      } else if (origin.type === 'github') {
        const release = await github.latestReleaseFor(origin.repo);
        // Only a NEWER tag counts; unorderable tags fall back to "different".
        const cmp = release && origin.tag ? compareVersions(release.tag, origin.tag) : null;
        if (release && origin.tag && (cmp === null ? release.tag !== origin.tag : cmp > 0)) {
          mod.updateInfo = {
            available: true, latest: release.tag, current: origin.tag,
            auto: true, source: 'github',
            url: `https://github.com/${origin.repo}/releases`,
          };
          results.updates += 1;
        } else {
          mod.updateInfo = null;
        }
      }
    } catch (err) {
      // Out of quota / a 429 we would not wait out: stop the whole Nexus pass
      // and let the caller reschedule for when Nexus says to come back.
      if (err && err.quota) {
        skipNexus = true;
        results.checked -= 1;
        results.limited = { message: err.message, retryAt: err.retryAt || null };
        log('info', `update check: ${err.message}`);
        continue;
      }
      results.errors.push(`${mod.name}: ${err.message}`);
    }
  }
  // The UE4SS runtime rides along: re-read "UE4SS for Star Wars Zero Company"
  // on Nexus and report when the installed file is behind its main file
  // (counted separately from mod updates).
  try {
    await Promise.all([ue4ssDl.refreshNexusLatest(true), retocDl.refreshLatest(true)]);
    const u = ue4ssDl.updateInfo(store.settings.ue4ssInstalled);
    results.ue4ssUpdate = u.available ? { source: u.source, currentBuild: u.currentBuild, latestBuild: u.latestBuild, latestDate: u.latestDate } : null;
    const ru = retocDl.updateInfo(engine.retocStatus().version);
    results.retocUpdate = ru.available ? { installed: ru.installed, latest: ru.latest } : null;
  } catch (_) { results.ue4ssUpdate = null; results.retocUpdate = null; }
  store.settings.lastUpdateCheck = new Date().toISOString();
  store.save();
  log('info', `update check: ${results.checked} checked, ${results.updates} update(s), ${results.errors.length} error(s)`
    + `${results.ue4ssUpdate ? ', UE4SS build update available' : ''}`
    + `${results.limited ? ', cut short by the Nexus request limit' : ''}`
    + `${results.skippedNexus ? ', Nexus part skipped' : ''}`);
  return results;
}

// Startup work that waits for the window's first page load runs, in the order
// it was queued, from ONE did-finish-load listener (createWindow). A once()
// per task put 10 listeners (11 with an nxm:// launch argument) on the
// window's webContents next to Electron's own, which tripped Node's
// MaxListenersExceededWarning at every start. A task that throws or rejects
// is logged and never stops the ones after it.
const windowLoadTasks = [];
function onWindowLoad(fn) { windowLoadTasks.push(fn); }
function runWindowLoadTasks() {
  const failed = (err) => log('error', `startup task failed: ${err && err.message ? err.message : err}`);
  for (const fn of windowLoadTasks.splice(0)) {
    try {
      const r = fn();
      if (r && typeof r.catch === 'function') r.catch(failed);
    } catch (err) { failed(err); }
  }
}

// The saved theme, read synchronously by the preload so src/theme-boot.js can
// set <html data-theme> before the first paint (lib/themes.js).
// (Always answers: an unanswered sendSync would freeze the window.)
ipcMain.on('theme-sync', (e) => {
  let t = themes.DEFAULT_THEME;
  try { t = themes.normalizeTheme(store.settings.theme); } catch (_) {}
  e.returnValue = t;
});

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 980,
    minHeight: 640,
    backgroundColor: themes.themeBackground(store.settings.theme),
    autoHideMenuBar: true,
    title: 'Zero Company Mod Command',
    icon: path.join(__dirname, 'src', 'assets', 'app-icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // Enables the in-app <webview> that hosts the Holonet Nexus download panel
      // (the free-account path: the user browses the real Nexus page and clicks
      // "Mod Manager Download"; we catch the nxm:// it emits — see below).
      webviewTag: true,
    },
  });
  win.webContents.once('did-finish-load', runWindowLoadTasks);
  // The client hints the panel adds come from this window's own Chromium.
  onWindowLoad(() => nexusBrowser.learnClientHints(win.webContents));
  win.loadFile(path.join(__dirname, 'src', 'index.html'));

  // The SDK link hosts a WebContentsView inside THIS window, so it can only be
  // configured once the window exists. Linking itself is deferred to the
  // renderer's first `sdk-link-status` call (see below) — nothing about the
  // link is allowed to slow down or break app start.
  sdkLink.configure({
    window: win,
    appDir: __dirname,
    // package.json, not app.getVersion(): the manifest's minModCommand is
    // checked against MOD COMMAND's version, and app.getVersion() reports
    // Electron's own when the app is started from a script rather than a
    // folder (which is exactly what the verification harness does).
    hostVersion: (() => {
      try { return require('./package.json').version; } catch (_) { return app.getVersion(); }
    })(),
    log,
    getGamePath: () => store.settings.gamePath || null,
    getSdkPath: () => store.settings.sdkPath || null,
    setSdkPath: (p) => { store.settings.sdkPath = p || null; store.save(); },
    // Where to GET the SDK — the asset file's `sdk` block, or the last copy of
    // it we saved. Nothing about the destination is written in this app.
    getAssetLinks: () => getAssetLinks(),
    // The SDK's own two settings, in OUR store. Note the panel's "SDK folder"
    // is sdkCliPath, NOT the link: pointing the CLI at a second checkout must
    // never tear down the UI the user is looking at. null = same folder.
    getSdkSettings: () => ({
      sdkPath: store.settings.sdkCliPath || store.settings.sdkPath || null,
      showCommand: !!store.settings.sdkShowCommand,
    }),
    setSdkSettings: (patch) => {
      if (Object.prototype.hasOwnProperty.call(patch, 'sdkPath')) store.settings.sdkCliPath = patch.sdkPath || null;
      if (Object.prototype.hasOwnProperty.call(patch, 'showCommand')) store.settings.sdkShowCommand = !!patch.showCommand;
      store.save();
      return {
        sdkPath: store.settings.sdkCliPath || store.settings.sdkPath || null,
        showCommand: !!store.settings.sdkShowCommand,
      };
    },
    browseFolder: async (title, defaultPath) => {
      const res = await dialog.showOpenDialog(win, { title, properties: ['openDirectory'], defaultPath: defaultPath || undefined });
      return res.canceled || !res.filePaths.length ? null : res.filePaths[0];
    },
    openPath: (p) => shell.openPath(p),
    // Web pages only: never a file:, a custom protocol or anything else the
    // OS would hand to a program.
    openExternal: (url) => (isWebUrl(url) ? shell.openExternal(url) : Promise.reject(new Error('Blocked URL.'))),
    // The SDK's update answer is cached in OUR store, so the host badge and
    // the hosted page's own line read one cache and cost one fetch an hour.
    getUpdateCache: () => store.settings.sdkUpdate || null,
    setUpdateCache: (c) => { store.settings.sdkUpdate = c; store.save(); },
  });

  // A window resize must not leave the hosted view at yesterday's size; the
  // renderer re-measures and pushes a new rect.
  win.on('resize', () => { try { sendEvent({ type: 'sdk-link-remeasure' }); } catch (_) {} });
  win.on('closed', () => { try { sdkLink.teardown(); } catch (_) {} });
}

// The embedded Nexus <webview> is untrusted remote content. We never expose app
// IPC to it; instead the MAIN process watches every webview's navigations for the
// nxm:// link the "Mod Manager Download" button emits, and routes it into the
// same install pipeline the OS protocol handler uses (handleNxm). This is what
// lets a non-premium user download without leaving the app — the website mints
// the signed nxm link from their logged-in session, exactly as in a real browser.
app.on('web-contents-created', (_e, contents) => {
  // No page — ours, the SDK's or Nexus's — gets to pick a Bluetooth device.
  lockWebContentsDevices(contents);
  // The only <webview> the app has is the Nexus panel: whatever asks to
  // attach one gets that panel's isolation (no preload, no Node, sandboxed,
  // the persist:nexus session) or is refused.
  contents.on('will-attach-webview', (e, webPreferences, params) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    if (params.partition !== 'persist:nexus' || !(params.src === 'about:blank' || isNexusPageUrl(params.src))) {
      log('error', `refused to attach a <webview> (partition ${params.partition || 'none'})`);
      e.preventDefault();
    }
  });
  if (contents.getType() !== 'webview') return;
  const catchNxm = (url) => {
    if (typeof url === 'string' && url.startsWith('nxm://')) {
      handleNxm(url);
      return true;
    }
    return false;
  };
  contents.on('will-navigate', (e, url) => { if (catchNxm(url)) e.preventDefault(); });
  contents.on('will-redirect', (e, url) => { if (catchNxm(url)) e.preventDefault(); });
  contents.setWindowOpenHandler(({ url }) => {
    if (catchNxm(url)) return { action: 'deny' };
    // Keep navigation inside the panel; never spawn OS/native windows from Nexus.
    if (isNexusPageUrl(url)) {
      contents.loadURL(url);
    }
    return { action: 'deny' };
  });
});

app.whenReady().then(() => {
  log('info', `app start v${app.getVersion()} on ${process.platform} ${require('os').release()}`);
  // Deny-by-default web permissions for the Nexus panel and the app window
  // (Electron grants everything otherwise). An nxm:// that reaches the OS
  // handoff instead of will-navigate is routed to handleNxm in-process. See
  // lib/web-permissions.js.
  try { configureWebPermissions(session, { log, onNxm: (url) => handleNxm(url) }); } catch (err) { log('error', `web permission setup failed: ${err.message}`); }
  // Nexus Mods application identification on Chromium's own requests to Nexus
  // hosts too (thumbnails in the app window, the embedded Nexus panel): both
  // sessions add Application-Name and Application-Version. The app's API
  // traffic carries them through lib/nexus-http.js nexusFetch().
  try {
    const ident = nexusHttp.appHeaders();
    nexusHttp.addIdentityToWebSession(session.defaultSession);
    // The panel also gets Chrome's Sec-CH-UA hints on navigations and worker
    // requests that lack them (lib/nexus-browser.js).
    nexusHttp.addIdentityToWebSession(session.fromPartition('persist:nexus'), { extraHeaders: nexusBrowser.withClientHints });
    log('info', `nexus identification: Application-Name="${ident['Application-Name']}" Application-Version="${ident['Application-Version']}"`);
  } catch (err) { log('error', `Nexus identification headers could not be set on the web sessions: ${err.message}`); }
  // The panel's refused Nexus subresources (4xx/5xx), counted per page load so
  // the panel can tell a partly blocked page apart and the support report can
  // name it. Observation only: nothing is changed or cancelled.
  try {
    session.fromPartition('persist:nexus').webRequest.onCompleted({ urls: nexusHttp.NEXUS_WEB_URL_PATTERNS }, (d) => {
      if (d.statusCode >= 400 && d.webContentsId && d.resourceType !== 'mainFrame') panelDiary.subresource(d.webContentsId, d.url, d.statusCode);
    });
  } catch (err) { log('error', `nexus panel error counting could not be set up: ${err.message}`); }
  // Did the panel's saved cookies (the Nexus sign-in) survive the restart?
  checkPanelCookieStore().catch((err) => log('warn', `nexus panel: cookie store check failed (${err.message})`));
  // Load the stored OAuth tokens — and throw away any credential an older
  // build left behind.
  try { initNexusAuth(); } catch (err) { log('error', `Nexus sign-in state could not be read: ${err.message}`); }
  // Archive lives in the game folder (or the custom location) — migrate any
  // app-side content there, then restore from it when this store is fresh.
  try { ensureStorage(); } catch (err) { log('error', `archive setup failed: ${err.message}`); }
  // No credential in a settings copy outside the app's own settings file.
  try { scrubSecretsFromDisk(); } catch (_) {}
  try { eaAppDetected = ea.eaAppPresent(); } catch (_) {}
  // EA-compat community list: fetch now and refresh every 30 minutes; a state
  // push follows so freshly flagged mods surface without a restart.
  const refreshCompat = () => ea.refreshCompat().then(() => sendEvent({ type: 'state', state: fullState() })).catch(() => {});
  setTimeout(refreshCompat, 3000);
  setInterval(() => refreshCompat(), 30 * 60 * 1000);
  // Auto-detect game on first run.
  if (!store.settings.gamePath) {
    const det = steam.detectGame(null);
    if (det.found) {
      store.settings.gamePath = det.gamePath;
      store.save();
    }
  }
  createWindow();
  // One-time explanation for anyone upgrading from a build that stored a
  // credential of its own.
  if (legacyCredentialsDropped) {
    onWindowLoad(() => sendEvent({
      type: 'toast',
      kind: 'warn',
      message: 'Nexus Mods sign-in has changed. Sign in with your Nexus account in Settings to restore downloads and update checks.',
    }));
  }
  // Handle an nxm:// link this instance was launched with.
  const url = nxmFromArgv(process.argv);
  if (url) onWindowLoad(() => handleNxm(url));
  // Launcher self-update banner — and, from the same file, where to GET the
  // Mod SDK (refreshLauncherUpdate persists the `sdk` block and pushes it to
  // the renderer). Re-run hourly, the same cadence as every other check, so a
  // link the operator flips lands without a restart.
  onWindowLoad(() => refreshLauncherUpdate({ banner: true }).catch(() => {}));
  setInterval(() => {
    if (win && !win.isDestroyed()) refreshLauncherUpdate({ force: true, banner: true }).catch(() => {});
  }, UPDATE_CHECK_MS);
  // ZCSDK Runtime: learn the newest GitHub release (the Settings card and the
  // install path use it); nudge once per version when an installed runtime is
  // behind it.
  onWindowLoad(async () => {
    const remote = await zcsdkRt.latestRuntime();
    if (!remote) return;
    const st = engine.zcsdkStatus();
    if (st.available && st.available.source === 'github') sendEvent({ type: 'state', state: fullState() });
    if (st.installed && st.updateAvailable && store.settings.zcsdkNoticedVersion !== remote.version) {
      store.settings.zcsdkNoticedVersion = remote.version;
      store.save();
      sendEvent({ type: 'toast', message: `ZCSDK Runtime ${remote.version} is available — update it from Settings → ZCSDK Runtime.` });
    }
  });
  // retoc: learn the newest GitHub release; nudge once per version.
  // UE4SS for Star Wars Zero Company (Nexus mod 9): at startup and hourly,
  // the same cadence as every other check. Updates itself when that is on and
  // possible, otherwise says so; a stock/unknown UE4SS gets the switch notice.
  onWindowLoad(async () => {
    maybeCheckUe4ss().catch(() => {});
    await retocDl.refreshLatest();
    const ru = retocDl.updateInfo(engine.retocStatus().version);
    if (ru.available && store.settings.retocNoticedVersion !== ru.latest) {
      store.settings.retocNoticedVersion = ru.latest;
      store.save();
      sendEvent({ type: 'toast', message: `retoc ${ru.latest} is out (you have ${ru.installed}) — update it from Settings → retoc.` });
    }
  });
  setInterval(() => { if (win && !win.isDestroyed()) maybeCheckUe4ss().catch(() => {}); }, UPDATE_CHECK_MS);
  // Fresh store + existing archive → restore mods/profiles/vault from it.
  onWindowLoad(async () => {
    const results = await autoRestoreFromArchive();
    if (results) {
      sendEvent({ type: 'state', state: fullState() });
      sendEvent({
        type: 'toast',
        message: `Restored from the mod archive: ${results.imported.length} mod(s), ${results.profiles} profile(s), ${results.vault} archived version(s).`,
      });
      if (results.kept && results.kept.length) {
        sendEvent({ type: 'toast', kind: 'warn', message: `Left disabled: ${results.kept.join(', ')} — the game already holds different files for them (e.g. a newer build), so they were not overwritten.` });
      }
    }
    // One-time automatic existing-mods scan after the first game connection —
    // the review dialog opens by itself when there is anything to adopt.
    if (!store.settings.firstScanDone && store.settings.gamePath) {
      store.settings.firstScanDone = true;
      store.save();
      try {
        const found = engine.scanUnmanaged().length
          + engine.scanOrphanLibraries().length
          + detectManagerSources().length;
        if (found > 0) {
          log('info', `first scan found ${found} existing mod source(s)`);
          sendEvent({ type: 'first-scan', found });
        }
      } catch (err) {
        log('error', `first scan failed: ${err.message}`);
      }
    }
  });
  // Re-assert an update freeze the user turned on (Steam may have rewritten
  // the manifest while it was briefly writable, e.g. during a verify).
  onWindowLoad(() => {
    if (!store.settings.updateFreeze || !store.settings.gamePath) return;
    try {
      const status = steam.updateFreezeStatus(store.settings.gamePath);
      if (status.supported && (!status.frozen || status.behavior !== '1')) {
        steam.setUpdateFreeze(store.settings.gamePath, true);
        log('warn', 'update freeze re-asserted at startup (manifest had been unlocked)');
        sendEvent({ type: 'toast', kind: 'warn', message: 'Game update freeze re-applied — Steam had unlocked the manifest.' });
      }
    } catch (_) {}
  });
  // Startup recovery: redeploy enabled mods whose deployed files went missing,
  // unless the files left in the game were changed outside Mod Command.
  onWindowLoad(() => startupRecovery());
  // Background mod update check: at startup when the last one is over an
  // hour old, then every hour while the app stays open (one Nexus files call
  // per linked mod, one GitHub call per GitHub-linked mod). The Hangar's
  // "Check updates" button runs the same check on demand.
  onWindowLoad(() => maybeCheckUpdates());
  setInterval(() => { if (win && !win.isDestroyed()) maybeCheckUpdates(); }, UPDATE_CHECK_MS);
  // The linked SDK's own update check, on the SAME hourly cadence and with
  // the same 60-minute cache. One small JSON fetch, only when an SDK is
  // linked, and a failure is a state ('unknown'), never a toast.
  onWindowLoad(() => maybeCheckSdkUpdate());
  setInterval(() => { if (win && !win.isDestroyed()) maybeCheckSdkUpdate(); }, UPDATE_CHECK_MS);
});

// Redeploy enabled mods whose deployed files went missing. Under a running
// game (or one that can't be confirmed closed) nothing is touched: it runs
// again once the game has closed.
let startupRecoveryTimer = null;
function startupRecovery() {
  if (!store.settings.gamePath) return;
  if (gameIsRunningOrUnknown()) {
    if (!startupRecoveryTimer) {
      log('info', 'startup recovery waits for the game to close (or until it can be confirmed closed)');
      startupRecoveryTimer = setInterval(() => {
        if (gameIsRunningOrUnknown({ force: true })) return;
        clearInterval(startupRecoveryTimer);
        startupRecoveryTimer = null;
        startupRecovery();
      }, 30000);
      if (startupRecoveryTimer.unref) startupRecoveryTimer.unref();
    }
    healZcsdkRuntime('startup').catch(() => {}); // notifies and waits itself
    return;
  }
  try {
    // Files changed outside Mod Command (e.g. a newer build) are never
    // replaced by the stored copy: those mods come back in `skipped`.
    const { repaired, skipped, addonsDeployed, addonsTakenOut } = engine.repairDeployments();
    // v1.9.22: a switched-off add-on copy (enabled=0) Mod Command 1.0.12 put
    // beside another copy of the same pack folder is taken out — it could hide
    // the add-on from ZC Unlocked. Happens once: the copy is gone afterwards.
    if (addonsTakenOut && addonsTakenOut.length) {
      sendEvent({ type: 'state', state: fullState() });
      sendEvent({
        type: 'toast', kind: 'warn',
        message: `Took Mod Command’s switched-off copy of ${addonsTakenOut.map((a) => `“${a.name}”`).join(', ')} out of the game — another copy of ${addonsTakenOut.length === 1 ? 'that add-on is' : 'those add-ons is'} at ${addonsTakenOut.map((a) => a.other).join(', ')}, and a switched-off copy beside it could hide it from ZC Unlocked. ${addonsTakenOut.length === 1 ? 'The entry stays' : 'The entries stay'} in the library, off; your copy was not touched.`,
      });
    }
    // Add-ons installed before ZC Unlocked was in the game, now that it is.
    if (addonsDeployed && addonsDeployed.length) {
      sendEvent({ type: 'state', state: fullState() });
      sendEvent({ type: 'toast', kind: 'info', message: `ZC Unlocked found — deployed the add-on${addonsDeployed.length === 1 ? '' : 's'} waiting for it: ${addonsDeployed.join(', ')}.` });
    }
    if (repaired.length) {
      log('warn', `startup recovery redeployed: ${repaired.join(', ')}`);
      sendEvent({ type: 'state', state: fullState() });
      sendEvent({ type: 'toast', kind: 'warn', message: `Recovered missing deployed files for: ${repaired.join(', ')}.` });
    }
    if (skipped.length) {
      sendEvent({ type: 'toast', kind: 'warn', message: `Not restored: ${skipped.join(', ')} — the files in the game were changed outside Mod Command (e.g. a newer build), so they were left as they are. To bring the mod up to date in Mod Command, install that build with Hangar Bay → ⊕ Install archive.` });
    }
  } catch (_) {}
  healZcsdkRuntime('startup').catch(() => {});
}

// ZCSDK Runtime self-heal. The runtime is a protected dependency: while
// installed mods need it (they ship a *.zcsdk.lua), it must be present and
// switched on. Runs at startup and after every mod operation; when it finds
// the runtime missing, incomplete or switched off it
//   - switches this app's own copy back on / redeploys its missing files
//     (when that copy is not older than the package available now), or
//   - reinstalls it: silently from the copy bundled with the app, or, when
//     that would need a download (the newest release is on GitHub), only
//     after asking (a 'zcsdk-heal-ask' event; the renderer confirms and runs
//     the normal install).
// Only a runtime this app installed (or still holds records of) is healed —
// a first install stays the user's choice — and never after the user removed
// it (Settings → ZCSDK Runtime → Remove). Files of the runtime that were
// changed outside Mod Command (a newer runtime build) are never replaced.
// With the game running it waits for the game to close, and says so.
let zcsdkHealBusy = false;
let zcsdkHealWait = null;
let zcsdkHealAsked = null;
let zcsdkHealLeftNoted = null;
// Self-heal found runtime files changed outside Mod Command and left them
// alone: say so once per set of parts (it runs after every mod operation).
function zcsdkHealLeftAlone(names) {
  const key = [...names].sort().join('|');
  if (zcsdkHealLeftNoted === key) return;
  zcsdkHealLeftNoted = key;
  sendEvent({ type: 'toast', kind: 'warn', message: `ZCSDK Runtime not restored: the files of ${names.join(' and ')} in the game were changed outside Mod Command (e.g. a newer runtime build), so they were left as they are. To have Mod Command manage the runtime again, use Settings → ZCSDK Runtime → Update / Reinstall.` });
}
// The ZCSDK Runtime in the game now ({ installed, version, bridge, loader }),
// for prepareRuntimeZip's rule that a fallback never installs an older
// bundled copy over it. Either part on disk counts; bridge/loader come from
// the parts' modinfo.json. The runtime version itself is not recorded on disk
// (each part's record carries that part's own version), so it stays null and
// messages name the loader version instead.
function installedZcsdkRuntime() {
  try {
    const parts = engine.zcsdkStatus().parts || {};
    const b = parts.ZCSDKBridge || {};
    const l = parts.ZCSDKLoader || {};
    return { installed: !!(b.present || l.present), version: null, bridge: b.version || null, loader: l.version || null };
  } catch (_) {
    return { installed: true, version: null, bridge: null, loader: null }; // unknown: keep what is there
  }
}
async function healZcsdkRuntime(reason) {
  if (zcsdkHealBusy || !store.settings.gamePath || store.settings.zcsdkRemovedByUser) return null;
  zcsdkHealBusy = true;
  try {
    let first = engine.zcsdkHealPlan(zcsdkRt.availableRuntime());
    // The runtime has none (or not all) of its UE4SS signature files: only a
    // newer release may bring them (the bundled copy can be older) — read
    // latest.json first (cached for an hour) before deciding there is
    // nothing to do.
    const sg = first.action === 'none' && first.reason === 'healthy' ? engine.zcsdkStatus().signatures : null;
    if (sg && (!sg.files.length || sg.installed < sg.files.length)) {
      try { await zcsdkRt.latestRuntime(); } catch (_) {}
      first = engine.zcsdkHealPlan(zcsdkRt.availableRuntime());
    }
    if (first.action === 'none') return null;
    if (!store.settings.zcsdkRuntimeWanted && !store.mods.some((m) => isZcsdkRuntimeRecord(m))) return null;
    if (gameIsRunningOrUnknown()) {
      if (!zcsdkHealWait) {
        log('warn', `ZCSDK Runtime needs restoring (${first.reason}) — waiting for the game to close`);
        sendEvent({ type: 'toast', kind: 'warn', message: 'The ZCSDK Runtime your SDK mods need is missing or switched off. Mod Command restores it as soon as the game is closed.' });
        zcsdkHealWait = setInterval(() => {
          if (gameIsRunningOrUnknown({ force: true })) return;
          clearInterval(zcsdkHealWait);
          zcsdkHealWait = null;
          healZcsdkRuntime('after the game closed').catch(() => {});
        }, 30000);
        if (zcsdkHealWait.unref) zcsdkHealWait.unref();
      }
      return { deferred: true };
    }
    try { await zcsdkRt.latestRuntime(); } catch (_) {} // cached for an hour
    const pkg = zcsdkRt.availableRuntime();
    const plan = engine.zcsdkHealPlan(pkg);
    if (plan.action === 'enable') {
      const { fixed, skipped } = engine.healZcsdkParts(plan.ids);
      if (skipped.length) zcsdkHealLeftAlone(skipped);
      if (!fixed.length) return null;
      log('warn', `ZCSDK Runtime self-heal (${reason}): switched back on / redeployed ${fixed.join(', ')} — ${plan.reason}`);
      sendEvent({ type: 'state', state: fullState() });
      sendEvent({ type: 'toast', kind: 'warn', message: `The ZCSDK Runtime your SDK mods need was switched off or incomplete — restored it (${fixed.join(', ')}).` });
      return { fixed };
    }
    if (plan.action !== 'install') return null;
    if (!pkg) {
      log('error', `ZCSDK Runtime self-heal (${reason}): the runtime is missing and no package is available`);
      sendEvent({ type: 'toast', kind: 'error', message: 'The ZCSDK Runtime your SDK mods need is missing, and no copy is available offline — install it from Settings → ZCSDK Runtime when you are online.' });
      return null;
    }
    // A runtime whose files in the game were changed outside Mod Command (a
    // newer build deployed by the Mod SDK) is not silently reinstalled over.
    const changedOutside = engine.zcsdkPartsChangedOutside();
    if (changedOutside.length) {
      for (const c of changedOutside) {
        log('warn', `ZCSDK Runtime self-heal (${reason}) skipped reinstalling: ${c.name}'s files in the game were changed outside Mod Command (${c.files.slice(0, 3).join(', ')}${c.files.length > 3 ? ', …' : ''})`);
      }
      zcsdkHealLeftAlone(changedOutside.map((c) => c.name));
      return null;
    }
    if (pkg.source === 'github') {
      if (zcsdkHealAsked === pkg.version) return null;
      zcsdkHealAsked = pkg.version;
      log('warn', `ZCSDK Runtime self-heal (${reason}): ${plan.reason} — asking before downloading ${pkg.version} from GitHub`);
      sendEvent({ type: 'zcsdk-heal-ask', version: pkg.version, reason: plan.reason, dependents: plan.dependents, sigsMissing: !!plan.sigsMissing });
      return { asked: true };
    }
    // The bundled zip is checked against its zcsdk-runtime.json pin first.
    const prep = await zcsdkRt.prepareRuntimeZip(pkg, { log });
    const res = await engine.installZcsdkRuntime(prep.zipPath, prep.version);
    store.settings.zcsdkRuntimeWanted = true;
    store.save();
    log('warn', `ZCSDK Runtime self-heal (${reason}): reinstalled the bundled ${pkg.version || 'copy'} (${res.replaced} previous part(s) replaced) — ${plan.reason}`);
    sendEvent({ type: 'state', state: fullState() });
    sendEvent({ type: 'toast', kind: 'warn', message: plan.sigsMissing
      ? `The ZCSDK Runtime's UE4SS signature files were missing (without them UE4SS mods do not run) — reinstalled the runtime (${pkg.version || 'bundled copy'}) to put them back.`
      : `The ZCSDK Runtime your SDK mods need was missing or incomplete — reinstalled it (${pkg.version || 'bundled copy'}).` });
    return { installed: pkg.version };
  } catch (err) {
    log('error', `ZCSDK Runtime self-heal (${reason}) failed: ${err.message}`);
    sendEvent({ type: 'toast', kind: 'error', message: `Could not restore the ZCSDK Runtime: ${err.message}` });
    return null;
  } finally {
    zcsdkHealBusy = false;
  }
}

// Channels after which the runtime self-heal looks again.
const HEAL_AFTER = new Set([
  'set-mod-enabled', 'uninstall-mod', 'set-all-enabled', 'rollback-version', 'apply-profile',
  'adopt-mods', 'apply-ue4ss-order', 'apply-load-order', 'rollback-load-order', 'rename-mod',
  'install-mods', 'install-folder', 'install-dropped', 'update-mod', 'import-manager-folder',
  'nexus-install-file', 'nexus-install-remote', 'github-install', 'fomod-complete',
  'ue4ss-restore', 'install-ue4ss', 'clean-runtime-copy', 'reinstall-zca',
  'nexus-install-optional', 'group-optional', 'ungroup-optional',
]);

// WHERE TO GET THE SDK. Mod Command hard-codes no destination: the operator
// publishes one in the asset repo's launcher-version.json `sdk` block, which
// is the same file that announces Mod Command's own updates, so BOTH downloads
// flip from GitHub to Nexus at launch by editing one published file.
//
// Two sources, in order, and the answer says which it used:
//   'asset-file' — the check that ran this session carried a block
//   'cache'      — settings.sdkAssetLinks, the last block a fetch ever carried
//   'none'       — never fetched one and nothing was saved: no button at all
// Synchronous by contract (sdkLink.status() must never wait on the network).
function getAssetLinks() {
  try {
    const live = cachedLauncherInfo();
    if (live && live.sdk) return { sdk: live.sdk, source: 'asset-file' };
  } catch (_) { /* fall through to the saved copy */ }
  // The saved copy goes through the same parse as a fresh one, so a link an
  // older build persisted is held to today's rules too.
  const saved = store.settings.sdkAssetLinks;
  const sdk = saved ? parseSdkBlock(saved.sdk) : null;
  if (sdk) return { sdk, source: 'cache' };
  return { sdk: null, source: 'none' };
}

// The launcher check, plus everything that rides on it: the update banner, the
// persisted copy of the SDK block (so an offline restart still has the last
// good link), and a push so the "Get the SDK" pitch repaints without a restart.
async function refreshLauncherUpdate({ force = false, banner = false } = {}) {
  const info = await checkLauncherUpdate({ force });
  if (banner && info.available) sendEvent({ type: 'launcher-update', info });
  if (info.sdk) {
    store.settings.sdkAssetLinks = { sdk: info.sdk, at: Date.now() };
    store.save();
  }
  try { sendEvent({ type: 'sdk-links', links: getAssetLinks() }); } catch (_) {}
  return info;
}

async function maybeCheckSdkUpdate() {
  try {
    if (!sdkLink.status().linked) return;
    const info = await sdkLink.checkUpdate({ force: false });
    sdkLink.pushUpdateToView(info);
    sendEvent({ type: 'sdk-update', info });
  } catch (_) { /* never surfaces */ }
}

const UPDATE_CHECK_MS = 60 * 60 * 1000;
let lastUpdateSignature = null;
let updateRetryTimer = null;
let updateHoldUntil = 0;

// Come back when Nexus said to, instead of retrying into a closed door.
function rescheduleUpdateCheck(retryAt, why) {
  const at = Number(retryAt) || 0;
  const delay = Math.min(Math.max(at - Date.now(), 60 * 1000), UPDATE_CHECK_MS);
  updateHoldUntil = Date.now() + delay;
  log('info', `update check: rescheduled for ${nexusHttp.hhmm(updateHoldUntil)} — ${why}`);
  if (updateRetryTimer) clearTimeout(updateRetryTimer);
  updateRetryTimer = setTimeout(() => {
    updateRetryTimer = null;
    if (win && !win.isDestroyed()) maybeCheckUpdates();
  }, delay);
  if (updateRetryTimer.unref) updateRetryTimer.unref();
}

async function maybeCheckUpdates() {
  if (Date.now() < updateHoldUntil) return;
  const last = store.settings.lastUpdateCheck ? Date.parse(store.settings.lastUpdateCheck) : 0;
  if (Date.now() - last < UPDATE_CHECK_MS) return;
  if (!store.mods.some((m) => m.origin && m.origin.type !== 'local')) return;
  try {
    const results = await checkForUpdates({ background: true });
    const held = results.limited || results.skippedNexus;
    if (held) rescheduleUpdateCheck(held.retryAt, held.reason || held.message);
    // Badges refresh every time; the toast only when the set of available
    // updates changed, so an hourly re-check never nags about the same ones.
    const signature = store.mods
      .filter((m) => m.updateInfo && m.updateInfo.available)
      .map((m) => `${m.id}:${m.updateInfo.latest}`)
      .sort()
      .join('|');
    sendEvent({ type: 'state', state: fullState() });
    if (results.updates > 0 && signature !== lastUpdateSignature) {
      sendEvent({ type: 'toast', kind: 'warn', message: `${results.updates} mod update(s) available — see the Hangar Bay.` });
    }
    lastUpdateSignature = signature;
  } catch (_) {}
}

app.on('window-all-closed', () => app.quit());

// ------------------------------------------------------------------ helpers

// { name, isPremium } from the verified access token (or /users/validate.json),
// plus { adult, adultBlurImages, ageVerified } from the account's own Nexus
// content preferences. adult/adultBlurImages reach the renderer in
// fullState().nexus.user; the policy itself lives in adultAllowed().
let nexusUser = null;
let eaAppDetected = false; // probed once at startup (reg.exe is too slow per-state)

// The quota Nexus reports, trimmed for the renderer: counts, and the reset
// times as plain ISO strings. `known` is false until a v1 call has answered.
function compactQuota() {
  const q = nexusHttp.quotaState();
  const win = (w) => ({
    limit: w.limit, remaining: w.remaining,
    resetAt: w.resetAt ? new Date(w.resetAt).toISOString() : null,
  });
  return { known: q.known, hourly: win(q.hourly), daily: win(q.daily), updatedAt: q.updatedAt };
}
const promotedCache = { mods: null, at: 0, authors: [], adult: false };

function fullState() {
  // Mods an older build named after their archive id get a readable name
  // (display only — nothing in the game moves). A no-op once done.
  try { engine.repairLibraryIdNames(); } catch (_) {}
  const detection = steam.detectGame(store.settings.gamePath);
  const ue4ssHooks = store.settings.gamePath ? engine.scanUe4ssHooks() : { entries: [], conflicts: [] };
  const conflicts = store.settings.gamePath ? engine.conflicts(ue4ssHooks) : [];
  const { exe, args } = protocolArgs();
  // Per-mod EA-compat verdicts from the last-fetched community list + modinfo.
  const compat = ea.compatSync();
  const modCompat = {};
  for (const m of store.mods) modCompat[m.id] = ea.evaluateMod(m, compat);
  return {
    // Tokens NEVER cross into the renderer — only whether we have them.
    settings: { ...store.settings, nexusOAuth: undefined, nexusOAuthEncrypted: undefined },
    profiles: store.profiles,
    lastOrderBackup: store.data.lastOrderBackup
      ? { at: store.data.lastOrderBackup.at }
      : null,
    nexus: {
      signedIn: nexusSignedIn(),
      tokensEncrypted: !!store.settings.nexusOAuthEncrypted,
      // Signed in without a secure OS key store: tokens kept in memory only.
      tokensSessionOnly: !!sessionOnlyTokens,
      user: nexusUser ? {
        name: nexusUser.name,
        isPremium: !!nexusUser.isPremium,
        // The account's own Nexus content preferences, for display only.
        adult: !!nexusUser.adult,
        adultBlurImages: !!nexusUser.adultBlurImages,
        ageVerified: !!nexusUser.ageVerified,
      } : null,
      // The one policy answer, decided in main by adultAllowed(). The renderer
      // reads it to describe the state; it never gets to change it.
      adultAllowed: adultAllowed(),
      nxmRegistered: app.isDefaultProtocolClient('nxm', exe, args),
      // What Nexus's own x-rl-* headers last said about the request quota.
      quota: compactQuota(),
    },
    detection: {
      found: detection.found,
      gamePath: detection.gamePath,
      buildId: detection.buildId,
      source: detection.source,
      launcher: detection.launcher,
      proton: detection.proton,
    },
    platform: process.platform,
    eaAppPresent: eaAppDetected,
    storage: {
      root: store.storageRoot,
      custom: !!store.settings.storageDir,
      inGameFolder: !!store.settings.gamePath
        && path.resolve(store.storageRoot) === path.resolve(path.join(store.settings.gamePath, ARCHIVE_DIR_NAME)),
    },
    updateFreeze: {
      wanted: !!store.settings.updateFreeze,
      ...steam.updateFreezeStatus(store.settings.gamePath),
    },
    modCompat,
    ue4ssOrder: store.settings.gamePath ? engine.ue4ssOrderState() : { managed: [], others: [], applied: false },
    // ue4ssFolderNotice: { deployedAs, own } — a UE4SS mod deployed under a
    // folder other than its own folder name (the row offers to move it back).
    // runtimePart / requiredBy: a ZCSDK Runtime part and how many installed
    // SDK mods need it — the row can't be switched off, removed or rolled
    // back while that is > 0 (Settings → ZCSDK Runtime → Remove instead).
    mods: (() => {
      try { engine.migrateUe4ssFolders(); } catch (_) {}
      const deps = engine.runtimeDependents().map((m) => m.name);
      // zcuLane: what ZC Unlocked's own settings.ini / version say about a
      // switched-on add-on in the game — 'menu' (addon_<Folder>=0: off in the
      // ZC Unlocked Menu), 'lane' (addons=0), 'mods' (addons_mods=0 and the
      // pack is outside ZCUnlocked\addons), 'old' (ZC Unlocked older than
      // 1.4.73 and the pack is outside ZCUnlocked\addons), or none.
      const hasAddons = store.settings.gamePath && store.mods.some((m) => m.modType === 'zcu-addon');
      let lane = null;
      try { lane = hasAddons ? engine.zcuAddonLane() : null; } catch (_) {}
      return store.mods.map((m) => {
        let out = m;
        if (m.modType === 'ue4ss-mod') {
          out = {
            ...m,
            ue4ssFolder: engine.ue4ssFolderOf(m),
            ue4ssFolderNotice: engine.ue4ssFolderNotice(m),
            ...(isZcsdkRuntimeRecord(m) ? { runtimePart: true, requiredBy: deps.length, requiredByNames: deps.slice(0, 8) } : {}),
          };
        }
        if (m.modType === 'zcu-addon' && lane && lane.present && m.enabled && (m.deployed || []).length) {
          const outside = engine._addonRoot(m) !== 'addons';
          const why = lane.addonsOff ? 'lane'
            : (outside && lane.oldVersion) ? 'old'
              : (outside && lane.modsOff) ? 'mods'
                : lane.menuOff.includes(addonKeyOf(engine.addonFolderName(m))) ? 'menu' : null;
          if (why) out = { ...out, zcuLane: why, zcuVersion: lane.version || null };
        }
        return out;
      });
    })(),
    conflicts,
    ue4ssHooks,
    // ZC Unlocked add-on paks installed as plain paks (see reinstall-zca).
    zcaMigration: (() => { try { return store.settings.gamePath ? engine.zcaMigration() : []; } catch (_) { return []; } })(),
    // release = what this app last installed (null for a copy placed by hand);
    // origin = which UE4SS is on disk (nexus / stock / unknown / none, see
    // lib/ue4ss.js classifyInstall); pending = an update held back (game running).
    ue4ss: {
      ...engine.ue4ssStatus(), release: store.settings.ue4ssInstalled || null,
      update: ue4ssDl.updateInfo(store.settings.ue4ssInstalled), origin: ue4ssOrigin(),
      autoUpdate: store.settings.ue4ssAutoUpdate !== false, pending: ue4ssPending,
      nexusUrl: ue4ssDl.NEXUS_URL,
    },
    zcsdk: engine.zcsdkStatus(),
    retoc: (() => { const r = engine.retocStatus(); return { ...r, update: retocDl.updateInfo(r.version), installedRecord: store.settings.retocInstalled || null }; })(),
    sevenZip: !!findSevenZip(store.settings.sevenZipPath),
    sevenZipBundled: !store.settings.sevenZipPath && findSevenZip(null) === bundledSevenZip() && !!bundledSevenZip(),
    appId: steam.APP_ID,
    paths: {
      mods: MODS_REL,
      logicMods: LOGIC_MODS_REL,
      win64: WIN64_REL,
      ue4ssMods: UE4SS_MODS_REL,
      // Game Feature plugin mods: SWZeroCompany\Mods\<Plugin>\
      gameMods: GAME_MODS_REL,
      library: store.libraryDir,
    },
  };
}

// Best-effort md5 lookup of a mod's library files against Nexus. Returns the
// hit ({modId, modName, version, fileId, fileName}) or null and applies nothing.
// Only matches files uploaded to Nexus as-is (in practice loose paks); UE4SS
// mods are skipped because their Lua/DLL files never hash-match a Nexus archive.
async function md5Match(mod) {
  // Game Feature plugin mods are skipped for the same reason as UE4SS mods:
  // their files (.uplugin, AssetRegistry.bin, the paks inside Content/Paks) are
  // only ever uploaded inside an archive, so they never hash-match a Nexus file.
  if (!mod || !nexusSignedIn() || mod.modType === 'ue4ss-mod' || mod.modType === 'gfp' || mod.modType === 'zcu-addon') return null;
  for (const f of mod.files.slice(0, 4)) {
    try {
      const hit = await withNexusToken((t) => nexus.md5Lookup(path.join(store.modLibraryDir(mod.id), f.libraryRelative), t));
      if (hit) return hit;
    } catch (_) {}
  }
  return null;
}

// Best-effort Nexus identity via md5. Used by adoption, orphan recovery, and
// foreign-library imports: on a hit it attaches the origin and renames in place.
async function identifyOnNexus(modId) {
  const mod = store.getMod(modId);
  const hit = await md5Match(mod);
  if (!hit) return null;
  engine.setOrigin(mod.id, { type: 'nexus', modId: hit.modId, fileId: hit.fileId, version: hit.version, adopted: true });
  const stored = store.getMod(mod.id);
  stored.version = hit.version;
  if (hit.modName) { try { engine.rename(mod.id, hit.modName); } catch (_) {} }
  store.save();
  return hit;
}

// ---- Name-based matching (fallback for UE4SS mods md5 can't identify) --------
// Split CamelCase and letter/digit runs so glued names ("ZCUnlocked") tokenize.
function deCamel(s) {
  return String(s || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .replace(/(\d)([A-Za-z])/g, '$1 $2');
}
// Normalize a mod title for comparison: drop a trailing "by <author>", version
// numbers, punctuation, glued ZC/ZCOM prefixes, and low-signal / game words.
function normTitle(s) {
  return deCamel(s).toLowerCase()
    .replace(/\bby\s+.+$/, ' ')
    .replace(/\bv?\d+(?:\.\d+)+\b/g, ' ')
    .replace(/\b(?:zc|zcom|swzc)(?=[a-z])/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\b(?:the|for|and|mod|mods|zero|company|zc|zcom|swzc)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function titleTokens(s) { return normTitle(s).split(' ').filter(Boolean); }
// A single distinctive query term to feed Nexus's WILDCARD name search (best
// recall from one token); falls back to the whole normalized title.
function searchQuery(name) {
  const toks = titleTokens(name).filter((t) => t.length >= 3);
  if (!toks.length) return normTitle(name);
  return toks.sort((a, b) => b.length - a.length)[0];
}
// 0..1 similarity of two titles: exact-normalized = 1, a multi-token phrase
// contained in the other = 0.85, otherwise the Dice coefficient of the tokens.
function titleScore(a, b) {
  const na = normTitle(a), nb = normTitle(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ta = titleTokens(a), tb = titleTokens(b);
  const sa = new Set(ta), sb = new Set(tb);
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter += 1;
  const dice = (2 * inter) / (sa.size + sb.size);
  // Containment counts as strong only for a substantial (multi-token) phrase, so
  // a single shared generic word ("unlocked") can't masquerade as a likely match.
  const shorterTokens = na.length <= nb.length ? sa.size : sb.size;
  if (shorterTokens >= 2 && (na.includes(nb) || nb.includes(na))) return Math.max(dice, 0.85);
  return dice;
}
function confOf(score) {
  if (score >= 0.999) return 'exact';
  if (score >= 0.6) return 'strong';
  return 'weak';
}
// ---- File-name matching ------------------------------------------------------
// The loader names an adopted mod after the ARCHIVE it came from ("ZCUnlocked"),
// which is usually nothing like the Nexus page title ("Full Customization Mod…")
// but IS the display name of the mod's uploaded file. So a Nexus file whose
// stem equals the local name identifies the page precisely.
const { FileIndex, stem: fileStem, stemsMatch } = require('./lib/file-index');
function fileStemMatches(localName, file) {
  const want = fileStem(localName);
  if (want.length < 4) return false;
  return [file && file.name, file && file.file_name].some((c) => stemsMatch(fileStem(c), want));
}
// Catalog-wide file-name index (lib/file-index.js), cached in the data dir.
let fileIndex = null;
function getFileIndex() {
  if (!fileIndex) fileIndex = new FileIndex(path.join(store.dataDir, 'nexus-file-index.json'));
  return fileIndex;
}

// A Nexus download is named "<file name> <modId> <version> <ISO stamp> <hash>.zip"
// ("ZCUnlocked 34 1.3.5.1 2026-09-04T05-11Z kZivb0EtP.zip"). When a mod was
// installed from such an archive, the mod id is right there — the single most
// reliable identification we have, and it costs no API call.
function parseNexusArchive(sourceArchive) {
  const m = String(sourceArchive || '').match(/^(.*?)\s+(\d+)\s+(\S+)\s+\d{4}-\d\d-\d\dT\d\d-\d\dZ\s+\S+\.\w+$/);
  return m ? { stem: m[1], modId: Number(m[2]), version: m[3] } : null;
}

// ---- Unified candidate scoring ----------------------------------------------
// Reads everything the record knows — its local name, the archive it came
// from, its author — pulls candidates from every route (md5, archive id, the
// file-name index, title search, author search), then scores each candidate
// by ADDING UP the independent evidence for it. The strongest reason becomes
// its label; the total decides the order. Returns candidates best-first.
const EVIDENCE = {
  md5: 3.0,       // identical file hash
  archive: 3.0,   // Nexus download name carries the mod id
  file: 2.0,      // an uploaded file is named exactly like the local mod/archive
  filepart: 0.7,  // …or similarly
  author: 1.0,    // same author as the record says
  exact: 1.0,     // page title equals the local name
  strong: 0.6,    // title mostly overlaps
  weak: 0.3,      // title partly overlaps
};
const LABEL_RANK = ['md5', 'archive', 'file', 'exact', 'author', 'strong', 'filepart', 'weak'];

async function scoreCandidates(m, index, fileCache) {
  const byId = new Map(); // modId -> { modId, name, author, version, score, reasons:Set }
  const note = (r, reason, weight) => {
    if (!r || !r.modId) return;
    let c = byId.get(r.modId);
    if (!c) { c = { modId: r.modId, name: r.name || `mod ${r.modId}`, author: r.author || '', version: r.version || null, score: 0, reasons: new Set() }; byId.set(r.modId, c); }
    if (c.reasons.has(reason)) return;
    c.reasons.add(reason);
    c.score += weight != null ? weight : EVIDENCE[reason];
    if (!c.name.startsWith('mod ') || !r.name) return;
    c.name = r.name; c.author = c.author || r.author || ''; c.version = c.version || r.version || null;
  };
  const entry = (modId) => (index.entries && index.entries[String(modId)]) || null;

  // Signals from the record itself.
  const localName = m.name || '';
  const archive = m.sourceArchive || '';
  const nexusArchive = parseNexusArchive(archive);
  const archiveStem = archive.replace(/\.(zip|7z|rar|pak)$/i, '');
  const author = (m.author && String(m.author).trim()) || authorFromName(localName);

  // 1) Archive name carries the Nexus mod id.
  if (nexusArchive) {
    const e = entry(nexusArchive.modId);
    if (e) note(e, 'archive');
    else if (nexusSignedIn()) {
      try { const info = await withNexusToken((t) => nexus.modInfo(nexusArchive.modId, t)); note({ modId: nexusArchive.modId, name: info.name, author: info.author, version: info.version }, 'archive'); } catch (_) {}
    }
  }
  // 2) md5 of the library files (loose paks only).
  try { const hit = await md5Match(m); if (hit) note({ modId: hit.modId, name: hit.modName, version: hit.version }, 'md5'); } catch (_) {}
  // 3) File-name index, on the archive name and on the local name.
  for (const q of new Set([nexusArchive ? nexusArchive.stem : archiveStem, localName])) {
    for (const e of index.find(q)) note(e, e.exact ? 'file' : 'filepart');
  }
  // 4) Title search on the local name.
  try {
    const q = searchQuery(localName);
    if (q && q.length >= 2) {
      const res = await nexus.browseMods({ query: q, sort: 'downloads', count: 25, includeAdult: adultAllowed() });
      for (const r of (res.mods || [])) {
        const s = titleScore(localName, r.name);
        if (s >= 0.34) note(r, confOf(s));
      }
    }
  } catch (_) {}
  // 5) Author: the record's author (modinfo) or a trailing "By <name>" — their
  //    mods are few, so each gets a live file check for a name match too.
  if (author) {
    try {
      for (const r of (await nexus.modsByAuthors([author], { includeAdult: adultAllowed() })).slice(0, 10)) {
        note(r, 'author');
        if (!byId.get(r.modId).reasons.has('file') && await modHasMatchingFile(r.modId, localName, fileCache)) note(r, 'file');
      }
    } catch (_) {}
  }
  // Credit author agreement on any candidate found another way.
  if (author) {
    const want = author.toLowerCase();
    for (const c of byId.values()) if (c.author && c.author.toLowerCase() === want) note(c, 'author');
  }

  return [...byId.values()]
    .map((c) => ({ modId: c.modId, name: c.name, author: c.author, version: c.version, score: c.score,
      confidence: LABEL_RANK.find((k) => c.reasons.has(k)) || 'weak', reasons: [...c.reasons] }))
    .sort((a, b) => b.score - a.score);
}
// "ZCUnlocked By SmexyXey" -> "SmexyXey"; null when the name carries no author.
function authorFromName(name) {
  const m = String(name || '').match(/\bby\s+([^()[\]]+?)\s*$/i);
  return m ? m[1].trim() : null;
}
// Does any of this Nexus mod's files stem-match the local name? Best-effort
// (v1 filesList needs a sign-in; any failure = no match); memoised per run so the
// same mod is never fetched twice while one scan/search is underway.
async function modHasMatchingFile(modId, localName, cache) {
  if (!nexusSignedIn()) return false;
  try {
    if (!cache.has(modId)) cache.set(modId, withNexusToken((t) => nexus.filesList(modId, t)));
    const files = await cache.get(modId);
    return (files || []).some((f) => fileStemMatches(localName, f));
  } catch (_) { return false; }
}

// Auto-detected import sources: a previous app-side data folder (pre-archive
// layout), and known locations other managers keep their libraries in.
function detectManagerSources() {
  const out = [];
  const seen = new Set([path.resolve(store.storageRoot).toLowerCase()]);
  const consider = (p, label) => {
    try {
      const resolved = path.resolve(p).toLowerCase();
      if (seen.has(resolved) || !fs.existsSync(p)) return;
      seen.add(resolved);
      const isModCommand = fs.existsSync(path.join(p, 'manager-data.json'));
      let root = p;
      for (const sub of ['library', 'mods', 'Mods']) {
        if (fs.existsSync(path.join(p, sub))) { root = path.join(p, sub); break; }
      }
      let subdirs = 0;
      try { subdirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).length; } catch (_) {}
      if (!isModCommand && !subdirs) return;
      out.push({ path: p, label, kind: isModCommand ? 'modcommand' : 'library', entries: subdirs });
    } catch (_) {}
  };
  // The app-side data folder, when the archive has moved to the game folder.
  if (path.resolve(store.dataDir) !== path.resolve(store.storageRoot)
    && fs.existsSync(path.join(store.dataDir, 'library'))) {
    consider(store.dataDir, 'Previous Mod Command data (app folder)');
  }
  const la = process.env.LOCALAPPDATA;
  if (la) {
    for (const name of ['zcom-mod-manager', 'ZCOM Mod Manager', 'ZCOMModManager']) {
      consider(path.join(la, name), 'ZCOM Mod Manager data');
    }
  }
  return out;
}

function ok(data) { return { ok: true, data }; }
// Error text crossing to the renderer goes through the secret redactor too.
function fail(err) { return { ok: false, error: redactSecrets(err && err.message ? err.message : String(err)) }; }

const handlers = {
  'get-state': async () => fullState(),

  'browse-game-path': async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Locate the Star Wars Zero Company folder',
      properties: ['openDirectory'],
      defaultPath: store.settings.gamePath || 'G:\\SteamLibrary\\steamapps\\common',
    });
    if (res.canceled || !res.filePaths.length) return fullState();
    const p = res.filePaths[0];
    if (!steam.isValidGamePath(p)) {
      throw new Error('That folder does not contain SWZeroCompany\\Binaries\\Win64\\SWZeroCompany.exe.');
    }
    store.settings.gamePath = p;
    store.save();
    ensureStorage(); // the auto archive location follows the game folder
    return fullState();
  },

  'browse-tool-path': async (_e, { key, title, filterName }) => {
    const res = await dialog.showOpenDialog(win, {
      title,
      properties: ['openFile'],
      filters: [{ name: filterName, extensions: ['exe'] }],
    });
    if (!res.canceled && res.filePaths.length) {
      store.settings[key] = res.filePaths[0];
      store.save();
    }
    return fullState();
  },

  'save-settings': async (_e, patch) => {
    delete patch.promotedAuthors; // owner-controlled (lib/featured.js), not a user setting
    // Renames files in the game: only through set-keep-pak-names.
    delete patch.keepOriginalPakNames;
    if ('theme' in patch && !themes.isTheme(patch.theme)) delete patch.theme;
    if ('nexusDownloadVia' in patch && !['panel', 'browser'].includes(patch.nexusDownloadVia)) delete patch.nexusDownloadVia;
    if ('nxmBrowserPrompted' in patch) patch.nxmBrowserPrompted = !!patch.nxmBrowserPrompted;
    Object.assign(store.settings, patch);
    store.save();
    if (patch.theme && win && !win.isDestroyed()) win.setBackgroundColor(themes.themeBackground(patch.theme));
    return fullState();
  },

  'install-mods': async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Install mods (archives or extracted folders)',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Mod archives', extensions: ['zip', '7z', 'rar', 'pak', 'utoc', 'ucas'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (res.canceled || !res.filePaths.length) return { state: fullState(), results: [] };
    return installPaths(res.filePaths);
  },

  'install-folder': async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Install a mod from an extracted folder',
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths.length) return { state: fullState(), results: [] };
    return installPaths(res.filePaths);
  },

  'install-dropped': async (_e, paths) => installPaths(paths),

  'set-mod-enabled': async (_e, { id, enabled, force }) => {
    const mod = engine.setEnabled(id, enabled, force);
    log('info', `${enabled ? 'enabled' : 'disabled'} "${mod.name}"${force ? ' (forced past ownership check)' : ''}`);
    return fullState();
  },
  'uninstall-mod': async (_e, { id, force }) => {
    const name = (store.getMod(id) || {}).name;
    // Optional files go with the mod they belong to.
    const kids = engine.childrenOf(id).length;
    engine.uninstall(id, force);
    log('info', `uninstalled "${name}"${kids ? ` and its ${kids} optional file(s)` : ''}`);
    return fullState();
  },
  'rename-mod': async (_e, { id, name, pack }) => {
    if (pack) engine.renamePack(id, name); else engine.rename(id, name);
    return fullState();
  },

  // Entries installed as plain paks that are ZC Unlocked add-ons (050_ZCA
  // paks, from builds before the add-on type): reinstall them as add-ons —
  //   source 'library' : from their stored copies (only when those carry addon.ini)
  //   source 'file'    : from the add-on edition's archive the player picks
  //   source 'nexus'   : the recorded Nexus mod's Files page opens in the
  //                      panel (any account), the player presses "Mod Manager
  //                      Download" on the add-on edition, and the nxm
  //                      hand-off finishes it
  // The add-on entries go in first; the ~mods copies go only after that.
  'reinstall-zca': async (_e, { ids, source }) => {
    const olds = (ids || []).map((id) => store.getMod(id)).filter(Boolean);
    if (!olds.length) throw new Error('Those mods are no longer installed.');
    engine._assertGameClosed('reinstalling a ZC Unlocked add-on');
    if (source === 'library') {
      const out = await engine.reinstallAsAddon(olds.map((m) => m.id), null);
      toastZcaReinstall(out);
      return { done: true, out: zcaOutSummary(out), state: fullState() };
    }
    if (source === 'file') {
      const res = await dialog.showOpenDialog(win, {
        title: `The add-on edition of ${olds[0].name}${olds.length > 1 ? ` and ${olds.length - 1} more` : ''} (the archive with addon.ini)`,
        properties: ['openFile'],
        filters: [{ name: 'Mod archives', extensions: ['zip', '7z', 'rar'] }, { name: 'All files', extensions: ['*'] }],
      });
      if (res.canceled || !res.filePaths.length) return { canceled: true, state: fullState() };
      const out = await engine.reinstallAsAddon(olds.map((m) => m.id), res.filePaths[0]);
      toastZcaReinstall(out);
      return { done: true, out: zcaOutSummary(out), state: fullState() };
    }
    if (source === 'nexus') {
      const o = olds[0].origin || {};
      if (o.type !== 'nexus' || !o.modId) throw new Error(`“${olds[0].name}” has no Nexus source recorded — choose the add-on edition’s archive instead.`);
      // Every account (Premium too): the recorded file is the one that went
      // in as plain paks, so which file on the page is the add-on edition
      // is the player's pick. The Files page opens in the embedded panel; the
      // player presses "Mod Manager Download" on that file and handleNxm
      // finishes the reinstall with it (nothing is downloaded before that).
      await nexusAccessToken(); // signed in first: the hand-off needs it
      pendingZcaReinstall.set(Number(o.modId), { ids: olds.map((m) => m.id), at: Date.now() });
      return {
        opened: 'embed',
        url: `https://www.nexusmods.com/${nexus.GAME_DOMAIN}/mods/${o.modId}?tab=files`,
        name: olds[0].name,
        state: fullState(),
      };
    }
    throw new Error('Unknown source.');
  },
  // UE4SS mod deployed under a folder other than its own folder name: move it
  // back ("Use original name"), or keep it as it is and hide the notice.
  // The engine refuses it while the game runs (or can't be confirmed closed).
  'use-own-ue4ss-folder': async (_e, { id, force }) => {
    engine.useOwnUe4ssFolder(id, force);
    return fullState();
  },
  'dismiss-ue4ss-folder-notice': async (_e, { id }) => {
    engine.dismissUe4ssFolderNotice(id);
    return fullState();
  },
  // Settings → Behavior → "Keep original pak file names": redeploys every
  // enabled pak/IoStore mod under the new names (progress as toasts). The
  // engine refuses it while the game runs (or can't be confirmed closed).
  'set-keep-pak-names': async (_e, { on }) => {
    let last = 0;
    const res = engine.setKeepOriginalPakNames(!!on, (done, total, name) => {
      if (!name || total < 2 || Date.now() - last < 400) return;
      last = Date.now();
      sendEvent({ type: 'toast', message: `Renaming pak files… ${done + 1} of ${total} (${name})` });
    });
    sendEvent({
      type: 'toast',
      message: `Pak files now keep ${on ? 'their original names' : 'load-order names'}${res.changed ? ` — ${res.changed} mod${res.changed === 1 ? '' : 's'} redeployed` : ''}.`,
    });
    return fullState();
  },
  'apply-load-order': async (_e, { orderedIds }) => {
    engine.applyLoadOrder(orderedIds);
    log('info', `pak load order applied (${orderedIds.length} mod(s))`);
    return fullState();
  },
  'preview-load-order': async (_e, { orderedIds }) => engine.previewLoadOrder(orderedIds),
  'rollback-load-order': async () => { engine.rollbackLoadOrder(); return fullState(); },
  'apply-ue4ss-order': async (_e, { orderedIds }) => {
    engine.applyUe4ssOrder(orderedIds);
    log('info', `UE4SS start order applied (${orderedIds.length} mod(s))`);
    return fullState();
  },
  'confirm-mod-build': async (_e, { id }) => { engine.confirmBuild(id); return fullState(); },

  'fomod-complete': async (_e, { sessionId, selections }) => {
    const mod = await engine.completeFomod(sessionId, selections);
    log('info', `guided install completed: "${mod.name}" (${selections.length} file rule(s))`);
    return { state: fullState(), name: mod.name, modType: mod.modType, warnings: mod.warnings || [] };
  },
  'fomod-cancel': async (_e, { sessionId }) => { engine.cancelFomod(sessionId); return true; },
  'fomod-image': async (_e, { sessionId, path: rel }) => {
    const session = engine.fomodSession(sessionId);
    const fomod = require('./lib/fomod');
    return fomod.readImage(session.root, session.fomodBase, rel);
  },

  'launch-game': async () => {
    const detection = steam.detectGame(store.settings.gamePath);
    if (!detection.found) throw new Error('Game not located. Set the game folder in Settings.');
    if (detection.launcher === 'ea') {
      // EA App edition: no steam:// route. Launch the exe directly (the EA App
      // background service handles online features when it is running).
      if (process.platform !== 'win32') throw new Error('The EA App edition can only be launched on Windows.');
      const child = spawn(detection.exePath, [], { detached: true, stdio: 'ignore', cwd: path.dirname(detection.exePath) });
      child.unref();
    } else {
      // Always a real Steam launch (overlay/cloud saves; correct under Proton
      // on Linux/Steam Deck). Steam runs its update check on this path — with
      // the update freeze on and an update pending it fails with "Disk write
      // error". DIRECT LAUNCH is the no-update path.
      if (store.settings.updateFreeze && detection.launcher === 'steam') {
        sendEvent({ type: 'toast', kind: 'warn', message: 'Update freeze is on — Steam will run its update check now (it shows "Disk write error" while an update is pending). Use DIRECT LAUNCH to play without updating.' });
      }
      await shell.openExternal(`steam://run/${steam.APP_ID}`);
    }
    if (store.settings.closeOnLaunch) setTimeout(() => app.quit(), 1500);
    return fullState();
  },

  'launch-game-direct': async () => {
    const detection = steam.detectGame(store.settings.gamePath);
    if (!detection.found) throw new Error('Game not located. Set the game folder in Settings.');
    if (process.platform === 'linux') {
      throw new Error('The game is a Windows build — on Linux, launch it through Steam (Proton) instead.');
    }
    spawnGameExe(detection);
    if (store.settings.closeOnLaunch) setTimeout(() => app.quit(), 1500);
    return fullState();
  },

  'open-managed-path': async (_e, { kind }) => {
    const map = {
      game: store.settings.gamePath,
      mods: store.settings.gamePath && path.join(store.settings.gamePath, MODS_REL),
      logicMods: store.settings.gamePath && path.join(store.settings.gamePath, LOGIC_MODS_REL),
      ue4ssMods: store.settings.gamePath && path.join(store.settings.gamePath, UE4SS_MODS_REL),
      gameMods: store.settings.gamePath && path.join(store.settings.gamePath, GAME_MODS_REL),
      library: store.libraryDir,
      data: store.dataDir,
    };
    const p = map[kind];
    if (!p || !fs.existsSync(p)) throw new Error('That folder does not exist yet.');
    await shell.openPath(p);
    return true;
  },

  // Settings -> Nexus Mods -> "Where to finish free downloads" = My web
  // browser: one file's download page in the system browser (where the player
  // is usually signed in already). The URL is built here from the two ids, so
  // the renderer can't open anything else. Its Slow download comes back as
  // nxm:// through the OS handler (second-instance -> handleNxm).
  'open-nexus-file-page': async (_e, { modId, fileId } = {}) => {
    await shell.openExternal(nexus.fileDownloadPage(modId, fileId));
    return true;
  },

  'open-external': async (_e, { url }) => {
    if (!isAllowedExternalUrl(url)) throw new Error('Blocked URL.');
    await shell.openExternal(url);
    return true;
  },

  // Also refreshes where-to-get-the-SDK, because it is the same published file.
  'launcher-update-status': async (_e, opts) => refreshLauncherUpdate({ force: !!(opts && opts.force) }),

  'run-diagnostics': async () => diagnostics(),

  'suggest-load-order': async () => engine.suggestLoadOrder(),

  'save-profile': async (_e, { name }) => { engine.saveProfile(name); return fullState(); },
  'apply-profile': async (_e, { id }) => {
    const { profile, warnings } = await engine.applyProfile(id);
    log('info', `profile "${profile.name}" applied (${warnings.length} note(s))`);
    return { state: fullState(), profileName: profile.name, warnings };
  },

  'set-all-enabled': async (_e, { enabled, force }) => {
    const result = engine.setAllEnabled(enabled, force);
    log('info', `${enabled ? 'enabled' : 'disabled'} all mods (${result.changed} changed, ${result.errors.length} error(s))`);
    return { state: fullState(), result };
  },

  'mod-versions': async (_e, { id }) => engine.listVersions(id),
  'rollback-version': async (_e, { id, entryId }) => {
    const mod = await engine.rollbackVersion(id, entryId);
    log('info', `rolled "${mod.name}" to v${mod.version || 'unversioned'}`);
    return { state: fullState(), name: mod.name, version: mod.version };
  },

  'set-update-freeze': async (_e, { freeze }) => {
    const status = steam.setUpdateFreeze(store.settings.gamePath, freeze);
    store.settings.updateFreeze = !!freeze;
    store.save();
    log('info', `game update freeze ${freeze ? 'ENABLED' : 'disabled'} (manifest ${status.frozen ? 'locked' : 'writable'}, AutoUpdateBehavior=${status.behavior})`);
    return fullState();
  },
  'delete-profile': async (_e, { id }) => { engine.deleteProfile(id); return fullState(); },

  // OAuth sign-in: opens nexusmods.com in the user's own browser and waits for
  // the loopback callback. The app never sees the password, only the tokens.
  'nexus-sign-in': async () => nexusSignIn(),
  // The Cancel button while the app waits for the browser step.
  'nexus-sign-in-cancel': async () => {
    if (!nexusSignInServer) return false;
    log('info', 'nexus sign-in: canceled by the user while waiting for the browser');
    nexusSignInServer.cancel('The Nexus Mods sign-in was canceled.');
    return true;
  },

  'nexus-sign-out': async () => {
    const tokens = nexusTokens;
    nexusSignOutLocal();
    if (tokens) {
      // Best-effort — a revoke that fails must never leave the user signed in here.
      try { await oauth.revoke(tokens.refresh_token); } catch (_) {}
      try { await oauth.revoke(tokens.access_token); } catch (_) {}
    }
    log('info', 'nexus sign-in: signed out (tokens cleared and revocation requested)');
    return fullState();
  },

  // What Nexus's rate-limit headers last reported, for Settings.
  'nexus-quota': async () => compactQuota(),

  // "Verify": ask the API itself who this token belongs to, and re-read the
  // account's content preferences while we are there.
  'nexus-refresh-user': async () => {
    mergeNexusUser(await withNexusToken((t) => nexus.validateToken(t)));
    await refreshNexusPreferences();
    return fullState();
  },
  'register-nxm': async () => {
    const { exe, args } = protocolArgs();
    if (process.platform === 'linux') {
      // Linux: a .desktop entry with the nxm scheme handler, made default via xdg-mime.
      const { execFileSync } = require('child_process');
      const appsDir = path.join(app.getPath('home'), '.local', 'share', 'applications');
      fs.mkdirSync(appsDir, { recursive: true });
      const target = process.env.APPIMAGE || exe;
      const desktop = [
        '[Desktop Entry]', 'Type=Application', 'Name=Zero Company Mod Command',
        `Exec="${target}" %u`, 'Terminal=false', 'NoDisplay=true',
        'MimeType=x-scheme-handler/nxm;', '',
      ].join('\n');
      fs.writeFileSync(path.join(appsDir, 'zero-company-mod-command.desktop'), desktop);
      try { execFileSync('xdg-mime', ['default', 'zero-company-mod-command.desktop', 'x-scheme-handler/nxm'], { stdio: 'ignore', windowsHide: true }); } catch (_) {}
      try { execFileSync('update-desktop-database', [appsDir], { stdio: 'ignore', windowsHide: true }); } catch (_) {}
      app.setAsDefaultProtocolClient('nxm');
      return fullState();
    }
    const okReg = app.setAsDefaultProtocolClient('nxm', exe, args);
    if (!okReg) throw new Error('Windows refused the nxm:// handler registration.');
    // Friendly name for browser "Open …?" dialogs (AssocQueryString checks the
    // FriendlyAppName value before falling back to exe metadata).
    try {
      const { execFileSync } = require('child_process');
      const set = (key, value, data) => execFileSync('reg',
        ['add', key, ...(value ? ['/v', value] : ['/ve']), '/d', data, '/f'], { stdio: 'ignore', windowsHide: true });
      // Browser "Open …?" dialogs pull the name from these (which one varies by
      // browser/version) or from the exe's FileDescription.
      set('HKCU\\Software\\Classes\\nxm', null, 'URL:Mod Command Link');
      set('HKCU\\Software\\Classes\\nxm', 'FriendlyTypeName', 'in Mod Command');
      set('HKCU\\Software\\Classes\\nxm\\shell\\open', 'FriendlyAppName', 'in Mod Command');
      set('HKCU\\Software\\Classes\\nxm\\shell\\open\\command', 'FriendlyAppName', 'in Mod Command');
      set('HKCU\\Software\\Classes\\nxm\\Application', 'ApplicationName', 'in Mod Command');
      set('HKCU\\Software\\Classes\\nxm\\Application', 'ApplicationDescription', 'Zero Company Mod Command');
    } catch (_) { /* cosmetic only */ }
    return fullState();
  },
  'unregister-nxm': async () => {
    const { exe, args } = protocolArgs();
    app.removeAsDefaultProtocolClient('nxm', exe, args);
    return fullState();
  },

  'nexus-browse': async (_e, opts) => {
    // Browsing itself needs no sign-in. Whether adult-tagged mods are in the
    // listing is NEVER the renderer's call: adultAllowed() decides, and any
    // includeAdult that arrived from the renderer is discarded here.
    const result = await nexus.browseMods({ ...(opts || {}), includeAdult: adultAllowed() });
    // Premium accounts can pull download links straight from the API.
    if (nexusSignedIn() && !nexusUser) {
      try { mergeNexusUser(await withNexusToken((t) => nexus.validateToken(t))); } catch (_) {}
    }
    return { ...result, signedIn: nexusSignedIn(), isPremium: !!(nexusUser && nexusUser.isPremium) };
  },

  'nexus-promoted': async () => {
    // Session cache — the featured pool rarely changes. It is also keyed on
    // the adult answer, so signing in or out never serves a stale mix.
    const now = Date.now();
    const adult = adultAllowed();
    if (promotedCache.mods && promotedCache.adult === adult && now - promotedCache.at < 5 * 60 * 1000) return promotedCache;
    const roster = await getPromotedAuthors();
    const mods = await nexus.modsByAuthors(roster, { includeAdult: adult });
    // When the roster can't fill all 3 slots, backfill from the game's top mods.
    let fillers = [];
    if (mods.length < 3) {
      try {
        const top = await nexus.browseMods({ sort: 'downloads', count: 12, includeAdult: adult });
        const promotedIds = new Set(mods.map((m) => m.modId));
        fillers = top.mods.filter((m) => !promotedIds.has(m.modId));
      } catch (_) { /* strip just shows what it has */ }
    }
    Object.assign(promotedCache, { mods, fillers, at: now, authors: roster, adult });
    return promotedCache;
  },

  'nexus-install-remote': async (_e, { modId, name }) => {
    const token = await nexusAccessToken();
    if (!nexusUser) {
      try { mergeNexusUser(await nexus.validateToken(token)); } catch (err) { throw new Error(err.message); }
    }
    if (!nexusUser.isPremium) {
      // Nexus policy: non-premium downloads must start on the website. Rather
      // than leaving the app, we hand the mod's Files URL back to the renderer,
      // which opens it in the embedded Nexus panel; the "Mod Manager Download"
      // button there emits an nxm:// link we catch (see web-contents-created).
      return {
        opened: 'embed',
        url: `https://www.nexusmods.com/${nexus.GAME_DOMAIN}/mods/${modId}?tab=files`,
        name,
      };
    }
    const files = await nexus.filesList(modId, token);
    // More than one current main file (e.g. one per game variant): let the
    // user pick instead of silently taking the newest.
    const mains = nexus.mainFileChoices(files);
    if (mains.length >= 2) {
      return { choose: true, files: mains.map(nexus.versionRow), isPremium: !!nexusUser.isPremium };
    }
    const file = nexus.pickPrimaryFile(files);
    if (!file) throw new Error('That mod has no downloadable main file.');
    const uri = await nexus.downloadLink({ modId, fileId: file.file_id }, token);
    const dest = await nexus.downloadToFile(uri, store.stagingDir, file.file_name, (got, total, dl) => {
      sendEvent({ type: 'progress', key: `nexus:${modId}`, label: name || `mod ${modId}`, received: got, total, ...dl });
    });
    try {
      const origin = {
        type: 'nexus', modId, fileId: file.file_id, version: file.version || null,
        category: file.category_name || 'MAIN', fileName: file.file_name || null,
      };
      const res = await engine.install(dest, { origin, version: file.version || null, packTitle: name || undefined });
      if (res.pendingFomod) {
        forwardFomod(res, name || `mod ${modId}`);
        return { pendingFomod: true, state: fullState() };
      }
      const mods = installedMods(res);
      if (mods.length === 1 && mods[0].id && name) {
        try { engine.rename(mods[0].id, name); } catch (_) {}
      }
      toastAddonAdopted(mods);
      return { installed: true, count: mods.length, state: fullState() };
    } finally {
      fs.rmSync(dest, { force: true });
    }
  },

  'config-list': async () =>
    configs.listConfigFiles(store.settings.gamePath, store.settings.customConfigFiles || []),

  'config-read': async (_e, { path: filePath }) => ({
    content: configs.readConfig(filePath, store.settings.gamePath, store.settings.customConfigFiles || []),
  }),

  'config-save': async (_e, { path: filePath, content }) => {
    const result = configs.saveConfig(filePath, content, store.settings.gamePath, store.settings.customConfigFiles || []);
    return { ...result, list: configs.listConfigFiles(store.settings.gamePath, store.settings.customConfigFiles || []) };
  },

  'config-add-custom': async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Add a config file to the Config Editor',
      properties: ['openFile'],
      filters: [
        { name: 'Config files', extensions: ['ini', 'json', 'txt', 'cfg'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (!res.canceled && res.filePaths.length) {
      const custom = store.settings.customConfigFiles || [];
      const p = res.filePaths[0];
      if (!custom.some((c) => path.resolve(c).toLowerCase() === path.resolve(p).toLowerCase())) {
        custom.push(p);
        store.settings.customConfigFiles = custom;
        store.save();
      }
    }
    return configs.listConfigFiles(store.settings.gamePath, store.settings.customConfigFiles || []);
  },

  'config-remove-custom': async (_e, { path: filePath }) => {
    store.settings.customConfigFiles = (store.settings.customConfigFiles || [])
      .filter((c) => path.resolve(c).toLowerCase() !== path.resolve(filePath).toLowerCase());
    store.save();
    return configs.listConfigFiles(store.settings.gamePath, store.settings.customConfigFiles || []);
  },

  'config-open-folder': async (_e, { path: filePath }) => {
    await shell.showItemInFolder(filePath);
    return true;
  },

  'scan-unmanaged': async () => engine.scanUnmanaged(),

  // "Check again" after a change was refused because the game could not be
  // confirmed closed: a fresh check, skipping the few-second cache.
  'check-game-running': async () => {
    if (!store.settings.gamePath) return { state: 'not-running' };
    const r = steam.gameRunningState(store.settings.gamePath, { force: true });
    return { state: r.state, method: r.method, ms: r.ms };
  },

  'scan-manager-sources': async () => ({
    orphans: engine.scanOrphanLibraries(),
    sources: detectManagerSources(),
    gameRunning: gameIsRunningOrUnknown(),
  }),

  // allowReplace: orphan ids the user ticked knowing they replace an
  // installed mod (the dialog says so and asks again).
  'adopt-mods': async (_e, { ids, allowReplace }) => {
    // Adopting can replace installed mods (a newer copy of one) and claims
    // files in the game: never under a running game.
    const gameState = gameRunningNow();
    if (gameState === 'unknown') throw new Error(`${GAME_UNKNOWN_MESSAGE} (Adopting mods can replace installed ones, whose files the running game would have loaded.) Nothing was changed.`);
    if (gameState !== 'not-running') {
      throw new Error('Close Star Wars Zero Company first — adopting mods can replace installed ones, whose files the running game has loaded. Nothing was changed.');
    }
    const results = [];
    const replaceOk = new Set(Array.isArray(allowReplace) ? allowReplace : []);
    // Orphaned entries in our own library (lost store) re-import directly.
    for (const oid of ids.filter((i) => i.startsWith('orphan:'))) {
      const dirName = oid.slice('orphan:'.length);
      try {
        const mod = await engine.adoptOrphan(dirName, { allowReplace: replaceOk.has(oid) });
        const identified = await identifyOnNexus(mod.id);
        results.push({ ok: true, name: store.getMod(mod.id).name, identified: identified ? identified.modName : null });
      } catch (err) {
        results.push({ ok: false, name: dirName, error: err.message });
      }
    }
    const candidates = engine.scanUnmanaged().filter((c) => ids.includes(c.id));
    for (const candidate of candidates) {
      try {
        const mod = engine.adopt(candidate);
        const identified = await identifyOnNexus(mod.id);
        results.push({ ok: true, name: store.getMod(mod.id).name, identified: identified ? identified.modName : null });
      } catch (err) {
        results.push({ ok: false, name: candidate.name, error: err.message });
      }
    }
    return { results, state: fullState() };
  },

  // Import dialog: delete an orphaned archive entry that is an old copy of a
  // ZCSDK Runtime part (never adoptable). Explicit, one entry at a time.
  'clean-runtime-copy': async (_e, { dirName }) => {
    const r = engine.cleanRuntimeCopy(String(dirName || ''));
    return { state: fullState(), name: r.name, version: r.version };
  },

  'choose-storage-dir': async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Choose the mod archive folder',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: store.storageRoot,
    });
    if (res.canceled || !res.filePaths.length) return fullState();
    store.settings.storageDir = res.filePaths[0];
    store.save();
    const moved = ensureStorage();
    if (moved) sendEvent({ type: 'toast', message: `Mod archive moved to ${moved.root}.` });
    return fullState();
  },

  'reset-storage-dir': async () => {
    store.settings.storageDir = null;
    store.save();
    ensureStorage();
    return fullState();
  },

  'import-manager-folder': async (_e, payload) => {
    let dir = payload && payload.path;
    if (!dir) {
      const res = await dialog.showOpenDialog(win, {
        title: 'Import mods from a mod manager folder',
        properties: ['openDirectory'],
      });
      if (res.canceled || !res.filePaths.length) return { cancelled: true, state: fullState() };
      dir = res.filePaths[0];
    }
    let results;
    if (fs.existsSync(path.join(dir, 'manager-data.json'))) {
      // A Mod Command data/archive folder — full restore with metadata.
      results = await engine.restoreFromData(dir);
      log('info', `restored from ${dir}: ${results.imported.length} mod(s), ${results.profiles} profile(s)`);
    } else {
      // Another manager's library: import each mod folder, then try to
      // reattach Nexus identities so names and updates come back.
      results = await engine.importForeignLibrary(dir);
      let identified = 0;
      for (const id of results.importedIds || []) {
        if (await identifyOnNexus(id)) identified += 1;
      }
      results.identified = identified;
      log('info', `imported ${results.imported.length} mod(s) from foreign library ${dir} (${identified} identified on Nexus)`);
    }
    return { results, state: fullState() };
  },

  'nexus-file-versions': async (_e, { modId }) => {
    const token = await nexusAccessToken();
    const files = await nexus.filesList(modId, token);
    const usable = files
      .filter((f) => !['ARCHIVED', 'DELETED'].includes(f.category_name || ''))
      .sort((a, b) => (b.uploaded_timestamp || 0) - (a.uploaded_timestamp || 0))
      .map(nexus.versionRow);
    if (!nexusUser) { try { mergeNexusUser(await nexus.validateToken(token)); } catch (_) {} }
    return { files: usable, isPremium: !!(nexusUser && nexusUser.isPremium) };
  },

  'nexus-install-file': async (_e, { modId, fileId, name }) => {
    // (ids from the renderer: whole numbers only, so planNexusInstall's ===
    // matches the stored ids and an update replaces instead of duplicating)
    modId = nexus.nexusId(modId, 'mod');
    fileId = nexus.nexusId(fileId, 'file');
    const token = await nexusAccessToken();
    if (!nexusUser) { try { mergeNexusUser(await nexus.validateToken(token)); } catch (err) { throw new Error(err.message); } }
    // Free accounts: the website mints the link. The panel opens at exactly
    // this version's download page; the nxm handoff installs it (handleNxm
    // applies the same planNexusInstall rules as below).
    if (!nexusUser.isPremium) return embedDownload(modId, fileId, name);
    const data = await nexus.filesData(modId, token);
    const file = data.files.find((f) => f.file_id === fileId);
    if (!file) throw new Error('That file is no longer listed on the mod page.');
    const plan = planNexusInstall(modId, fileId, data, file);
    const uri = await nexus.downloadLink({ modId, fileId }, token);
    const dest = await nexus.downloadToFile(uri, store.stagingDir, file.file_name, (got, total, dl) => {
      sendEvent({ type: 'progress', key: `nexus:${modId}`, label: `${name || `mod ${modId}`} ${file.version || ''}`, received: got, total, ...dl });
    });
    try {
      const origin = { type: 'nexus', modId, fileId, version: file.version || null, category: plan.category, fileName: file.file_name || null };
      const replacing = plan.mode === 'replace-parent' || plan.mode === 'replace-child';
      const res = replacing
        ? await engine.replaceOrigin(
          plan.mode === 'replace-child'
            ? { type: 'nexus', modId, fileId: plan.childFileId }
            : { type: 'nexus', modId },
          dest, origin, file.version || null, { parentId: plan.parentId })
        : await engine.install(dest, { origin, version: file.version || null, parentId: plan.parentId, packTitle: name || undefined });
      if (res.pendingFomod) {
        forwardFomod(res, name || `mod ${modId}`);
        return { pendingFomod: true, state: fullState() };
      }
      const mods = installedMods(res);
      if (plan.mode === 'child') nameOptionalChild(mods, plan);
      log('info', `installed ${plan.category} file ${fileId} (v${file.version || '?'}) of nexus mod ${modId}` +
        `${plan.parentId ? ` as an optional file of ${plan.parentId}` : ''}${replacing ? ' (replaced in place — old one vaulted)' : ''}`);
      // A fresh top-level install of one mod takes the card's name, as the
      // Install button does — otherwise it would be named after the pak.
      if (!replacing && !plan.parentId && mods.length === 1 && mods[0].id && name) {
        try { engine.rename(mods[0].id, name); } catch (_) {}
      }
      toastAddonAdopted(mods);
      return {
        installed: true, switched: replacing, optional: !!plan.parentId,
        version: file.version || null, state: fullState(),
      };
    } finally {
      fs.rmSync(dest, { force: true });
    }
  },

  // The optional / update / miscellaneous downloads a mod page offers, with the
  // ones already installed under this mod marked. Never lists MAIN or
  // OLD_VERSION files — those are version switches, and the ⧗ picker owns them.
  'nexus-optional-files': async (_e, { modId }) => {
    // (ids from the renderer go into Nexus URLs: whole numbers only)
    modId = Number(modId);
    if (!Number.isInteger(modId) || modId <= 0) throw new Error('That is not a Nexus mod id.');
    const token = await nexusAccessToken();
    const data = await nexus.filesData(modId, token);
    let modName = null;
    try { modName = (await nexus.modInfo(modId, token)).name || null; } catch (_) {}
    const entries = store.mods.filter((m) => m.origin && m.origin.type === 'nexus' && m.origin.modId === modId);
    const parent = entries.find((m) => !m.parentId) || null;
    const children = parent ? entries.filter((m) => m.parentId === parent.id) : [];
    // A child counts as "this file installed" when it IS that file, or when
    // this file is further along the same update chain.
    const installedAs = (fileId) => {
      const hit = children.find((c) => c.origin.fileId === fileId
        || (c.origin.fileId != null && nexus.updateChain(data.updates, c.origin.fileId).includes(fileId)));
      return hit ? hit.id : null;
    };
    const files = data.files
      .filter((f) => nexus.OPTIONAL_CATEGORIES.has(f.category_name || ''))
      .sort((a, b) => (b.uploaded_timestamp || 0) - (a.uploaded_timestamp || 0))
      .map((f) => ({
        fileId: f.file_id,
        name: f.name,
        version: f.version || null,
        category: f.category_name,
        sizeKb: f.size_kb || f.size || 0,
        uploaded: f.uploaded_timestamp ? new Date(f.uploaded_timestamp * 1000).toISOString() : null,
        description: plainText(f.description),
        installedAs: installedAs(f.file_id),
      }));
    if (!nexusUser) { try { mergeNexusUser(await nexus.validateToken(token)); } catch (_) {} }
    return {
      mod: { name: modName || (parent ? parent.name : `mod ${modId}`) },
      parentId: parent ? parent.id : null,
      files,
      isPremium: !!(nexusUser && nexusUser.isPremium),
    };
  },

  // Install one optional file under an installed mod. Premium downloads
  // directly; a free account gets the mod's Files page in the embedded panel,
  // and the nxm:// its "Mod Manager Download" emits lands as a child through
  // handleNxm (same planNexusInstall rules).
  'nexus-install-optional': async (_e, { modId, fileId, parentId }) => {
    // (ids from the renderer go into Nexus URLs: whole numbers only)
    modId = nexus.nexusId(modId, 'mod');
    fileId = nexus.nexusId(fileId, 'file');
    const token = await nexusAccessToken();
    if (!nexusUser) { try { mergeNexusUser(await nexus.validateToken(token)); } catch (err) { throw new Error(err.message); } }
    const parentMod = parentId ? store.getMod(parentId) : null;
    if (!nexusUser.isPremium) {
      return embedDownload(modId, fileId, parentMod ? parentMod.name : `mod ${modId}`,
        { parentId: parentMod ? parentMod.id : null });
    }
    const data = await nexus.filesData(modId, token);
    const file = data.files.find((f) => f.file_id === fileId);
    if (!file) throw new Error('That file is no longer listed on the mod page.');
    const plan = pinPlanToParent(planNexusInstall(modId, fileId, data, file), modId, fileId, data.updates, parentMod);
    const uri = await nexus.downloadLink({ modId, fileId }, token);
    const dest = await nexus.downloadToFile(uri, store.stagingDir, file.file_name, (got, total, dl) => {
      sendEvent({ type: 'progress', key: `nexus:${modId}:${fileId}`, label: `${file.name || file.file_name}${file.version ? ` v${file.version}` : ''}`, received: got, total, ...dl });
    });
    try {
      const origin = { type: 'nexus', modId, fileId, version: file.version || null, category: plan.category, fileName: file.file_name || null };
      const replaced = plan.mode === 'replace-child' || plan.mode === 'replace-parent';
      const res = replaced
        ? await engine.replaceOrigin(
          plan.mode === 'replace-child'
            ? { type: 'nexus', modId, fileId: plan.childFileId }
            : { type: 'nexus', modId },
          dest, origin, file.version || null, { parentId: plan.parentId })
        : await engine.install(dest, { origin, version: file.version || null, parentId: plan.parentId });
      if (res.pendingFomod) {
        forwardFomod(res, file.name || `mod ${modId}`);
        return { pendingFomod: true, parentId: plan.parentId, state: fullState() };
      }
      const mods = installedMods(res);
      if (plan.parentId) nameOptionalChild(mods, plan);
      log('info', `optional file ${fileId} (${plan.category}, v${file.version || '?'}) of nexus mod ${modId} ` +
        `${replaced ? 'replaced' : 'installed'}${plan.parentId ? ` under ${plan.parentId}` : ' as a top-level entry'}`);
      return {
        installed: true, replaced, parentId: plan.parentId,
        name: plan.fileLabel || (mods[0] && mods[0].name) || file.name,
        count: mods.length, state: fullState(),
      };
    } finally {
      fs.rmSync(dest, { force: true });
    }
  },

  // ------------------------------------------------- grouping mods by hand
  // Not every mod comes from Nexus. A mod the user downloaded and installed
  // themselves can be grouped under another installed mod, and from then on it
  // looks and behaves exactly like an optional file off a mod page: nested row,
  // own switch, off when the parent is off, gone when the parent is uninstalled.
  // Purely local bookkeeping — no Nexus call, no sign-in.

  // Which installed mods may be grouped under this one.
  'groupable-mods': async (_e, { parentId }) => {
    const parent = store.getMod(parentId);
    if (!parent) throw new Error('That mod is no longer installed.');
    // Optional files nest one level deep, so anything that is already a child,
    // or already has children of its own, is out.
    const isParent = new Set(store.mods.filter((m) => m.parentId).map((m) => m.parentId));
    const parentNexusId = parent.origin && parent.origin.type === 'nexus' ? parent.origin.modId : null;
    return store.mods
      .filter((m) => {
        if (m.id === parent.id) return false;
        if (m.parentId) return false;
        if (isParent.has(m.id)) return false;
        // Another MAIN file from the SAME Nexus page is a VERSION of this mod
        // (the ⧗ version picker's business), not an extra that rides alongside
        // it — grouping one under the other would be nonsense.
        if (parentNexusId != null && m.origin && m.origin.type === 'nexus'
          && m.origin.modId === parentNexusId
          && (m.origin.category || 'MAIN') === 'MAIN') return false;
        return true;
      })
      .map((m) => ({
        id: m.id,
        name: m.name,
        modType: m.modType,
        version: m.version || null,
        enabled: !!m.enabled,
        origin: {
          type: (m.origin && m.origin.type) || 'local',
          category: (m.origin && m.origin.category) || null,
        },
      }));
  },

  'group-optional': async (_e, { childId, parentId }) => {
    const child = engine.attachChild(childId, parentId);
    const parent = store.getMod(parentId);
    log('info', `grouped "${child.name}" as an optional file of "${parent ? parent.name : parentId}"` +
      `${child.enabled ? '' : ' (switched off — the mod it is grouped under is disabled)'}`);
    return fullState();
  },

  'ungroup-optional': async (_e, { childId }) => {
    const child = engine.detachChild(childId);
    log('info', `ungrouped "${child.name}" — it is a mod of its own again`);
    return fullState();
  },

  // On-demand: find Nexus source candidates for every still-unlinked installed
  // mod and RETURN them for review — nothing is linked here (the renderer walks
  // them one at a time in a wizard and links each pick via 'link-origin'). Two
  // matchers per mod: md5 (the adoption path, loose paks only) and a name search
  // (GraphQL WILDCARD, catches UE4SS mods md5 can't). Scored, sorted best-first.
  'link-mods': async () => {
    const targets = store.mods.filter((m) => !m.origin || m.origin.type === 'local');
    const total = targets.length;
    if (!total) return { checked: 0, suggestions: [], state: fullState() };
    const signedIn = nexusSignedIn();
    const suggestions = [];
    const fileCache = new Map(); // modId -> Promise<files>, shared across the run
    // Catalog-wide file-name index: the one matcher that finds a page from a
    // bare archive name. First build fetches every mod's file list (once a day
    // at most); later runs only refresh mods that changed.
    const index = getFileIndex();
    try {
      const token = signedIn ? await nexusAccessToken() : null;
      await index.refresh(
        token,
        (done, all) => sendEvent({ type: 'progress', label: 'Indexing Nexus file names', received: done, total: all }),
        // One v1 request per changed mod: it stands down the moment Nexus's
        // remaining quota reaches the reserve kept for the user's own actions.
        { shouldContinue: () => nexusHttp.backgroundAllowed() },
      );
      if (index.stoppedEarly) {
        log('info', `file-name index: stopped early — ${index.stoppedEarly.reason}; the next run picks up the rest`);
        sendEvent({ type: 'toast', kind: 'warn', message: 'Nexus Mods request limit reached while indexing file names — matching continues with what is already known.' });
      }
    } catch (_) { /* index stays as it was; the other matchers still run */ }
    let i = 0;
    for (const m of targets) {
      i += 1;
      sendEvent({ type: 'progress', label: 'Matching mods on Nexus', received: i, total });
      let candidates = [];
      try { candidates = await scoreCandidates(m, index, fileCache); } catch (_) { /* one mod failing never stops the scan */ }
      suggestions.push({ id: m.id, name: m.name, modType: m.modType, candidates: candidates.slice(0, 5) });
    }
    const withCands = suggestions.filter((s) => s.candidates.length).length;
    log('info', `link-mods: ${withCands}/${total} unlinked mod(s) have candidate source(s)${signedIn ? '' : ' (signed out — linking needs a Nexus sign-in)'}`);
    return { checked: total, signedIn, suggestions, state: fullState() };
  },

  // Wizard search box: title OR author (anonymous), then flag results whose
  // uploaded file is named like the local mod so the right page stands out.
  'link-search': async (_e, { query, modId } = {}) => {
    const mods = await nexus.searchMods(query, 10, { includeAdult: adultAllowed() });
    const local = modId ? store.getMod(modId) : null;
    const fileCache = new Map();
    const out = [];
    const seen = new Set();
    // The typed term may itself be an archive name ("zcunlocked"): the file
    // index answers that even when no title or author contains it.
    for (const e of getFileIndex().find(query)) {
      seen.add(e.modId);
      out.push({ modId: e.modId, name: e.name, author: e.author, version: e.version, fileMatch: e.exact, filePart: !e.exact });
    }
    for (const r of mods) {
      if (seen.has(r.modId)) continue;
      seen.add(r.modId);
      const fileMatch = local && out.length < 8 ? await modHasMatchingFile(r.modId, local.name, fileCache) : false;
      out.push({ modId: r.modId, name: r.name, author: r.author || '', version: r.version || null, fileMatch });
    }
    out.sort((a, b) => Number(b.fileMatch) - Number(a.fileMatch));
    return out;
  },

  // Detach a mod from its update source (back to LOCAL). setOrigin also clears
  // any pending updateInfo, so a wrong link can't keep prompting for updates.
  'unlink-origin': async (_e, { id }) => {
    const mod = store.getMod(id);
    if (!mod) throw new Error('That mod is no longer installed.');
    const was = mod.origin && mod.origin.type !== 'local'
      ? (mod.origin.type === 'nexus' ? `Nexus mod ${mod.origin.modId}` : mod.origin.repo)
      : null;
    engine.setOrigin(id, { type: 'local' });
    log('info', `unlink-origin: ${mod.name} detached from ${was || 'no source'}`);
    return { unlinked: was, state: fullState() };
  },

  'link-origin': async (_e, { id, type, ref }) => {
    const mod = store.getMod(id);
    if (!mod) throw new Error('That mod is no longer installed.');
    if (type === 'nexus') {
      const m = String(ref).match(/mods\/(\d+)/) || String(ref).match(/^(\d+)$/);
      if (!m) throw new Error('Enter a Nexus mod ID or mod page URL.');
      const modId = Number(m[1]);
      const info = await withNexusToken((t) => nexus.modInfo(modId, t));
      // Assume the installed copy is current; future version bumps get flagged.
      engine.setOrigin(id, { type: 'nexus', modId, fileId: null, version: info.version || null, linked: true });
      const stored = store.getMod(id);
      stored.version = info.version || null;
      store.save();
      return { linked: info.name || `mod ${modId}`, state: fullState() };
    }
    if (type === 'github') {
      if (!/^[\w.-]+\/[\w.-]+$/.test(String(ref))) throw new Error('Pick a repository from the curated list.');
      const release = await github.latestReleaseFor(String(ref));
      engine.setOrigin(id, { type: 'github', repo: String(ref), tag: release ? release.tag : null, linked: true });
      const stored = store.getMod(id);
      if (release) { stored.version = release.tag; store.save(); }
      return { linked: String(ref), state: fullState() };
    }
    throw new Error('Unknown source type.');
  },

  'github-browse': async (_e, opts) => github.listCurated(opts || {}),

  'github-install': async (_e, { fullName }) => {
    // Never the stock UE4SS: Mod Command installs UE4SS only from Nexus mod 9.
    if (/(^|\/)(RE-UE4SS|UE4SS)$/i.test(String(fullName || '')) || /^UE4SS-RE\//i.test(String(fullName || ''))) {
      throw new Error('Mod Command installs UE4SS only from “UE4SS for Star Wars Zero Company” on Nexus Mods — use Settings → UE4SS.');
    }
    const release = await github.latestReleaseFor(fullName);
    if (!release) throw new Error('That repository has no installable release.');
    const choice = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: ['Install', 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      title: 'Install from GitHub?',
      message: `Install ${release.assetName} (${(release.size / 1048576).toFixed(1)} MB)?`,
      detail: `From ${fullName} — release ${release.tag}.\n\nGitHub mods aren't moderated. This repo is on the curated list, but install only from authors you trust.`,
    });
    if (choice.response !== 0) return { cancelled: true };
    const dest = await nexus.downloadToFile(release.assetUrl, store.stagingDir, release.assetName, (got, total, dl) => {
      sendEvent({ type: 'progress', label: fullName, received: got, total, ...dl });
    });
    try {
      const res = await engine.install(dest, {
        origin: { type: 'github', repo: fullName, tag: release.tag },
        version: release.tag,
      });
      if (res.pendingFomod) {
        forwardFomod(res, fullName);
        return { pendingFomod: true, state: fullState() };
      }
      const mods = installedMods(res);
      toastAddonAdopted(mods);
      return { installed: true, count: mods.length, state: fullState() };
    } finally {
      fs.rmSync(dest, { force: true });
    }
  },

  'check-updates': async () => {
    const results = await checkForUpdates();
    return { results, state: fullState() };
  },

  'update-mod': async (_e, { id }) => {
    let mod = store.getMod(id);
    // A part of a pack: the pack is updated as one, from its parent entry.
    if (mod && mod.grouping === 'pack' && mod.parentId && store.getMod(mod.parentId)) {
      const p = store.getMod(mod.parentId);
      mod = { ...p, updateInfo: p.updateInfo && p.updateInfo.available ? p.updateInfo : mod.updateInfo };
    }
    if (!mod || !mod.updateInfo || !mod.updateInfo.available) throw new Error('No update is available for that mod.');
    const origin = mod.origin;
    if (origin.type === 'github') {
      const release = await github.latestReleaseFor(origin.repo);
      if (!release) throw new Error('The new release has no installable archive.');
      const dest = await nexus.downloadToFile(release.assetUrl, store.stagingDir, release.assetName, (got, total, dl) => {
        sendEvent({ type: 'progress', key: `github:${origin.repo}`, label: mod.name, received: got, total, ...dl });
      });
      try {
        const res = await engine.replaceOrigin(
          { type: 'github', repo: origin.repo }, dest,
          { type: 'github', repo: origin.repo, tag: release.tag }, release.tag);
        if (res.pendingFomod) { forwardFomod(res, mod.name); return { pendingFomod: true, state: fullState() }; }
        toastAddonAdopted(installedMods(res));
      } finally {
        fs.rmSync(dest, { force: true });
      }
      return { updated: true, state: fullState() };
    }
    if (origin.type === 'nexus') {
      if (nexusUser && nexusUser.isPremium) {
        // The file the update chain pointed at (so a mod with several file
        // lines never jumps lines); newest main file only as a fallback.
        const token = await nexusAccessToken();
        const data = await nexus.filesData(origin.modId, token);
        // (never for an optional file: the newest MAIN file is another download)
        const isOptional = !!(origin.category && origin.category !== 'MAIN');
        const file = (mod.updateInfo.fileId && data.files.find((f) => f.file_id === mod.updateInfo.fileId))
          || (isOptional ? null : nexus.pickPrimaryFile(data.files));
        if (!file) throw new Error('The updated mod has no downloadable main file.');
        const uri = await nexus.downloadLink({ modId: origin.modId, fileId: file.file_id }, token);
        const dest = await nexus.downloadToFile(uri, store.stagingDir, file.file_name, (got, total, dl) => {
          sendEvent({ type: 'progress', key: `nexus:${origin.modId}:${file.file_id}`, label: mod.name, received: got, total, ...dl });
        });
        try {
          const newVersion = file.version || mod.updateInfo.latest;
          // An optional file (a child, or a top-level entry installed from one)
          // is matched by its FILE id, so updating it never disturbs the mod's
          // main file — and updating the main file never disturbs it.
          const match = isOptional || mod.parentId
            ? { type: 'nexus', modId: origin.modId, fileId: origin.fileId }
            : { type: 'nexus', modId: origin.modId };
          const res = await engine.replaceOrigin(
            match, dest,
            {
              type: 'nexus', modId: origin.modId, fileId: file.file_id, version: newVersion,
              category: file.category_name || origin.category || 'MAIN', fileName: file.file_name || null,
            },
            newVersion, { parentId: mod.parentId || null });
          if (res.pendingFomod) { forwardFomod(res, mod.name); return { pendingFomod: true, state: fullState() }; }
          toastAddonAdopted(installedMods(res));
        } finally {
          fs.rmSync(dest, { force: true });
        }
        return { updated: true, state: fullState() };
      }
      // Free account: the panel opens at the update's own download page (the
      // file the update chain points at); the nxm:// it hands back replaces
      // the mod in place through handleNxm. An optional file's row keeps its
      // parent. No file on record (older update info): the Files page.
      if (!mod.updateInfo.fileId) return { opened: 'embed', url: mod.updateInfo.url, name: mod.name };
      return embedDownload(origin.modId, mod.updateInfo.fileId, mod.name, { parentId: mod.parentId || null });
    }
    throw new Error('That mod has no update source.');
  },

  // UE4SS runtime: ALWAYS "UE4SS for Star Wars Zero Company" from Nexus Mods
  // (mod 9) — the UE4SS build published for this game, with its signatures,
  // loader settings and helpers. The stock upstream build from GitHub is never
  // installed or updated from here. With no payload this installs mod 9's
  // current main file; { nexusFileId } installs one specific file of that page
  // (⧗ Versions, for a game kept on an older build). The same call is the
  // install, the update and the one-click switch away from a stock/unknown
  // UE4SS: only UE4SS's own files are replaced; ue4ss\Mods, mods.txt and the
  // user's settings are kept (lib/mods.js _installUe4ssRuntime).
  //
  // Result, by account: premium → downloaded and installed here; free →
  // { opened:'embed', url, name, hint } for the embedded Nexus page (its "Mod
  // Manager Download" comes back as nxm:// into handleNxm); signed out →
  // { needsSignIn, url, name, nexus } — the renderer offers the sign-in, or
  // shows the page. There is no other source to fall back to.
  'install-ue4ss': async (_e, payload) => {
    if (!store.settings.gamePath) throw new Error('Locate the game folder in Settings first.');
    const wanted = payload && payload.nexusFileId ? Number(payload.nexusFileId) : null;
    let nx = ue4ssDl.cachedNexusLatest();
    if (!nx) { try { nx = await ue4ssDl.refreshNexusLatest(true); } catch (_) { nx = null; } }
    if (!wanted && !(nx && nx.fileId)) {
      throw new Error(`The Nexus page for “${ue4ssDl.NEXUS_NAME}” could not be read right now — check your connection and try again. Mod Command installs UE4SS only from that page.`);
    }
    if (!nexusSignedIn()) {
      return {
        needsSignIn: true, url: ue4ssDl.NEXUS_URL, name: ue4ssDl.NEXUS_NAME,
        nexus: nx ? { version: nx.version || null, testedBuild: nx.testedBuild || null, date: nx.publishedAt || null } : null,
      };
    }
    return installUe4ssFromNexus(wanted || Number(nx.fileId));
  },

  // Settings → UE4SS → Check now: re-read the Nexus page and run the same
  // update step the hourly check runs (auto-update, hold, or notice).
  'ue4ss-check': async () => {
    const outcome = await maybeCheckUe4ss({ force: true });
    return { state: fullState(), outcome };
  },

  // The UE4SS versions picker: every runtime file on the Nexus page (main
  // first, then older uploads), plus the builds kept on this PC.
  'ue4ss-versions': async () => {
    const nexusLatest = await ue4ssDl.refreshNexusLatest(true);
    const installed = store.settings.ue4ssInstalled || null;
    const signedIn = nexusSignedIn();
    if (signedIn && !nexusUser) { try { mergeNexusUser(await withNexusToken((t) => nexus.validateToken(t))); } catch (_) {} }
    const det = steam.detectGame(store.settings.gamePath);
    return {
      installed, origin: ue4ssOrigin(), status: engine.ue4ssStatus(), vault: engine.ue4ssListVault(),
      update: ue4ssDl.updateInfo(installed),
      nexus: nexusLatest, files: ue4ssDl.cachedNexusFiles(), nexusUrl: ue4ssDl.NEXUS_URL,
      signedIn, isPremium: !!(nexusUser && nexusUser.isPremium),
      gameBuild: det.found ? det.buildId : null,
    };
  },

  // Put a kept UE4SS build back (the current one is kept first). The record
  // follows what the kept build was, so a kept stock build shows the switch
  // notice again and a kept Nexus file is tracked for updates again.
  'ue4ss-restore': async (_e, { entryId }) => {
    if (!store.settings.gamePath) throw new Error('Locate the game folder in Settings first.');
    assertGameClosedForUe4ss();
    const cur = currentUe4ssMeta();
    const m = engine.ue4ssRestore(entryId, ue4ssLabel(cur), cur);
    const at = new Date().toISOString();
    if (m.source === 'nexus' && m.fileId) {
      store.settings.ue4ssInstalled = {
        source: 'nexus', modId: ue4ssDl.NEXUS_MOD_ID, fileId: m.fileId, tag: null, name: ue4ssDl.NEXUS_NAME,
        version: m.version || null, asset: m.asset || null, publishedAt: m.publishedAt || null,
        testedBuild: m.testedBuild || null, dllMd5: ue4ssFingerprint().dllMd5 || null, installedAt: at, restored: true,
      };
    } else if (m.source === 'github' || m.source === 'stock' || m.tag || m.asset) {
      store.settings.ue4ssInstalled = { source: 'github', tag: m.tag || null, name: m.name || m.label, asset: m.asset || null, publishedAt: m.publishedAt || null, installedAt: at, restored: true };
    } else {
      store.settings.ue4ssInstalled = null;
    }
    store.save();
    log('info', `UE4SS runtime restored from the kept build ${entryId}`);
    return { state: fullState(), label: m.name || m.label };
  },

  // One-click prerequisite for content mods built with the Zero Company Mod
  // SDK: installs the ZCSDK Runtime (two UE4SS mods) — the newest release from
  // the EnvianMods/ZCSDK-Runtime-Release repo when GitHub is reachable, else
  // the copy bundled in tools/.
  'install-zcsdk-runtime': async () => {
    if (!store.settings.gamePath) throw new Error('Locate the game folder in Settings first.');
    await zcsdkRt.latestRuntime(); // cached for an hour; makes the pick below current
    const pkg = zcsdkRt.availableRuntime();
    if (!pkg) throw new Error('No ZCSDK Runtime package is available — GitHub is unreachable and this build ships without tools/ZCSDKRuntime.zip.');
    // Download (GitHub) and verify the zip's SHA-256 + size before anything is
    // extracted; a mismatch deletes the download and falls back only to a
    // bundled copy that passes its own pin (lib/zcsdk.js prepareRuntimeZip).
    // A refused download with no verified bundled copy throws; the renderer
    // shows that message ("…failed its integrity check and was not installed.").
    if (pkg.source === 'github') sendEvent({ type: 'toast', message: `Downloading ZCSDK Runtime ${pkg.version} from GitHub…` });
    const prep = await zcsdkRt.prepareRuntimeZip(pkg, {
      download: (p) => nexus.downloadToFile(p.url, store.stagingDir, p.asset, (got, total, dl) => {
        sendEvent({ type: 'progress', label: 'ZCSDK Runtime', received: got, total, ...dl });
      }),
      installed: installedZcsdkRuntime(),
      log,
    });
    const { zipPath, version, source, downloaded } = prep;
    if (prep.fallback && !prep.integrityFailed) {
      log('warn', `ZCSDK Runtime ${pkg.version} download failed (${prep.reason}) — installing the bundled ${version || 'copy'} instead`);
      sendEvent({ type: 'toast', kind: 'warn', message: `GitHub download failed — installing the bundled ZCSDK Runtime ${version || ''} instead.` });
    }
    let res;
    try {
      res = await engine.installZcsdkRuntime(zipPath, version);
    } finally {
      if (downloaded) fs.rmSync(downloaded, { force: true });
    }
    if (prep.integrityFailed) sendEvent({ type: 'toast', kind: 'warn', message: 'The ZCSDK Runtime download from GitHub failed its integrity check and was not installed. Installed the bundled copy instead.' });
    store.settings.zcsdkNoticedVersion = version || null;
    // Wanted from now on: self-heal keeps it in place while SDK mods need it.
    store.settings.zcsdkRuntimeWanted = true;
    store.settings.zcsdkRemovedByUser = false;
    store.save();
    const sigs = (res.signatures || []).length;
    log('info', `ZCSDK Runtime ${version || ''} installed from ${source} (${res.replaced} previous cop${res.replaced === 1 ? 'y' : 'ies'} replaced${sigs ? `; ${sigs} UE4SS signature file${sigs === 1 ? '' : 's'} in ue4ss\\UE4SS_Signatures` : ''})`);
    return { state: fullState(), version, source, replaced: res.replaced, signatures: sigs };
  },

  // Settings → ZCSDK Runtime → Remove: both parts together, after the
  // renderer's confirmation (which lists the SDK mods that stop working).
  // Self-heal stays off until the runtime is installed again.
  'remove-zcsdk-runtime': async () => {
    const res = engine.removeZcsdkRuntime();
    store.settings.zcsdkRemovedByUser = true;
    store.save();
    log('info', `ZCSDK Runtime removed (${res.removed.join(', ') || 'nothing managed'})`
      + `${res.signaturesRemoved ? `; ${res.signaturesRemoved} UE4SS signature file(s) removed` : ''}`
      + `${res.leftover.length ? `; left in place (not installed by Mod Command): ${res.leftover.join(', ')}` : ''}`
      + `${res.dependents.length ? `; ${res.dependents.length} SDK mod(s) now lack it` : ''}`);
    return { state: fullState(), ...res, status: undefined };
  },

  // Settings → retoc: check GitHub now / install the newest release into
  // <dataDir>/tools (preferred over the bundled copy from then on).
  'check-retoc': async () => {
    const latest = await retocDl.refreshLatest(true);
    return { state: fullState(), latest, update: retocDl.updateInfo(engine.retocStatus().version) };
  },
  'install-retoc': async () => {
    if (process.platform !== 'win32') throw new Error('retoc updates are Windows-only in this app.');
    const bundledTools = fs.existsSync(path.join(__dirname, 'tools')) ? path.join(__dirname, 'tools')
      : (process.resourcesPath ? path.join(process.resourcesPath, 'tools') : null);
    const r = await retocDl.installLatest(store.dataDir, bundledTools, nexus.downloadToFile, (got, total, dl) => {
      sendEvent({ type: 'progress', label: 'retoc', received: got, total, ...dl });
    });
    store.settings.retocInstalled = { tag: r.tag, version: r.version, asset: r.asset, publishedAt: r.publishedAt, installedAt: new Date().toISOString(), path: r.path };
    store.settings.retocNoticedVersion = r.version;
    if (store.settings.retocPath) store.settings.retocPath = null; // the fresh copy wins over an old manual path
    store.save();
    log('info', `retoc ${r.version} installed from GitHub into ${r.path}`);
    return { state: fullState(), version: r.version, path: r.path };
  },

  // Settings → ZCSDK Runtime → Check for updates: re-reads latest.json now.
  'check-zcsdk-runtime': async () => {
    const remote = await zcsdkRt.latestRuntime({ force: true });
    return { state: fullState(), remote, status: engine.zcsdkStatus() };
  },
};

// Start the game exe directly, bypassing Steam's launch path (and therefore
// its update check). The game calls SteamAPI_RestartAppIfNecessary() on boot;
// without Steam's app-id environment that returns true, the exe exits and
// asks Steam to relaunch it — which runs the update check we wanted to skip
// (measured 2026-09-09: the spawned pid died in <5s and a steam.exe-parented
// copy appeared). With SteamAppId/SteamGameId set, as the Steam client itself
// sets them, the check returns false and the game keeps running under our pid.
function spawnGameExe(detection) {
  const env = detection.launcher === 'steam'
    ? { ...process.env, SteamAppId: String(steam.APP_ID), SteamGameId: String(steam.APP_ID) }
    : process.env;
  const child = spawn(detection.exePath, [], { detached: true, stdio: 'ignore', cwd: path.dirname(detection.exePath), env });
  child.unref();
  return child;
}

// ------------------------------------------------ UE4SS (Nexus mod 9 only)

const GAME_RUNNING_UE4SS = 'Close Star Wars Zero Company first — the running game has UE4SS loaded, so its files cannot be replaced until the game exits.';

function ue4ssFingerprint() {
  if (!store.settings.gamePath) return ue4ssDl.fingerprint(null);
  // The ZCSDK Runtime's own signature files are no evidence of the UE4SS build.
  return ue4ssDl.fingerprint(path.join(store.settings.gamePath, WIN64_REL), { ignoreSignatures: engine.zcsdkSignatureNames() });
}

// Which UE4SS is on disk: { origin: 'none'|'nexus'|'stock'|'unknown', switchable, label, reason, build }.
function ue4ssOrigin() {
  if (!store.settings.gamePath) return { origin: 'none', switchable: false, label: 'game not located', reason: null, build: null };
  return ue4ssDl.classifyInstall(engine.ue4ssStatus(), store.settings.ue4ssInstalled, ue4ssFingerprint(), store.settings.ue4ssNexusFingerprints);
}

// The install record plus what is on disk now, for the vault snapshot.
function currentUe4ssMeta() {
  const cur = store.settings.ue4ssInstalled || null;
  const fp = ue4ssFingerprint();
  const o = ue4ssOrigin();
  return { ...(cur || {}), source: o.origin === 'nexus' ? 'nexus' : (cur && cur.source) || (o.origin === 'stock' ? 'stock' : null), dllMd5: fp.dllMd5 || null, name: (cur && cur.name) || (o.origin !== 'none' ? `UE4SS (${o.label}${fp.dllVersion ? `, ${fp.dllVersion}` : ''})` : null) };
}

// Keep the runtime that is there now, so it can be put back from ⧗ Versions.
function keepCurrentUe4ss() {
  const meta = currentUe4ssMeta();
  const kept = engine.ue4ssSnapshot(ue4ssLabel(meta), meta);
  if (kept) log('info', `UE4SS runtime kept before replacing it: ${kept}`);
  return kept;
}

function ue4ssReportText(r) {
  if (!r) return 'no report';
  return `${r.replaced} runtime file(s) written, ${r.retired} old runtime file(s) retired, mods.txt ${r.modsTxt}, settings: ${r.settings}`
    + `${r.carriedSettings && r.carriedSettings.length ? ` (${r.carriedSettings.join(', ')})` : ''}`
    + `${r.keptUserMods ? `, ${r.keptUserMods} managed mod folder(s) left alone` : ''}`;
}

// Install one file of "UE4SS for Star Wars Zero Company" from its Nexus page.
// Premium: direct download. Free: the embedded Nexus page — its Mod Manager
// Download button hands the file to handleNxm, which recognises the runtime.
async function installUe4ssFromNexus(fileId, { auto = false } = {}) {
  if (!nexusSignedIn()) throw new Error('Sign in to Nexus Mods in Settings first — UE4SS for Star Wars Zero Company is downloaded from Nexus Mods.');
  const token = await nexusAccessToken();
  if (!nexusUser) { try { mergeNexusUser(await nexus.validateToken(token)); } catch (err) { throw new Error(err.message); } }
  if (!nexusUser.isPremium) {
    // The panel opens at this file's own download page (embedDownload).
    return {
      ...embedDownload(ue4ssDl.NEXUS_MOD_ID, fileId, ue4ssDl.NEXUS_NAME),
      hint: 'Press Slow download on the file’s page and Mod Command installs it. Your UE4SS mods, mods.txt and settings are kept.',
    };
  }
  assertGameClosedForUe4ss();
  const files = await nexus.filesList(ue4ssDl.NEXUS_MOD_ID, token);
  const file = files.find((f) => f.file_id === fileId);
  if (!file) throw new Error('That file is no longer listed on the Nexus page.');
  const before = ue4ssOrigin();
  keepCurrentUe4ss();
  const uri = await nexus.downloadLink({ modId: ue4ssDl.NEXUS_MOD_ID, fileId }, token);
  const dest = await nexus.downloadToFile(uri, store.stagingDir, file.file_name, (got, total, dl) => {
    sendEvent({ type: 'progress', key: `nexus:${ue4ssDl.NEXUS_MOD_ID}`, label: `UE4SS (Nexus) ${file.version || ''}`, received: got, total, ...dl });
  });
  let result;
  try {
    result = await engine.install(dest);
    if (result.modType !== 'ue4ss-runtime') throw new Error('The downloaded archive did not contain a UE4SS runtime layout.');
  } finally {
    fs.rmSync(dest, { force: true });
  }
  recordNexusUe4ss({ fileId, version: file.version || null, asset: file.file_name, publishedAt: file.uploaded_timestamp ? new Date(file.uploaded_timestamp * 1000).toISOString() : null });
  ue4ssPending = null;
  const how = auto ? 'updated automatically' : (before.switchable ? `installed, replacing the ${before.label}` : 'installed');
  log('info', `UE4SS for Star Wars Zero Company v${file.version || '?'} (Nexus file ${fileId}) ${how} — ${ue4ssReportText(result.report)}`);
  return { state: fullState(), version: `Nexus v${file.version || '?'}`, source: 'nexus', switchedFrom: before.switchable ? before.origin : null, report: result.report || null };
}

function recordNexusUe4ss({ fileId, version, asset, publishedAt }) {
  // Remember the game build the package states it was tested on, so Settings
  // and Diagnostics can compare it with the installed game even while the Nexus
  // page is unreachable — and UE4SS.dll's MD5, so a UE4SS copied over it later
  // is noticed, and so this build is recognised by its files if the record is lost.
  const page = ue4ssDl.cachedNexusLatest();
  const testedBuild = page && Number(page.fileId) === Number(fileId) ? (page.testedBuild || null) : null;
  const dllMd5 = ue4ssFingerprint().dllMd5 || null;
  store.settings.ue4ssInstalled = {
    source: 'nexus', modId: ue4ssDl.NEXUS_MOD_ID, fileId, tag: null, name: ue4ssDl.NEXUS_NAME,
    version: version || null, asset: asset || null, publishedAt: publishedAt || null, testedBuild, dllMd5,
    installedAt: new Date().toISOString(),
  };
  if (dllMd5) {
    const known = { ...(store.settings.ue4ssNexusFingerprints || {}) };
    known[dllMd5] = { fileId, version: version || null };
    const keys = Object.keys(known);
    for (const k of keys.slice(0, Math.max(0, keys.length - 20))) delete known[k];
    store.settings.ue4ssNexusFingerprints = known;
  }
  store.settings.ue4ssNoticedBuild = String(fileId);
  store.save();
}

// Human label for the runtime build a settings record describes.
function ue4ssLabel(rec) {
  if (!rec) return 'unknown build';
  if (rec.source === 'nexus' && rec.version) return `UE4SS for Zero Company v${rec.version}`;
  return (rec.asset && rec.asset.replace(/\.zip$/i, '')) || rec.name || rec.tag || 'unknown build';
}

// Hourly (and at startup): keep UE4SS current with Nexus mod 9.
//   - a stock / unknown UE4SS: one notice (per build on disk) offering the switch;
//   - a Nexus install behind the page's main file: with "Keep UE4SS up to date
//     automatically" on and a premium account, installed right away while the
//     game is closed; while it runs, the user is told and it is retried every
//     five minutes. Otherwise one notice per new file, with the one-click
//     Update in Settings → UE4SS (free accounts: the Nexus page's Mod Manager
//     Download; signed out: sign in first).
let ue4ssPending = null; // { fileId, version, reason: 'game-running' } while an update is held back
let ue4ssRetryTimer = null;
let ue4ssCheckRunning = false;
async function maybeCheckUe4ss({ force = false } = {}) {
  if (ue4ssCheckRunning || !store.settings.gamePath) return null;
  ue4ssCheckRunning = true;
  try {
    const nx = await ue4ssDl.refreshNexusLatest(force);
    const origin = ue4ssOrigin();
    if (origin.switchable) {
      const key = `${origin.origin}:${ue4ssFingerprint().dllMd5 || origin.label}`;
      if (store.settings.ue4ssSwitchNoticed !== key) {
        store.settings.ue4ssSwitchNoticed = key;
        store.save();
        sendEvent({ type: 'toast', kind: 'warn', message: origin.origin === 'stock'
          ? 'UE4SS installed is the stock build — switch to the Star Wars Zero Company UE4SS (Nexus) in Settings → UE4SS. Your UE4SS mods, mods.txt and settings are kept.'
          : 'Mod Command cannot tell which UE4SS is installed (it has no record of installing it) — switch to the Star Wars Zero Company UE4SS (Nexus) in Settings → UE4SS so it can be kept up to date. Your UE4SS mods, mods.txt and settings are kept.' });
      }
      sendEvent({ type: 'state', state: fullState() });
      return { action: 'switch-notice', origin: origin.origin };
    }
    const u = ue4ssDl.updateInfo(store.settings.ue4ssInstalled, nx);
    if (!nx || origin.origin !== 'nexus' || !u.available) {
      if (ue4ssPending) ue4ssPending = null;
      sendEvent({ type: 'state', state: fullState() });
      return { action: 'none' };
    }
    const auto = store.settings.ue4ssAutoUpdate !== false;
    // At startup the check can run before the account is loaded: validate
    // first, so a premium account is not treated as free on its first check.
    if (nexusSignedIn() && !nexusUser) {
      try { mergeNexusUser(await withNexusToken((t) => nexus.validateToken(t))); } catch (err) { log('warn', `UE4SS update check: could not load the Nexus account (${err.message})`); }
    }
    const premium = nexusSignedIn() && !!(nexusUser && nexusUser.isPremium);
    const noticeOnce = (message, kind = 'warn') => {
      if (store.settings.ue4ssNoticedBuild === u.latest) return;
      store.settings.ue4ssNoticedBuild = u.latest;
      store.save();
      sendEvent({ type: 'toast', kind, message });
    };
    if (auto && premium) {
      if (gameIsRunningOrUnknown()) {
        const first = !ue4ssPending || ue4ssPending.fileId !== nx.fileId;
        ue4ssPending = { fileId: nx.fileId, version: nx.version || null, reason: 'game-running', since: new Date().toISOString() };
        if (first) {
          log('info', `UE4SS ${u.latestBuild} is on Nexus — held back while the game is running`);
          sendEvent({ type: 'toast', kind: 'warn', message: `UE4SS for Star Wars Zero Company ${u.latestBuild} is on Nexus (you have ${u.currentBuild}). Mod Command will update it as soon as the game is closed.` });
        }
        if (ue4ssRetryTimer) clearTimeout(ue4ssRetryTimer);
        ue4ssRetryTimer = setTimeout(() => { ue4ssRetryTimer = null; if (win && !win.isDestroyed()) maybeCheckUe4ss().catch(() => {}); }, UE4SS_RETRY_MS);
        if (ue4ssRetryTimer.unref) ue4ssRetryTimer.unref();
        sendEvent({ type: 'state', state: fullState() });
        return { action: 'held', reason: 'game-running' };
      }
      try {
        const res = await installUe4ssFromNexus(Number(nx.fileId), { auto: true });
        store.settings.ue4ssNoticedBuild = u.latest;
        store.save();
        sendEvent({ type: 'state', state: res.state || fullState() });
        sendEvent({ type: 'toast', message: `UE4SS for Star Wars Zero Company was updated automatically to ${u.latestBuild} (from ${u.currentBuild}). Your UE4SS mods, mods.txt and settings were kept; the previous build is in ⧗ Versions.` });
        return { action: 'updated', version: res.version };
      } catch (err) {
        log('error', `UE4SS automatic update failed: ${err.message}`);
        noticeOnce(`UE4SS ${u.latestBuild} is on Nexus, but the automatic update failed (${err.message}). Update from Settings → UE4SS.`);
        sendEvent({ type: 'state', state: fullState() });
        return { action: 'failed', error: err.message };
      }
    }
    noticeOnce(`UE4SS for Star Wars Zero Company ${u.latestBuild} is on Nexus (you have ${u.currentBuild}). `
      + (!nexusSignedIn() ? 'Sign in to Nexus Mods in Settings, then press Update in Settings → UE4SS.'
        : premium ? 'Press Update in Settings → UE4SS.'
          : 'Press Update in Settings → UE4SS, then Mod Manager Download on the Nexus page.'));
    sendEvent({ type: 'state', state: fullState() });
    return { action: 'notified' };
  } finally {
    ue4ssCheckRunning = false;
  }
}
const UE4SS_RETRY_MS = Number(process.env.ZC_UE4SS_RETRY_MS) > 0 && !app.isPackaged ? Number(process.env.ZC_UE4SS_RETRY_MS) : 5 * 60 * 1000;

async function installPaths(paths) {
  const results = [];
  for (const p of paths) {
    try {
      const res = await engine.install(p);
      if (res.pendingFomod) {
        // The renderer runs the guided steps and finishes via fomod-complete.
        results.push({
          source: path.basename(p), ok: true, pendingFomod: true,
          sessionId: res.sessionId, moduleXml: res.moduleXml, info: res.info, name: res.name,
        });
        continue;
      }
      for (const mod of installedMods(res)) {
        log('info', `installed "${mod.name}" (${mod.modType}) from ${path.basename(p)}`);
        // (the 050_ZCA "no addon.ini" note gets its own toast below)
        const warnings = (mod.warnings || []).filter((w) => !(mod.zcaPaks && w.startsWith('ZC Unlocked add-on pak without addon.ini')));
        results.push({ source: path.basename(p), ok: true, name: mod.name, modType: mod.modType, warnings });
        // Same mod (modinfo title + author) at another version — it joined the
        // existing line instead of becoming a new entry; say what happened.
        const va = mod.versionAction;
        if (va) {
          const v = (x) => (x ? `v${x}` : 'an unversioned copy');
          const message = va.action === 'archived'
            ? `“${mod.name}”: ${v(va.version)} is older than the installed ${v(va.current)}, so it was archived as an alternate version — pick it any time from the ⧗ versions button.`
            : va.action === 'updated'
              ? `“${mod.name}” updated ${v(va.previous)} → ${v(va.version)}; the previous version is kept in ⧗ versions.`
              : `“${mod.name}” ${v(va.version)} reinstalled; the previous copy is kept in ⧗ versions.`;
          log('info', `version-aware install: ${message}`);
          results.push({ source: path.basename(p), ok: true, note: true, name: mod.name, modType: mod.modType, message });
        }
        // A ZC Unlocked add-on with no ZC Unlocked in the game: kept, not deployed.
        if (mod.modType === 'zcu-addon' && mod.needsZcu) {
          results.push({
            source: path.basename(p), ok: true, note: true, name: mod.name, modType: mod.modType,
            message: `“${mod.name}” is a ZC Unlocked add-on and needs ZC Unlocked — install it first. The add-on is kept in the library and is deployed once ZC Unlocked is in the game.`,
          });
        }
        // 050_ZCA paks without addon.ini: kept in the library, off.
        if (mod.zcaPaks) {
          results.push({
            source: path.basename(p), ok: true, note: true, name: mod.name, modType: mod.modType,
            message: zcaKeptOffMessage([mod]),
          });
        }
        // The add-on's pack folder was already in the game (a copy Mod
        // Command did not manage): that copy was taken over and updated in
        // place — no second copy.
        if (mod.modType === 'zcu-addon' && mod.addonAdopted) {
          results.push({
            source: path.basename(p), ok: true, note: true, addonAdopted: true, name: mod.name, modType: mod.modType,
            message: mod.addonAdopted.message,
          });
        }
        // SDK-built content needs the ZCSDK Runtime to be discovered by the game.
        if (mod.zcsdk) {
          const rt = engine.zcsdkStatus();
          if (!rt.healthy) {
            results.push({
              source: path.basename(p), ok: true, note: true, needsZcsdk: true, name: mod.name, modType: mod.modType,
              message: `“${mod.name}” is built with the Zero Company Mod SDK and needs the ZCSDK Runtime, which is ${rt.installed ? 'not active' : 'not installed'}.`,
            });
          }
        }
      }
      if (res.multi) {
        for (const e of res.errors || []) results.push({ source: path.basename(p), ok: false, error: e });
        results.push({
          source: path.basename(p), ok: true, note: true,
          name: path.basename(p), modType: 'multi',
          message: `${res.mods.length} mods found in one archive — each installed as its own entry.`,
        });
      }
    } catch (err) {
      log('error', `install of ${path.basename(p)} failed: ${err.message}`);
      results.push({ source: path.basename(p), ok: false, error: err.message });
    }
  }
  return { state: fullState(), results };
}

function diagnostics() {
  const items = [];
  const add = (level, title, message, fix) => items.push(fix ? { level, title, message, fix } : { level, title, message });
  // Pick up asset lists for IoStore mods installed while retoc was unavailable.
  try {
    const rescanned = engine.refreshPackages();
    if (rescanned) add('info', 'Package scan', `Scanned asset lists for ${rescanned} previously unscanned mod(s).`);
  } catch (_) {}
  const detection = steam.detectGame(store.settings.gamePath);
  if (detection.found) {
    add('good', 'Game installation', `Valid Zero Company layout at ${detection.gamePath}`);
    const launcherLabel = { steam: 'Steam', ea: 'EA App', manual: 'manual / unknown' }[detection.launcher] || 'unknown';
    add(detection.launcher === 'manual' ? 'info' : 'good', 'Game launcher',
      `${launcherLabel} edition${detection.launcher === 'ea' ? (eaAppDetected ? ' (EA App detected on this system)' : ' (EA App itself not detected — launches go directly to the exe)') : ''}`);
    if (detection.manifest) {
      add('good', 'Steam manifest', `Build ID ${detection.buildId}`);
    } else {
      add(detection.buildId ? 'info' : 'warning', 'Game build',
        detection.buildId
          ? `No Steam manifest — tracking the game build by exe fingerprint (${detection.buildId}).`
          : 'Build identity unavailable — compatibility cannot be assessed.');
    }
    // Mods installed under a different game build than the one on disk now.
    const stale = store.mods.filter((m) => m.installedBuild && detection.buildId && m.installedBuild !== detection.buildId);
    if (stale.length) {
      add('warning', 'Game build changed',
        `${stale.length} mod(s) were installed under a different game build and may be incompatible: ` +
        `${stale.map((m) => m.name).join(', ')}. If a mod still works, use its build chip in the Hangar Bay to mark it verified.`);
    } else if (detection.buildId) {
      add('good', 'Game build', 'Every mod was installed (or verified) under the current game build.');
    }
    // EA App compatibility flags.
    const compat = ea.compatSync();
    const flagged = store.mods
      .map((m) => ({ m, v: ea.evaluateMod(m, compat) }))
      .filter((x) => x.v.status === 'incompatible');
    if (detection.launcher === 'ea') {
      const active = flagged.filter((x) => x.m.enabled);
      if (active.length) {
        for (const { m, v } of active) {
          add('warning', 'EA compatibility', `"${m.name}" is flagged as not working on the EA App edition (${v.source === 'modinfo' ? 'per its author' : 'community report'}${v.note ? `: ${v.note}` : ''}).`);
        }
      } else {
        add('good', 'EA compatibility', flagged.length
          ? `No enabled mod is flagged EA-incompatible (${flagged.length} disabled mod(s) are).`
          : 'No installed mod is flagged as EA-incompatible.');
      }
    } else if (flagged.length) {
      add('info', 'EA compatibility', `${flagged.length} installed mod(s) are flagged as Steam-only — relevant if you share your setup with EA App players: ${flagged.map((x) => x.m.name).join(', ')}.`);
    }
    const modsDir = path.join(detection.gamePath, MODS_REL);
    add(fs.existsSync(modsDir) ? 'good' : 'info', '~mods folder',
      fs.existsSync(modsDir) ? 'Present' : 'Created on first packaged-mod install');
    // Game Feature plugin mods: whole folders in SWZeroCompany\Mods, mounted by
    // the game itself. Count the plugin folders there and say how many Mod
    // Command manages, so hand-copied ones are visible (Import can adopt them).
    {
      const gameModsDir = path.join(detection.gamePath, GAME_MODS_REL);
      if (!fs.existsSync(gameModsDir)) {
        add('info', 'Mods folder (plugins)', 'Not present — created on the first Game Feature plugin install.');
      } else {
        let folders = [];
        try {
          folders = fs.readdirSync(gameModsDir, { withFileTypes: true })
            .filter((d) => d.isDirectory())
            .filter((d) => {
              try {
                return fs.readdirSync(path.join(gameModsDir, d.name))
                  .some((f) => f.toLowerCase().endsWith('.uplugin'));
              } catch (_) { return false; }
            })
            .map((d) => d.name);
        } catch (_) {}
        const managedNames = new Set(store.mods
          .filter((m) => m.modType === 'gfp' && m.enabled)
          .map((m) => engine.gfpFolderName(m).toLowerCase()));
        const managed = folders.filter((f) => managedNames.has(f.toLowerCase()));
        const unmanaged = folders.filter((f) => !managedNames.has(f.toLowerCase()));
        if (!folders.length) {
          add('good', 'Mods folder (plugins)', `Present, no plugin folders yet (${GAME_MODS_REL}).`);
        } else {
          add(unmanaged.length ? 'info' : 'good', 'Mods folder (plugins)',
            `Present with ${folders.length} plugin folder${folders.length === 1 ? '' : 's'}: ` +
            `${managed.length} managed by Mod Command, ${unmanaged.length} unmanaged` +
            (unmanaged.length ? ` (${unmanaged.join(', ')}) — Hangar Bay → Import can adopt them so enable/disable, updates and removal are handled here.` : '.'));
        }
      }
    }
    // Update freeze state vs the user's intent.
    const freeze = steam.updateFreezeStatus(store.settings.gamePath);
    if (store.settings.updateFreeze) {
      if (freeze.supported && freeze.frozen && freeze.behavior === '1') {
        add('warning', 'Game update freeze', 'ACTIVE — the game will not auto-update. Play with DIRECT LAUNCH (local exe, no update check). LAUNCH GAME and Steam\'s own Play button run Steam\'s update check, which fails with "Disk write error – appmanifest_2075800.acf" while an update is pending (the freeze blocking the update, not damage). Turn the freeze off to let Steam update; unfreeze before online modes that need the current build.');
      } else if (freeze.supported) {
        add('warning', 'Game update freeze', 'Enabled in Settings but the manifest is not fully locked — toggle it off and on again to re-apply.');
      } else {
        add('info', 'Game update freeze', 'Enabled, but this is not a Steam-manifest install. EA App users: disable automatic game updates in the EA App settings.');
      }
    }
  } else {
    add('error', 'Game installation', 'Not detected. Locate the game folder in Settings (Steam and EA App installs are both scanned).');
  }
  // Linux / Proton / Steam Deck.
  if (process.platform === 'linux') {
    const compatdata = detection.proton && detection.proton.compatdata;
    add(compatdata ? 'good' : 'warning', 'Proton prefix',
      compatdata
        ? `Compat prefix present (${compatdata}).`
        : 'No compatdata prefix for the game yet — run the game once through Steam to create it.');
    const ue4ssState = engine.ue4ssStatus();
    if (ue4ssState.installed) {
      add('info', 'Proton DLL override',
        'UE4SS needs its loader DLL to win over the built-in one under Proton. In Steam → Zero Company → Properties → Launch Options, set: WINEDLLOVERRIDES="dwmapi=n,b" %command% (the manager never edits launch options itself).');
    }
    add('info', 'Steam Deck', 'On Steam Deck, run the manager in Desktop Mode; mods deployed here work in Gaming Mode.');
  }
  const ue4ss = engine.ue4ssStatus();
  {
    // Which UE4SS is installed — the Star Wars Zero Company build from Nexus,
    // the stock build, or one of unknown origin — and for the Nexus build,
    // whether it is current and whether the game build it was tested on is
    // the one this PC runs. A stock/unknown UE4SS gets the one-click switch.
    const u = ue4ssDl.updateInfo(store.settings.ue4ssInstalled);
    const rec = store.settings.ue4ssInstalled;
    const o = ue4ssOrigin();
    const gameBuild = detection.found ? detection.buildId : null;
    const keeps = ' The switch replaces only UE4SS\'s own files — your ue4ss\\Mods, mods.txt and settings stay.';
    if (!ue4ss.installed) {
      add('info', 'UE4SS runtime', `${ue4ss.message} Settings → UE4SS installs “${ue4ssDl.NEXUS_NAME}” from Nexus Mods.`,
        store.settings.gamePath ? { action: 'ue4ss-install', label: 'Install UE4SS (Nexus)' } : null);
    } else if (o.origin === 'stock') {
      add('warning', 'UE4SS runtime', `UE4SS installed is the stock build — switch to the Star Wars Zero Company UE4SS (Nexus). ${o.reason || ''}${keeps}`,
        { action: 'ue4ss-switch', label: 'Switch to the Nexus build' });
    } else if (o.origin === 'unknown') {
      add('warning', 'UE4SS runtime', `Mod Command cannot tell which UE4SS is installed — switch to the Star Wars Zero Company UE4SS (Nexus) so it can be kept up to date. ${o.reason || ''}${keeps}`,
        { action: 'ue4ss-switch', label: 'Switch to the Nexus build' });
    } else {
      let tail = ` Installed: ${ue4ssDl.NEXUS_NAME} from Nexus${o.build ? ` v${o.build}` : ''}.`;
      const tested = (rec && rec.testedBuild) || (u.nexus && u.nexus.testedBuild) || null;
      if (tested) tail += ` Tested on game build ${tested}${gameBuild ? (String(gameBuild) === String(tested) ? ' — matches yours' : ` — yours is ${gameBuild}`) : ''}.`;
      if (u.available) tail += ` Newer file on Nexus: ${u.latestBuild} (you have ${u.currentBuild})${ue4ssPending ? ' — held back while the game is running' : ''}.`;
      else if (u.latest) tail += ' Current.';
      tail += store.settings.ue4ssAutoUpdate !== false ? ' Kept up to date automatically.' : ' Automatic updates are off.';
      add(u.available ? 'warning' : (ue4ss.healthy ? 'good' : 'warning'), 'UE4SS runtime', ue4ss.message + tail,
        u.available ? { action: 'ue4ss-update', label: `Update to ${u.latestBuild}` } : null);
    }
  }
  const zc = engine.zcsdkStatus();
  if (zc.installed || zc.neededBy.length) {
    const needed = zc.neededBy.some((n) => n.enabled);
    add(zc.healthy ? (zc.updateAvailable ? 'info' : 'good') : (needed ? 'warning' : 'info'), 'ZCSDK Runtime', zc.message);
  }
  // ZC Unlocked add-ons need ZC Unlocked (ue4ss\Mods\ZCUnlocked) to load.
  {
    const zcu = engine.zcuStatus();
    if (zcu.addons) {
      if (!zcu.present) {
        add('warning', 'ZC Unlocked add-ons', `${zcu.addons} add-on${zcu.addons === 1 ? ' is' : 's are'} installed, but ZC Unlocked is not in the game (ue4ss\\Mods\\ZCUnlocked) — install ZC Unlocked first.` +
          (zcu.waiting.length ? ` Waiting to be deployed: ${zcu.waiting.map((w) => w.name).join(', ')}.` : ''));
      } else {
        add('good', 'ZC Unlocked add-ons', `${zcu.addons} add-on${zcu.addons === 1 ? '' : 's'} managed in ue4ss\\Mods\\ZCUnlocked\\addons${zcu.packs ? ` (${zcu.packs} as a pack in ue4ss\\Mods)` : ''} (switched-off ones stay in place with enabled=0 — unless another copy of the same folder is in the game, then they are taken out).`);
      }
    }
    // The same pack FOLDER in more than one place ZC Unlocked looks
    // (ZCUnlocked\addons\<Pack>, ue4ss\Mods\<Pack> — bare or a Lua mod —
    // and ue4ss\Mods\<X>\[addons\]<Pack>), managed or not. ZC Unlocked uses
    // ONE of them (higher version=, then the newer addon.ini, then the copy
    // in addons\); name which, and warn when that copy has enabled=0.
    const copies = store.settings.gamePath ? engine.addonCopies() : [];
    const KIND = { addon: 'add-on', bare: 'pack', lua: 'Lua-mod pack', nested: 'inside another mod’s folder' };
    const desc = (c) => `${c.location} (${KIND[c.kind] || c.kind}, ${c.managedId ? `managed as “${c.managedName}”` : 'not managed'}, `
      + `${c.version ? `version=${c.version}` : 'no version='}, ${c.active ? 'on' : 'off: enabled=0'})`;
    const WHY = { version: 'the higher version=', time: 'same version, the newer addon.ini', addons: 'same version and file time, the copy in addons\\', tie: 'no difference — the first one ZC Unlocked finds' };
    for (const g of engine.addonDuplicateGroups(copies)) {
      add('warning', 'Duplicate ZC Unlocked add-on',
        `The add-on folder “${g.winner.folder}” is in ${g.members.length} places: ${g.members.map(desc).join(' and ')}. `
        + `ZC Unlocked uses only one copy of a folder — here ${g.winner.location} (${WHY[g.reason] || g.reason}). `
        + (g.hidden
          ? 'That copy has enabled=0, which hides the add-on completely — remove it (or switch it on) and keep one copy.'
          : 'Keep one copy and remove the rest.'));
    }
    // Different folders with the same name= are different add-ons — both load.
    for (const g of engine.addonSameNameGroups(copies)) {
      add('info', 'ZC Unlocked add-ons with the same name',
        `“${g.name}” is the name= of ${g.members.length} different add-on folders: ${g.members.map((c) => c.location).join(' and ')}. `
        + 'Same display name, different folders — both load (ZC Unlocked tells add-ons apart by folder name).');
    }
    // ZC Unlocked add-on paks installed as plain paks (050_ZCA, no addon.ini).
    for (const g of engine.zcaMigration()) {
      // “HeavyArmor” (050_ZCA_HeavyArmor_P): which add-on each entry is.
      const labels = g.entries.map((e) => `“${/^[0-9a-f]{16}$/i.test(e.name) && e.keys.length ? e.keys.join(', ') : e.name}”${e.paks.length ? ` (${e.paks.join(', ')})` : ''}`);
      add('warning', 'ZC Unlocked add-on installed as paks',
        `${labels.join(', ')} ${g.ids.length === 1 ? 'is a ZC Unlocked add-on that holds' : 'are ZC Unlocked add-ons that hold'} only add-on paks (050_ZCA_…_P) and no addon.ini`
        + `${g.inGame ? ' — deployed to ~mods, where ZC Unlocked never registers them' : ''}. `
        + 'Reinstall as a ZC Unlocked add-on from the banner in the Hangar Bay (or the ⚠ NOT REGISTERED chip on the row).');
    }
    // ZC Unlocked's own switches (its dlls\settings.ini) and its version
    // decide which of those packs it reads at all.
    let lane = null;
    try { lane = store.settings.gamePath ? engine.zcuAddonLane() : null; } catch (_) {}
    if (lane && lane.present && copies.length) {
      const outside = copies.filter((c) => c.layout > 1);
      if (lane.addonsOff) {
        add('warning', 'ZC Unlocked add-ons switched off',
          'ZC Unlocked’s settings.ini (ue4ss\\Mods\\ZCUnlocked\\dlls) has addons=0 — no add-on pack is loaded at all, whatever its own switch says. Set addons=1 there to use them.');
      }
      if (lane.oldVersion && outside.length) {
        add('warning', 'ZC Unlocked too old for these add-ons',
          `ZC Unlocked ${lane.version} reads add-on packs only from ue4ss\\Mods\\ZCUnlocked\\addons\\ — packs anywhere else need ZC Unlocked 1.4.73 or newer and are not loaded: ${outside.map((c) => c.location).join(', ')}. Update ZC Unlocked.`);
      } else if (lane.modsOff && outside.length) {
        add('warning', 'ZC Unlocked add-ons outside its addons folder',
          `ZC Unlocked’s settings.ini has addons_mods=0, so it reads add-on packs only from ue4ss\\Mods\\ZCUnlocked\\addons\\ — these are not loaded: ${outside.map((c) => c.location).join(', ')}. Set addons_mods=1 there to load them.`);
      }
      const menuOff = copies.filter((c) => c.active && lane.menuOff.includes(addonKeyOf(c.folder)));
      if (menuOff.length) {
        add('info', 'ZC Unlocked add-ons off in its menu',
          `Switched off in the ZC Unlocked Menu (addon_<Folder>=0 in its settings.ini — listed there, not loaded): ${[...new Set(menuOff.map((c) => c.folder))].join(', ')}. Switch them on again in the ZC Unlocked Menu in game.`);
      }
    }
  }
  const retoc = engine.retocStatus();
  {
    const ru = retocDl.updateInfo(retoc.version);
    const tail = ru.latest ? (ru.available ? ` Newer release on GitHub: ${ru.latest} — Settings → retoc → Update.` : ` Latest GitHub release: ${ru.latest} — current.`) : '';
    add(retoc.found ? (ru.available ? 'warning' : 'good') : 'info', 'retoc',
      (retoc.found ? `Found at ${retoc.path}${retoc.version ? ` (${retoc.version})` : ''}` : 'Not found (optional — used for IoStore package inspection).') + tail);
  }
  {
    const sz = findSevenZip(store.settings.sevenZipPath);
    add(sz ? 'good' : 'info', '7-Zip',
      sz ? `Available for .7z/.rar archives (${sz === bundledSevenZip() ? 'bundled with Mod Command' : sz})` : 'Not found — only .zip archives can be installed.');
  }
  const missing = store.settings.gamePath ? engine.auditDeployedFiles() : [];
  // Files under names the current settings would not give them (a pak mod
  // still under the other "Keep original pak file names" mode, a UE4SS mod
  // outside its folder).
  const misnamed = store.settings.gamePath ? engine.auditDeployedNames() : [];
  const naming = store.settings.keepOriginalPakNames ? 'original pak file names' : 'load-order pak names';
  if (missing.length) {
    add('warning', 'Deployed files', `${missing.length} deployed file(s) are missing: ${missing.map((m) => m.file).join(', ')}`);
  }
  if (misnamed.length) {
    add('warning', 'Deployed files', `${misnamed.length} mod(s) are not deployed under the names they should have (${naming}): `
      + `${misnamed.map((m) => `${m.modName} — expected ${m.expected}${m.found.length ? `, found ${m.found.join(', ')}` : ''}`).join('; ')}. Disable and re-enable them to redeploy.`);
  }
  if (!missing.length && !misnamed.length) {
    add('good', 'Deployed files', `All enabled mods are fully deployed (${naming}).`);
  }
  const drifted = store.settings.gamePath ? engine.auditChangedDeployments() : [];
  if (drifted.length) {
    add('warning', 'Deployed files', `Deployed files changed outside Mod Command (e.g. a newer build) for: ${drifted.map((d) => d.modName).join(', ')}. Startup recovery leaves them as they are; to bring a mod up to date in Mod Command, install that build with Hangar Bay → ⊕ Install archive.`);
  }
  const duplicates = store.settings.gamePath ? engine.scanDuplicateMods() : [];
  if (duplicates.length) {
    for (const dup of duplicates) {
      const list = dup.members
        .map((m) => `"${m.folder}" (${m.managed ? 'managed' : 'unmanaged'})`)
        .join(' and ');
      add('warning', 'Duplicate mod',
        `The same mod is active under ${dup.members.length} folders: ${list}. ` +
        `Both load at once (double hooks/loops) and can cause frame stutter — keep one and disable/delete the rest.`);
    }
  } else if (store.settings.gamePath) {
    add('good', 'Duplicate mods', 'No mod is installed under more than one active folder.');
  }
  const hookReport = store.settings.gamePath ? engine.scanUe4ssHooks() : { entries: [], conflicts: [] };
  const conflicts = store.settings.gamePath ? engine.conflicts(hookReport) : [];
  const confirmed = conflicts.filter((c) => c.certainty === 'confirmed').length;
  add(conflicts.length ? 'warning' : 'good', 'Conflicts',
    conflicts.length
      ? `${conflicts.length} conflicting mod pair(s) (${confirmed} confirmed by asset overlap) — details below.`
      : 'No incompatibilities detected between enabled mods.');
  if (hookReport.entries.length) {
    const totalHooks = hookReport.entries.reduce((n, e) => n + e.hooks.length, 0);
    const totalKeys = hookReport.entries.reduce((n, e) => n + e.keybinds.length, 0);
    add(hookReport.conflicts.length ? 'warning' : 'good', 'UE4SS hooks',
      hookReport.conflicts.length
        ? `${hookReport.conflicts.length} shared hook/keybind target(s) across active UE4SS mods — see the hook report below.`
        : `${hookReport.entries.length} active UE4SS mod(s) scanned (${totalHooks} hooks, ${totalKeys} keybinds) — no shared targets.`);
  }
  return { items, generatedAt: new Date().toISOString() };
}

// Everything a bug report needs, gathered fresh and scrubbed of personal data.
function buildSupportReport() {
  const detection = steam.detectGame(store.settings.gamePath);
  const hookReport = store.settings.gamePath ? engine.scanUe4ssHooks() : { entries: [], conflicts: [] };
  const conflicts = (store.settings.gamePath ? engine.conflicts(hookReport) : [])
    .map((c) => ({
      ...c,
      aName: (store.getMod(c.aId) || {}).name,
      bName: (store.getMod(c.bId) || {}).name,
    }));
  const compat = ea.compatSync();
  const modCompat = {};
  for (const m of store.mods) modCompat[m.id] = ea.evaluateMod(m, compat);
  return report.buildReport({
    appVersion: app.getVersion(),
    platform: process.platform,
    osRelease: require('os').release(),
    generatedAt: new Date().toISOString(),
    detection,
    eaAppPresent: eaAppDetected,
    settings: store.settings,
    nexusSignedIn: nexusSignedIn(),
    nexusTokensEncrypted: !!store.settings.nexusOAuthEncrypted,
    nexusTokensSessionOnly: !!sessionOnlyTokens,
    nexusAccountType: nexusSignedIn() ? (nexusUser ? (nexusUser.isPremium ? 'Premium' : 'Free') : 'unknown') : null,
    nexusPanelLines: panelDiary.reportLines(),
    mods: store.mods,
    modCompat,
    conflicts,
    hookConflicts: hookReport.conflicts,
    duplicates: store.settings.gamePath ? engine.scanDuplicateMods() : [],
    missingDeployed: store.settings.gamePath ? engine.auditDeployedFiles() : [],
    ue4ssStatus: (() => { const s = engine.ue4ssStatus(); const o = ue4ssOrigin(); return s.installed ? { ...s, message: `${s.message} (${o.label})` } : s; })(),
    zcsdkStatus: engine.zcsdkStatus(),
    retoc: (() => { const r = engine.retocStatus(); return { ...r, update: retocDl.updateInfo(r.version), installedRecord: store.settings.retocInstalled || null }; })(),
    sevenZip: !!findSevenZip(store.settings.sevenZipPath),
    sevenZipBundled: !store.settings.sevenZipPath && findSevenZip(null) === bundledSevenZip() && !!bundledSevenZip(),
    diagItems: diagnostics().items,
    logText: logText(250),
    paths: { gamePath: store.settings.gamePath, dataDir: store.dataDir },
  });
}

handlers['support-report'] = async () => ({ text: buildSupportReport() });

// The panel's cookie-loss marker (lib/nexus-panel.js cookieMarkerCheck): the
// note in the app data says a marker was planted; a missing marker next start
// means the stored cookies were not readable or were deleted.
function cookieMarkerFile() { return path.join(store.dataDir, 'nexus-panel-cookies.json'); }

async function plantCookieMarker(ses) {
  await ses.cookies.set({
    url: nexusPanel.COOKIE_MARKER.url, name: nexusPanel.COOKIE_MARKER.name, value: '1',
    secure: true, httpOnly: true, sameSite: 'strict',
    expirationDate: Math.floor(Date.now() / 1000) + 400 * 24 * 3600,
  });
  try { await ses.cookies.flushStore(); } catch (_) {}
  fs.writeFileSync(cookieMarkerFile(), JSON.stringify({ planted: new Date().toISOString() }));
}

async function checkPanelCookieStore() {
  const ses = session.fromPartition('persist:nexus');
  const problems = [];
  try {
    if (!safeStorage.isEncryptionAvailable()) problems.push('the OS key store is not available, so the panel cookies cannot be kept encrypted');
  } catch (_) {}
  let cookies = null;
  try { cookies = await ses.cookies.get({}); } catch (err) { problems.push(`its cookies could not be read (${err.message})`); }
  let planted = null;
  try { planted = JSON.parse(fs.readFileSync(cookieMarkerFile(), 'utf8')).planted || null; } catch (_) {}
  const { marker, problem } = nexusPanel.cookieMarkerCheck(cookies, planted);
  if (problem) problems.push(problem);
  if (cookies && !marker) {
    try { await plantCookieMarker(ses); } catch (err) { problems.push(`the cookie check marker could not be saved (${err.message})`); }
  }
  if (problems.length) {
    const text = problems.join('; ');
    log('warn', `nexus panel: cookie problem: ${text}`);
    panelDiary.cookieProblem(text);
  }
}

// The embedded Nexus panel reports its state changes here (for the log and
// the support report). Only known kinds and plain fields are taken.
const PANEL_EVENT_KINDS = new Set(['open', 'close', 'signed-in', 'challenge', 'challenge-passed', 'signin-page', 'oops', 'blocked']);
handlers['nexus-panel-event'] = async (_e, { kind, url, state, signal, target, view, count } = {}) => {
  if (!PANEL_EVENT_KINDS.has(kind)) return false;
  // A free-account "Reinstall as ZC Unlocked add-on" waits for a download
  // from the panel; the panel closing without one ends that wait, so a later
  // ordinary download of the same mod installs normally.
  if (kind === 'close') pendingZcaReinstall.clear();
  const str = (v) => (typeof v === 'string' ? v.slice(0, 500) : undefined);
  panelDiary.event(kind, { url: str(url), state: str(state), signal: str(signal), target: str(target), view: !!view, count: Number(count) || undefined });
  return true;
};
// Refused subresources of the panel's current page load; reset = a new load.
handlers['nexus-panel-page-errors'] = async (_e, { webContentsId, reset } = {}) => {
  const r = panelDiary.pageErrors(Number(webContentsId), { reset: !!reset });
  return { refusedNexus: r.refusedNexus, threshold: nexusPanel.BLOCKED_THRESHOLD };
};
// Which Nexus account cookie (by NAME) the panel session carries, if any —
// the fallback when the page itself says neither signed in nor out.
handlers['nexus-panel-cookie-signal'] = async () => {
  const cookies = await session.fromPartition('persist:nexus').cookies.get({});
  return nexusPanel.authCookieSignal(cookies);
};

handlers['save-support-report'] = async () => {
  const res = await dialog.showSaveDialog(win, {
    title: 'Save support report',
    defaultPath: `ZeroCompanyModCommand-report-${new Date().toISOString().slice(0, 10)}.txt`,
    filters: [{ name: 'Text report', extensions: ['txt'] }],
  });
  if (res.canceled || !res.filePath) return { saved: false };
  fs.writeFileSync(res.filePath, buildSupportReport());
  log('info', 'support report saved');
  return { saved: true, file: path.basename(res.filePath) };
};

// ----------------------------------------------------------- SDK LINK
// Nine small channels, all of them ABOUT the link. Everything the SDK panel
// itself does travels on the SDK's own `sdk:<contract>:*` channels, which
// lib/sdk-link.js registers out of the linked folder — this host does not
// know or care what they are.

// The link is established on the renderer's first status call rather than at
// app start, so a broken or half-installed SDK can never delay the window.
let sdkLinkRestored = false;
function sdkLinkEnsure() {
  if (sdkLinkRestored) return sdkLink.status();
  sdkLinkRestored = true;
  try { return sdkLink.restore(); }
  catch (err) { log('error', `sdk-link restore: ${err.message}`); return sdkLink.status(); }
}

handlers['sdk-link-status'] = async () => sdkLinkEnsure();

handlers['sdk-link-detect'] = async () => {
  sdkLinkRestored = true;
  return sdkLink.detect();
};

handlers['sdk-link-browse'] = async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Locate the Zero Company Mod SDK folder',
    properties: ['openDirectory'],
    defaultPath: store.settings.sdkPath || undefined,
  });
  if (res.canceled || !res.filePaths.length) return sdkLink.status();
  sdkLinkRestored = true;
  return sdkLink.link(res.filePaths[0]);
};

handlers['sdk-link-unlink'] = async () => {
  sdkLinkRestored = true;
  return sdkLink.unlink();
};

// The renderer owns the layout, so it measures the content area and hands the
// rect over; showing/hiding rides the same call as the view switch.
handlers['sdk-link-view'] = async (_e, { visible, bounds } = {}) => sdkLink.setVisible(!!visible, bounds || null);

handlers['sdk-link-devtools'] = async () => sdkLink.openDevTools();

// The ◆ SDK card's "Paths & dependencies…": ask the hosted page to open its
// own Settings view ({ type: 'open-settings', key? } on the SDK's event
// channel — the same path the sdk-update push takes).
handlers['sdk-link-open-settings'] = async (_e, { key } = {}) => {
  sdkLinkEnsure();
  return sdkLink.openSettings(key);
};

// The ◆ SDK card's "What's new in the SDK": the linked SDK's own
// docs/CHANGELOG.md through the host's openPath. No path crosses the IPC —
// lib/sdk-link.js resolves it inside the linked tree.
handlers['sdk-link-open-changelog'] = async () => {
  sdkLinkEnsure();
  return sdkLink.openChangelog();
};

// The SDK's update check, for the host's own badge and Settings line.
// { force: true } is the "Check now" button; everything else is cached.
handlers['sdk-link-check-update'] = async (_e, { force } = {}) => {
  sdkLinkEnsure();
  const info = await sdkLink.checkUpdate({ force: !!force });
  sdkLink.pushUpdateToView(info);
  return info;
};

for (const [channel, fn] of Object.entries(handlers)) {
  ipcMain.handle(channel, async (event, payload) => {
    try {
      return ok(await fn(event, payload));
    } catch (err) {
      log('error', `${channel}: ${err && err.message ? err.message : err}`);
      return fail(err);
    } finally {
      if (HEAL_AFTER.has(channel)) setImmediate(() => { healZcsdkRuntime(`after ${channel}`).catch(() => {}); });
    }
  });
}
