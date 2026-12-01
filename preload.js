'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);

// The saved theme, read synchronously once so src/theme-boot.js can set
// <html data-theme> before the first paint (no flash of the other theme).
let initialTheme = null;
try { initialTheme = ipcRenderer.sendSync('theme-sync'); } catch (_) { /* the default applies */ }

contextBridge.exposeInMainWorld('zc', {
  theme: initialTheme,
  getState: () => invoke('get-state'),
  browseGamePath: () => invoke('browse-game-path'),
  browseToolPath: (opts) => invoke('browse-tool-path', opts),
  saveSettings: (patch) => invoke('save-settings', patch),
  installMods: () => invoke('install-mods'),
  installFolder: () => invoke('install-folder'),
  installDropped: (paths) => invoke('install-dropped', paths),
  setModEnabled: (id, enabled, force) => invoke('set-mod-enabled', { id, enabled, force }),
  uninstallMod: (id, force) => invoke('uninstall-mod', { id, force }),
  renameMod: (id, name, pack) => invoke('rename-mod', { id, name, pack: !!pack }),
  // ZC Unlocked add-on paks installed as plain paks → reinstall as add-ons (source: library | file | nexus)
  reinstallZca: (ids, source) => invoke('reinstall-zca', { ids, source }),
  useOwnUe4ssFolder: (id, force) => invoke('use-own-ue4ss-folder', { id, force }),
  setKeepPakNames: (on) => invoke('set-keep-pak-names', { on }),
  dismissUe4ssFolderNotice: (id) => invoke('dismiss-ue4ss-folder-notice', { id }),
  applyLoadOrder: (orderedIds) => invoke('apply-load-order', { orderedIds }),
  previewLoadOrder: (orderedIds) => invoke('preview-load-order', { orderedIds }),
  rollbackLoadOrder: () => invoke('rollback-load-order'),
  applyUe4ssOrder: (orderedIds) => invoke('apply-ue4ss-order', { orderedIds }),
  confirmModBuild: (id) => invoke('confirm-mod-build', { id }),
  supportReport: () => invoke('support-report'),
  nexusPanelEvent: (ev) => invoke('nexus-panel-event', ev),
  nexusPanelPageErrors: (webContentsId, reset) => invoke('nexus-panel-page-errors', { webContentsId, reset }),
  nexusPanelCookieSignal: () => invoke('nexus-panel-cookie-signal'),
  saveSupportReport: () => invoke('save-support-report'),
  setAllEnabled: (enabled, force) => invoke('set-all-enabled', { enabled, force }),
  scanManagerSources: () => invoke('scan-manager-sources'),
  importManagerFolder: (path) => invoke('import-manager-folder', { path }),
  chooseStorageDir: () => invoke('choose-storage-dir'),
  resetStorageDir: () => invoke('reset-storage-dir'),
  nexusFileVersions: (modId) => invoke('nexus-file-versions', { modId }),
  nexusInstallFile: (modId, fileId, name) => invoke('nexus-install-file', { modId, fileId, name }),
  // Optional files: the extras a mod page offers beside its main download.
  nexusOptionalFiles: (modId) => invoke('nexus-optional-files', { modId }),
  nexusInstallOptional: (modId, fileId, parentId) => invoke('nexus-install-optional', { modId, fileId, parentId }),
  // ...and grouping mods you installed yourself under one of them by hand.
  groupableMods: (parentId) => invoke('groupable-mods', { parentId }),
  groupOptional: (childId, parentId) => invoke('group-optional', { childId, parentId }),
  ungroupOptional: (childId) => invoke('ungroup-optional', { childId }),
  modVersions: (id) => invoke('mod-versions', { id }),
  rollbackVersion: (id, entryId) => invoke('rollback-version', { id, entryId }),
  setUpdateFreeze: (freeze) => invoke('set-update-freeze', { freeze }),
  fomodComplete: (sessionId, selections) => invoke('fomod-complete', { sessionId, selections }),
  fomodCancel: (sessionId) => invoke('fomod-cancel', { sessionId }),
  fomodImage: (sessionId, path) => invoke('fomod-image', { sessionId, path }),
  launchGame: () => invoke('launch-game'),
  launchGameDirect: () => invoke('launch-game-direct'),
  openManagedPath: (kind) => invoke('open-managed-path', { kind }),
  openExternal: (url) => invoke('open-external', { url }),
  runDiagnostics: () => invoke('run-diagnostics'),
  suggestLoadOrder: () => invoke('suggest-load-order'),
  saveProfile: (name) => invoke('save-profile', { name }),
  applyProfile: (id) => invoke('apply-profile', { id }),
  deleteProfile: (id) => invoke('delete-profile', { id }),
  // Nexus OAuth sign-in. No credential ever crosses this bridge: the browser
  // does the login and the tokens stay in the main process.
  nexusSignIn: () => invoke('nexus-sign-in'),
  nexusSignInCancel: () => invoke('nexus-sign-in-cancel'),
  nexusSignOut: () => invoke('nexus-sign-out'),
  nexusRefreshUser: () => invoke('nexus-refresh-user'),
  nexusQuota: () => invoke('nexus-quota'),
  registerNxm: () => invoke('register-nxm'),
  openNexusFilePage: (modId, fileId) => invoke('open-nexus-file-page', { modId, fileId }),
  unregisterNxm: () => invoke('unregister-nxm'),
  // UE4SS for Star Wars Zero Company (Nexus mod 9) only:
  // installUe4ss() = its current main file | installUe4ss({ nexusFileId: 852 })
  installUe4ss: (opt) => invoke('install-ue4ss', opt && opt.nexusFileId ? { nexusFileId: opt.nexusFileId } : undefined),
  ue4ssCheck: () => invoke('ue4ss-check'),
  ue4ssVersions: () => invoke('ue4ss-versions'),
  checkRetoc: () => invoke('check-retoc'),
  installRetoc: () => invoke('install-retoc'),
  ue4ssRestore: (entryId) => invoke('ue4ss-restore', { entryId }),
  installZcsdkRuntime: () => invoke('install-zcsdk-runtime'),
  checkZcsdkRuntime: () => invoke('check-zcsdk-runtime'),
  removeZcsdkRuntime: () => invoke('remove-zcsdk-runtime'),
  browseNexus: (opts) => invoke('nexus-browse', opts),
  browseGithub: (opts) => invoke('github-browse', opts),
  installGithub: (fullName) => invoke('github-install', { fullName }),
  checkUpdates: () => invoke('check-updates'),
  launcherUpdateStatus: (opts) => invoke('launcher-update-status', opts || {}),
  updateMod: (id) => invoke('update-mod', { id }),
  scanUnmanaged: () => invoke('scan-unmanaged'),
  checkGameRunning: () => invoke('check-game-running'),
  adoptMods: (ids, allowReplace) => invoke('adopt-mods', { ids, allowReplace }),
  cleanRuntimeCopy: (dirName) => invoke('clean-runtime-copy', { dirName }),
  linkOrigin: (id, type, ref) => invoke('link-origin', { id, type, ref }),
  unlinkOrigin: (id) => invoke('unlink-origin', { id }),
  linkMods: () => invoke('link-mods'),
  searchLinkMods: (query, modId) => invoke('link-search', { query, modId }),
  promotedMods: () => invoke('nexus-promoted'),
  installRemote: (modId, name) => invoke('nexus-install-remote', { modId, name }),
  configList: () => invoke('config-list'),
  configRead: (path) => invoke('config-read', { path }),
  configSave: (path, content) => invoke('config-save', { path, content }),
  configAddCustom: () => invoke('config-add-custom'),
  configRemoveCustom: (path) => invoke('config-remove-custom', { path }),
  configOpenFolder: (path) => invoke('config-open-folder', { path }),
  // ---- SDK LINK ----
  // Nine channels ABOUT the link only. The SDK panel's own traffic never comes
  // through here: it runs in the hosted WebContentsView, over the SDK's own
  // preload and its own `sdk:<contract>:*` channels.
  sdkLink: {
    status: () => invoke('sdk-link-status'),
    detect: () => invoke('sdk-link-detect'),
    browse: () => invoke('sdk-link-browse'),
    unlink: () => invoke('sdk-link-unlink'),
    view: (opts) => invoke('sdk-link-view', opts),
    checkUpdate: (opts) => invoke('sdk-link-check-update', opts || {}),
    devTools: () => invoke('sdk-link-devtools'),
    openSettings: (opts) => invoke('sdk-link-open-settings', opts || {}),
    openChangelog: () => invoke('sdk-link-open-changelog'),
  },
  onEvent: (cb) => ipcRenderer.on('zc-event', (_e, payload) => cb(payload)),
  pathForFile: (file) => {
    try { return webUtils.getPathForFile(file); } catch (_) { return null; }
  },
});
