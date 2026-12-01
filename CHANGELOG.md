# Zero Company Mod Command — Changelog

## v1.9.25 (2026-12-01)

Released as public 1.0.16.

**Optional files and grouped mods**
- Each mod on the Command Deck has an Optional files button. For a mod from
  Nexus Mods it lists the page's optional, update and miscellaneous files, and
  installing one adds it under the mod instead of replacing the mod. Free
  accounts get the mod's Files page in the app, as with other downloads.
- You can also group a mod you installed yourself under another mod, and
  ungroup it again later.
- An archive that holds several mods installs as one pack: the first mod is the
  pack's row and the others sit under it.
- Optional files show nested under their mod, each with its own switch and
  remove button. Turning the mod off turns them off too, and they can't be
  switched on while the mod is off. Turning the mod back on leaves them as
  they were. Uninstalling the mod removes them.
- An optional file only updates to a newer copy of the same file, never to the
  mod's main download.
- Your existing mod list loads as before. Nothing is changed or moved.

**Nexus Mods downloads for free accounts**
- The Nexus panel shows one browser identity on every page, frame and worker,
  so the Cloudflare check stops looping and the sign-in sticks.
- Update, Versions, optional files and UE4SS open the exact file's download
  page instead of the whole Files tab. Install still opens the Files tab.
- Settings → Nexus Mods → "Where to finish free downloads" can open those
  pages in your own web browser. A "Waiting for Nexus download" chip shows
  until the file comes back through nxm://.
- The button you pressed shows its own download percentage.
- If the panel's saved sign-in couldn't be read back after a restart, the log
  and the support report say why.

**Bundled ZCSDK Runtime 0.15.3**
- The offline copy that ships with Mod Command is now ZCSDK Runtime 0.15.3
  (ZCSDKBridge 0.7.3, ZCSDKLoader 1.8.57), with its checksum recorded.

## v1.9.24 (2026-11-12)

Released as public 1.0.15.

**Nexus Mods sign-in uses Mod Command's approved app id**
- Signing in with Nexus Mods now uses the app id Nexus Mods registered for
  Mod Command.

**The ZCSDK Runtime is checked before it's installed**
- The runtime is a DLL that runs inside the game, so Mod Command now checks
  every copy before unpacking it. The download must match the SHA-256 and
  size published with the release, or it's deleted and nothing is installed.
- Downloads come only from the official ZCSDK Runtime release on GitHub.
  Links that try to point elsewhere are ignored.
- If a download fails or doesn't pass the check, Mod Command keeps the
  runtime you already have. It never swaps in an older copy, and it only
  falls back to its bundled copy when that copy passes its own check.
- Downloaded files always land in Mod Command's download folder, whatever
  name the server sends.

**Bundled ZCSDK Runtime 0.15.1**
- The offline copy that ships with Mod Command is now ZCSDK Runtime 0.15.1
  (ZCSDKBridge 0.7.3, ZCSDKLoader 1.8.54), with its checksum recorded.

**The install note names the files it left out**
- When a UE4SS mod's archive has files beside the mod folder, the note after
  installing used to say only how many were ignored. It now lists them, like
  the other install notes do.

## v1.9.23 (2026-10-26)

Released as public 1.0.14.

**Install lets you pick when a mod has more than one main file**
- Some mods offer two current main files side by side (for example one build
  with Aftermath support and one without). The holonet card's ⭳ Install
  button always took the newest one, with no choice. Now, when a mod has two
  or more main files, Install opens the version picker with just those files
  ("This mod has more than one main file. Pick the one you want.") and
  installs the one you choose. Free accounts keep the embedded Nexus files
  page, where every file is listed.
- A fresh install from the version picker is named after the mod, like the
  Install button does, instead of after its pak.
- Mods with a single main file install exactly as before.

## v1.9.22 (2026-10-07)

Released as public 1.0.13.

**ZC Unlocked add-ons follow the official drop-in add-on guide**
- ZC Unlocked 1.4.73+ knows an add-on pack by its **folder name only** and,
  when the same folder is in the game twice, uses ONE copy itself (the higher
  `version=`, then the newer `addon.ini`, then the copy in `addons\`) — a
  copy with `enabled=0` hides the pack completely. 1.0.12 installed a second
  copy switched off (`enabled=0`) into `ue4ss\Mods\ZCUnlocked\addons\` when
  you already had the add-on in `ue4ss\Mods\<Pack>\`; with the same version
  that new copy won ZC Unlocked's pick and hid your working add-on. Fixed:
  - Installing an add-on whose folder is already in the game never creates a
    second copy. A copy Mod Command manages is updated in place (as before).
    A copy you put there by hand (`ue4ss\Mods\<Pack>\` or
    `ZCUnlocked\addons\<Pack>\`) is taken over in place and updated with the
    new files — the copy that was there is kept in ⧗ versions; an older
    incoming version only goes to ⧗ versions. While the game runs, or when
    that copy can't be read, the install is refused, naming the copy and
    pointing to Import, and nothing changes.
  - Refused with a clear message (nothing changes): an add-on whose folder is
    already in the game as a UE4SS Lua-mod pack (`Scripts\main.lua` beside
    `addon.ini`), or a Lua-mod pack whose folder is already an add-on — the
    same add-on as two mod types, keep one; a copy inside another mod's folder
    (`ue4ss\Mods\<X>\<Pack>\`, `ue4ss\Mods\<X>\addons\<Pack>\`) — move it to
    `ue4ss\Mods\<Pack>\` and Import it; a folder that is already in the game
    more than once. A UE4SS mod never lands in a bare add-on pack's folder.
  - `name=` in `addon.ini` no longer makes two different folders "the same
    add-on" — they are different add-ons to ZC Unlocked and both load.
    Diagnostics mentions them only as info.
  - Switching an add-on on is no longer refused because another copy is on.
    Switching it off while another copy of its folder is in the game takes
    Mod Command's copy out (kept in the library) instead of leaving it there
    with `enabled=0`. An add-on that was waiting for ZC Unlocked is simply
    deployed on.
  - Startup: a switched-off copy 1.0.12 left in `ZCUnlocked\addons\` beside
    another copy of the same folder is taken out (only Mod Command's own
    files), the entry stays in the library switched off, and a one-time
    notice says so. Your copy is not touched. The old "would load both"
    warnings are removed.
- Mod Command now sees ZC Unlocked packs in all four places ZC Unlocked looks:
  `ZCUnlocked\addons\<Pack>\`, `ue4ss\Mods\<Pack>\` (bare, or a Lua-mod
  pack), `ue4ss\Mods\<X>\<Pack>\` and `ue4ss\Mods\<X>\addons\<Pack>\`.
  Diagnostics lists every folder that is in the game more than once, with
  each copy's version and on/off state, which copy ZC Unlocked uses and why,
  and warns when that copy has `enabled=0` (the add-on is hidden). Import
  marks a row as a duplicate only for the same folder.
- The guide's recommended release layout — `ue4ss/Mods/<Pack>/` with
  `addon.ini`, the `050_ZCA_*_P` paks beside it, a do-nothing
  `Scripts/main.lua` and a `modinfo.json` — installs as a UE4SS mod into
  `ue4ss\Mods\<Pack>\` under the pack's folder name (whatever the
  `modinfo.json` title says), the paks beside `addon.ini`, never in `~mods`;
  also when the zip nests it under `SWZeroCompany/Binaries/Win64/` or in a
  wrapper folder (now covered by tests). README: add-on notes per the guide.

**More ZC Unlocked add-on fixes**
- Applying a squad profile no longer stops at a ZC Unlocked add-on that can't
  come on because ZC Unlocked is missing: the add-on stays off with a warning,
  and the rest of the profile and the load order still apply.
- Every install path (one-click Nexus, GitHub, nxm links, updates, drops) now
  says when a ZC Unlocked add-on is waiting for ZC Unlocked, under the mod's
  current name.
- Mod Command reads ZC Unlocked's own `settings.ini` (`addons`,
  `addons_mods`, `addon_<Folder>`) and its version. An add-on that is on
  here but that ZC Unlocked won't load gets a chip saying what to change
  (off in the ZC Unlocked Menu, add-ons switched off, `addons_mods=0`, or
  ZC Unlocked older than 1.4.73), and Diagnostics warns about it.
- Disable all checks an add-on's files first when another copy of it is in
  the game; a failed add-on enable no longer leaves a switched-off copy next
  to another copy.
- ZC Unlocked add-on paks (`050_ZCA_*_P`) that come without an `addon.ini`
  are kept in the library switched off, with a note, instead of being put in
  `~mods` where they never register.
- Installs no longer drop files without a word: skipped files are named, and
  the mod's row shows an "ⓘ notes" chip.
- Add-ons that older versions installed as plain paks are flagged with a
  banner, a row chip and a Diagnostics warning naming the add-on (for example
  "HeavyArmor" (050_ZCA_HeavyArmor_P)). **Reinstall as ZC Unlocked add-on**
  fixes them from the stored copy, an archive you pick, or Nexus (the mod's
  Files page opens and you press "Mod Manager Download" on the add-on
  edition yourself — Premium too, so the right file is the one you
  pick). The add-on is installed first; only then
  are the old paks removed. Refused while the game runs; nothing is removed
  if the install fails.

**Keep original pak file names (optional)**
- New setting: Settings → Behavior → **Keep original pak file names** (off by
  default). When on, pak and IoStore mods keep the file names they shipped
  with in `~mods` instead of load-order names. The game then loads them
  alphabetically by file name, so the load-order list is kept but marked
  "not applied" and locked. Two mods that ship a file with the same name
  can't both be enabled — Mod Command names the mod that already holds it.
  Switching redeploys your enabled pak mods (close the game first); if
  anything goes wrong, every mod is put back the way it was. Diagnostics
  flags mods whose files aren't under the names the current setting gives
  them.

**Nexus Mods identification**
- Every request Mod Command sends to Nexus Mods — the API, sign-in, downloads,
  thumbnails and the embedded Nexus panel — now names the app and its version
  (`Application-Name: Zero Company Mod Command`, `Application-Version:` the
  public version shown on the Nexus page, e.g. 1.0.12), as Nexus Mods
  requires. The embedded panel keeps Electron's own browser identity, which
  names Mod Command and its version.

**Embedded Nexus panel**
- When Nexus Mods shows its "Something went wrong" page, or refuses many parts
  of a page, the panel says so and offers **Reload** and **Open in browser**.
  It never reloads on its own.
- The signed-in check also reads the panel's Nexus account cookie (by name
  only) when the page itself doesn't say.
- The support report has a new "Nexus panel" section: your account type
  (Premium / Free) and what happened in the last three panel sessions
  (signed in or not, sign-in page visited, Cloudflare checks, error pages,
  refused page parts, downloads caught). Addresses keep only the site and
  path; no query strings, no cookie values.

**Sign in with Nexus Mods**
- While Mod Command waits for you to finish signing in in your browser, the
  button turns into **Cancel sign-in**, and after 30 seconds a hint tells you
  what's left to do.

**Themes**
- New **Settings → Themes** section, a thank-you to dedicated supporters:
  pick **Mod Command** (the current look, still the default for everyone) or
  the new optional **Bounty Hunter** theme (armor green, ochre gold and rust on
  scorched gunmetal, stencil headings, hazard stripes). Applies instantly, is
  saved with your settings across restarts and updates, and an unknown value
  falls back to Mod Command.

**Fixes**
- A ZC Unlocked add-on that can't come back on (ZC Unlocked missing) no
  longer removes a file of it you changed in the game.
- An add-on waiting for ZC Unlocked, or one you switch on, never overwrites a
  copy of that add-on already in its folder that Mod Command doesn't manage —
  it tells you instead.
- Profiles switch mods off before they switch others on, so two mods that ship
  the same pak file name no longer stop a profile when **Keep original pak
  file names** is on.
- "Reinstall as ZC Unlocked add-on" from Nexus only waits while its Nexus
  panel is open; a later ordinary download of the same mod installs normally.
- The UE4SS install's "Sign in now?" no longer cancels a sign-in that is
  already waiting, and **Cancel sign-in** isn't shown as an error.
- The Nexus panel only opens pop-up links itself when they really are Nexus
  Mods pages, and **Open in browser** now also works on the Nexus sign-in
  and account pages.
- When an update fails and the version before it can't be put back
  completely, nothing is thrown away: that version stays in ⧗ versions and
  missing files come back at the next start. Updating an add-on you placed
  yourself keeps managing it in that case instead of forgetting it.
- "Reinstall as ZC Unlocked add-on" from stored copies, and add-ons installed
  switched off, never overwrite a copy of the add-on you placed yourself.
- Files another mod put in an add-on's folder stay that mod's when the
  add-on is imported or updated.
- Updating an add-on you placed in `ue4ss\Mods\<Pack>\` while your ZC
  Unlocked doesn't load packs there (older than 1.4.73, or `addons_mods=0`)
  installs the update in `ue4ss\Mods\ZCUnlocked\addons\<Pack>\` and tells
  you; a switched-off add-on lane or menu switch is named too.
- With **Keep original pak file names** on, a pak you put in `~mods`
  yourself with the same bytes stays yours: it's used, and never removed
  when the mod is switched off or uninstalled.
- The Theme and Keep-original-pak-names switches no longer flicker back while
  they save.

**Under the hood**
- Electron 33 → 44 (Chromium 152). Release builds encrypt the Nexus panel's
  sign-in cookies at rest and turn off `NODE_OPTIONS` / `--inspect`.
  Building from source now needs Node.js 22.12 or newer.

## v1.9.21 (2026-10-04)

Released as public 1.0.12.

**No more double-loaded ZC Unlocked add-ons**
- ZC Unlocked also loads add-on packs placed straight in
  `ue4ss\Mods\<Pack>\` (an `addon.ini` beside the pack's paks). If you had
  put an add-on there by hand and then installed the same add-on through Mod
  Command (to `ue4ss\Mods\ZCUnlocked\addons\<Pack>\`), or the other way round,
  ZC Unlocked loaded both copies and their menu switches clashed.
- Two copies count as the same add-on when their folder names match the way
  ZC Unlocked keys add-ons (anything outside `A-Z a-z 0-9 _` read as `_`,
  case ignored) or when their `addon.ini` has the same `name=`.
- Installing an add-on while another copy is on now installs it switched off
  (`enabled=0`) with a warning naming the other copy, e.g. “A copy of Hand
  Pack is already at ue4ss\Mods\HandPack\ — ZC Unlocked would load both.
  Remove that copy (or Import it) and then turn this one on.” Switching it on
  is refused with the same message until that copy is gone or switched off
  (`enabled=0`). The same applies to an add-on that was waiting for ZC
  Unlocked, and to updates. Your own copy is never changed or deleted.
- Hangar Bay → **Import** now also offers bare add-on packs in
  `ue4ss\Mods\<Pack>\` as ZCU ADD-ON rows (nothing pre-ticked). Adopting one
  manages it where it is — on/off, updates, rollback and uninstall work
  through its `addon.ini` in `ue4ss\Mods\<Pack>\`, it never moves. A row that
  is the same add-on as another copy is marked as a duplicate.
- Diagnostics lists every duplicate add-on (managed or not) with both paths,
  and says whether ZC Unlocked loads more than one of them.
- A bare add-on pack in `ue4ss\Mods` is never treated as a UE4SS mod: it gets
  no `mods.txt` entry and is left out of the UE4SS duplicate and hook scans.
  A UE4SS mod can't be installed into the folder of an add-on pack Mod Command
  manages there.

## v1.9.20 (2026-10-04)

Released as public 1.0.11.

**ZC Unlocked add-ons install where ZC Unlocked looks for them**
- An add-on for ZC Unlocked — a folder with an `addon.ini` (`[addon]`
  section) and, usually, its own `050_ZCA_<Key>_P` paks — used to be installed
  as a pak mod: its paks were renamed into `~mods` and `addon.ini` was
  dropped. It is now its own mod type (**ZCU ADD-ON**): the whole folder goes
  to `ue4ss\Mods\ZCUnlocked\addons\<Folder>\` under its original folder name,
  which is how ZC Unlocked (and your saved picks) know the add-on. Nothing
  goes to `~mods`. Add-ons without paks work too.
- Any archive layout works: `ue4ss\Mods\ZCUnlocked\addons\<Folder>\`,
  `Binaries\Win64\ue4ss\…`, `ZCUnlocked\addons\<Folder>\`,
  `addons\<Folder>\` or just `<Folder>\addon.ini`. An archive with several
  add-ons installs each as its own entry, and archives that mix add-ons with
  plugin folders or Lua mods keep working.
- Name and version come from `addon.ini`. An update is matched by the
  add-on's folder name, so a new display name in `addon.ini` is still the same
  add-on; renaming it in Mod Command changes only what you see.
- Disabling an add-on sets `enabled=0` in its `addon.ini` and leaves the
  folder where it is; enabling sets `enabled=1`. Nothing else in the file
  changes (line endings, encoding and comments included), and that switch
  never counts as "changed outside Mod Command" in startup recovery or
  Diagnostics. Uninstalling removes only the add-on's own files.
- ZC Unlocked has to be installed. Without it an add-on is kept in the
  library, not deployed, with the notice *"Needs ZC Unlocked — install it
  first"*; it is deployed and enabled as soon as ZC Unlocked is in the game
  (installed through Mod Command, or found at the next start). Diagnostics
  lists add-ons while ZC Unlocked is missing.
- A UE4SS mod folder that carries an `addon.ini` (an add-on pack) still
  installs as a UE4SS mod, as before.
- Add-ons you copied into `ue4ss\Mods\ZCUnlocked\addons\` by hand show up in
  Hangar Bay → Import as **ZCU ADD-ON** entries (name and version from
  `addon.ini`, "currently inactive" when it says `enabled=0`) and are adopted
  where they are — nothing moves. Adopting ZC Unlocked itself still leaves
  them out.

**Updating or removing ZC Unlocked (or any UE4SS mod) keeps what else is in its folder**
- Disabling, updating, rolling back or uninstalling a UE4SS mod used to
  delete its whole folder in `ue4ss\Mods` — for ZC Unlocked that took every
  add-on in `ZCUnlocked\addons\` with it. Now only the files the mod deployed
  are removed (then any folder left empty); add-ons, settings the mod wrote
  and anything else you put there stay. Adopting a ZC Unlocked folder you
  copied in by hand no longer claims its add-ons either.

**UE4SS mods keep their own folder name**
- A UE4SS mod is deployed to `ue4ss\Mods\<Folder>` using the folder name it
  ships with, not its display name. A `modinfo.json` title (for example
  *"ZC Unlocked - UI Expansion Pack I"*) or renaming the mod in Mod Command no
  longer changes the folder, so `mods.txt`, the mod's own Lua paths and ZC
  Unlocked's add-on pack detection keep working. Updates, rollbacks,
  reinstalls, restores and adoptions keep the folder too.
- Two UE4SS mods cannot share a folder: installing a second one into a folder
  another mod uses is refused, naming that mod.
- Mods installed before this version stay exactly where they are — their
  folder is recorded, nothing moves. If one sits under a folder other than its
  own folder name, its row says *"Deployed as 'X' — the mod's own folder name
  is 'Y'"* with **Use original name** (moves its files, what the mod wrote
  there and its `mods.txt` line; refused while the game runs) or **Keep as
  is**. Diagnostics reports a UE4SS mod whose files are outside its folder.

**No console windows flashing up from Mod Command's helpers**
- The small Windows tools Mod Command runs in the background — the registry
  lookups for Steam and the EA App, `tar` and 7-Zip when unpacking a mod,
  retoc when listing a mod's IoStore packages, and the `nxm://` link
  registration — now run hidden. Before, each could flash a black console
  window, most noticeably at startup and while installing. The game itself is
  started exactly as before.

**Startup: no "MaxListenersExceededWarning"**
- The startup work that waits for the window to load (update checks, startup
  recovery, the archive restore, the update-freeze check and more) now runs
  from one queue instead of ten separate listeners, which made Node print a
  MaxListenersExceededWarning at every start. If one of those tasks fails, it
  is logged and the rest still run.

**Fixed: UE4SS could be replaced while the game was running**
- Before Mod Command installs, updates, switches or restores UE4SS it checks
  that Star Wars Zero Company is closed. On some PCs that check took so long
  that it gave up — and then counted the game as closed, so UE4SS was
  replaced under a running game.
- The check now looks at whether the game's own files are in use, which
  takes a few milliseconds, and only asks Windows for the running programs
  when that can't tell.
- If it still can't be sure, nothing is changed: you see "Couldn't confirm
  Star Wars Zero Company is closed — close it and try again" with a
  **Check again** button, which repeats what you were doing once the game is
  confirmed closed. The automatic UE4SS update waits instead.

**Safer mod changes**
- No mod changes while Star Wars Zero Company is running: switching mods on
  or off (ZC Unlocked add-ons included), removing, updating, rolling back,
  renaming, moving a UE4SS mod to its own folder name, reordering, squad
  profiles, installing the ZCSDK Runtime and Hangar Bay → Import wait for you
  to close the game, with a clear "Nothing was changed" message (and the
  **Check again** button when Mod Command can't confirm the game is closed).
  Startup recovery waits for the game to close, too.
- Switching off or removing a mod removes only the files Mod Command put
  there. A settings file the mod wrote, or a file you added to its folder, is
  kept (and the log says so); the folder goes only once it is empty.
- If a file can't be removed because something holds it open, the mod is not
  left half-removed: it stays on with all its files, and you are told why.
- If an update, adoption, rollback or update-from-Nexus fails part way, the
  version you had is put back exactly as it was.
- A mod that was off stays off through an update, rollback or restore — it is
  no longer deployed and then taken out again — and keeps its name and its
  load-order or start-order slot.
- Adopting a UE4SS mod folder that is switched off no longer deletes it from
  the game.

**The ZCSDK Runtime's UE4SS signatures are safe from UE4SS updates and other mods**
- A UE4SS update that stops shipping a signature file of the same name as one
  the ZCSDK Runtime placed no longer removes the runtime's copy.
- UE4SS version snapshots (⧗ Versions) no longer include the runtime's
  signature files, so restoring an older UE4SS build leaves them in place.
- Switching off or removing another mod that once deployed a file of the same
  name never deletes a signature file the runtime owns.

**Startup recovery: two false alarms fixed**
- A UE4SS mod whose `enabled.txt` was rewritten (by UE4SS, another tool or
  you) no longer counts as "changed outside Mod Command": its missing files
  are put back as usual, and Diagnostics no longer flags it.
- Restoring from the mod archive on a fresh setup now deploys game-folder
  mods again. They replace game files by design (the originals go into their
  backups), so the "different files already in the game" rule left every one
  of them disabled.

**The ZCSDK Runtime is protected while SDK mods need it**
- The ZCSDK Runtime (ZCSDKBridge + ZCSDKLoader) is now installed, updated and
  removed only from Settings → ZCSDK Runtime. While mods built with the Zero
  Company Mod SDK are installed, its Hangar rows say "◆ Required by N SDK
  mods" and can't be switched off, uninstalled, rolled back or renamed;
  Disable all and squad profiles leave it on (and say so).
- An old or stray copy of ZCSDKBridge or ZCSDKLoader — from the mod archive,
  another manager, or a dropped folder — can no longer be installed as a
  regular mod or replace the runtime; the "existing mods" scan no longer
  offers the runtime's folders for adoption.
- Applying the UE4SS start order keeps the runtime's `enabled.txt` switches.
- New: Settings → ZCSDK Runtime → **Remove** takes both parts out together
  (with their UE4SS signature files), after listing the SDK mods that will
  stop working.
- Self-heal: if SDK mods are installed and the runtime is missing, incomplete
  or switched off, Mod Command switches it back on or reinstalls the bundled
  copy and tells you (it asks first when that needs a download, and waits
  until the game is closed). A runtime whose files in the game were changed
  outside Mod Command (for example a newer build) is left alone, with a note.
  If you removed the runtime yourself, it stays removed.
- A runtime install or update that fails part way puts the previous runtime
  back as it was.

**Import no longer pre-ticks anything**
- Hangar Bay → Import used to tick every orphaned mod-archive entry for you,
  and adopting one could silently replace an installed mod (an old copy of
  the ZCSDK Runtime in the archive replaced, and could remove, the installed
  runtime). Now nothing is ticked, and each entry says what adopting it does:
  "installs as a new mod", "older than your installed … — added to its
  ⧗ Versions only", or "REPLACES your installed …". A replacement asks once
  more before it happens.
- The mods found in the game folder are not ticked in advance either: tick
  the ones you want to adopt.
- An old ZCSDK Runtime copy in the archive shows as "Old ZCSDK Runtime copy —
  safe to clean up" with its own **Clean up** button; it can't be adopted.

**The built-in Nexus panel gets no camera, microphone, location or device access**
- Electron grants web pages every permission they ask for unless told
  otherwise, so the Nexus download panel — and the ad frames inside it — could
  use the camera, microphone, location, notifications, MIDI, USB/serial/HID
  devices, clipboard reading, screen capture or open other programs through
  their link handlers. Now everything is refused except what the pages
  really use: copying to the clipboard on nexusmods.com and fullscreen video
  on nexusmods.com and YouTube. Mod Command's own window may only copy to the
  clipboard (Copy support report).
- An `nxm://` link from inside the panel always goes straight to Mod
  Command's installer; other external links (`ms-settings:`, `steam:`, …)
  from the panel are refused.
- Refusals are noted once per site in the session log (site only, never the
  full address).

**Nexus sign-in: no tokens in plain text, and no account name in reports**
- Your Nexus sign-in is never written to disk in plain text any more. With
  the operating system's key store (Windows' own encryption, the macOS
  Keychain, a Linux keyring) it is stored encrypted as before; without one,
  you stay signed in for this session only and Settings says so. Plain-text
  sign-in data an older version wrote is removed at startup (encrypted, or
  kept for the session only). On Linux, Mod Command asks for the desktop
  keyring instead of the obfuscation-only fallback.
- The mod archive in the game folder (`ModCommandArchive\manager-data.json`)
  no longer carries your sign-in at all, not even encrypted; an existing copy
  is cleaned at startup.
- The session log, the support report and error messages run through one
  scrubber: sign-in tokens, authorization headers, `nxm://` link keys and the
  query strings of signed download links are masked, and your Nexus account
  name appears as its first two letters followed by `***` (the report's
  footer promised that already). An unusable `nxm://` link in an error no
  longer shows its key.

**Download progress no longer jumps around**
- The bottom progress strip and the Nexus download panel now follow each
  download on its own: one download shows its name, several show
  "Downloading 2 files" with one total. The label and the bar always show the
  same number, and the total never goes backwards. The Nexus panel only shows
  the download of the mod it has open.
- The same file handed over twice by Nexus (a second click on the download
  button) now downloads once — the second link is ignored with a note,
  instead of a second download writing into the same file and the install
  then failing.
- A dropped connection no longer fails the download: it resumes where it
  stopped when the server allows it (Nexus does), otherwise starts again
  from the beginning, and the strip says so.

**Nexus download panel: signing in is recognized again**
- After signing in to Nexus in the built-in download panel, Mod Command kept
  showing "◈ Sign in to Nexus": Nexus changed how its pages show that you are
  signed in, so the panel no longer recognized it. It now reads the page's own
  signed-in flag, your account picture and name in the header, or a visible
  log-out button — and never mistakes the guest profile Nexus shows to
  signed-out visitors for an account.
- "◈ Sign in to Nexus" now opens Nexus's sign-in page with a link back to
  the file you were on, the way Nexus's own "Log in" buttons do, so you land
  on the file right after signing in.

## v1.9.19 (2026-10-01)

Ships together with v1.9.18, v1.9.17, v1.9.16 and v1.9.15 below as public 1.0.10.

**A newer build in the game is no longer replaced by an older library copy**
- At startup Mod Command puts back the files of an enabled mod that went
  missing from the game. It used to do that whenever a single file was
  missing, so a mod whose folder had been replaced outside Mod Command by a
  newer build (for example a Mod SDK project deploying straight into
  `SWZeroCompany\Mods\<Name>\` with a different set of files) was wiped and
  replaced by the older copy in the library.
- Now the files still in the game are checked against the library copy first.
  If any of them is different, or the mod's plugin folder holds files Mod
  Command did not put there, the mod is left exactly as it is and a notice
  says so. Mods whose files are all gone, or that only lost some of their
  files, are restored as before.
- Diagnostics lists enabled mods whose deployed files were changed outside
  Mod Command.
- Restoring a fresh setup from the mod archive at startup no longer overwrites
  files in the game that differ from a mod's archived copy; such a mod is
  restored disabled, with a notice.
- Hashing deployed files reads them in chunks, so multi-GB containers are
  checked without loading them into memory whole.

## v1.9.18 (2026-09-30)

Ships together with v1.9.19 above and v1.9.17, v1.9.16 and v1.9.15 below as public 1.0.10.

**The ZCSDK Runtime's UE4SS signatures are no longer lost on an update**
- Without the runtime's signature files UE4SS cannot find what it needs in the
  current game build, and no Lua mod runs. Installing or updating the ZCSDK
  Runtime from a package that ships no signature files (an older runtime, or
  one with an empty signatures folder) now keeps the ones already in
  `ue4ss\UE4SS_Signatures` instead of removing them. A package that does ship
  signatures works as before: it replaces them, and a file it no longer ships
  is removed only if you have not changed it.
- The runtime's signature files are found wherever the package keeps them:
  `UE4SS_Signatures\` at the top, `ue4ss\UE4SS_Signatures\`, or either of
  those inside a single folder that wraps the whole package. If there are
  several, the top-level folder wins.
- Removing the ZCSDK Runtime still removes the signature files it placed,
  as long as you have not changed them. The same goes for a runtime install
  that fails and leaves no runtime part behind.

## v1.9.17 (2026-09-27)

Ships together with v1.9.19 and v1.9.18 above and v1.9.16 and v1.9.15 below as public 1.0.10.

**UE4SS comes from one place now — and stays up to date**
- Mod Command installs, updates and repairs exactly one UE4SS: **"UE4SS for
  Star Wars Zero Company"** on Nexus Mods — UE4SS plus this game's signatures,
  loader settings and helpers. The general-purpose build from GitHub is gone
  from the app: no GitHub section in ⧗ Versions, no "install the GitHub build
  instead?" prompt when you are signed out, and no silent fallback to it when
  Nexus cannot be reached (the install says so and you try again later).
- Signed out, **Download & install** offers to sign you in to Nexus Mods and
  then installs; say no and it shows you the page instead. Premium accounts
  get it straight away; free accounts get the file list in the download panel,
  where **Mod Manager Download** hands it to Mod Command.
- **Already have a UE4SS?** Mod Command now tells you which one. If it is the
  stock build (no Zero Company signatures, or installed from GitHub by an
  older Mod Command) or one it cannot identify, Settings → UE4SS, the
  dashboard and Diagnostics say *"UE4SS installed is the stock build — switch
  to the Star Wars Zero Company UE4SS (Nexus)"*, with a one-click **Switch to
  the Nexus build**. The Settings item in the rail shows **!** until you do.
- **Your UE4SS setup survives every install, update and switch.** Only UE4SS's
  own files are replaced: your UE4SS mods are untouched, a built-in you
  switched off stays off, `mods.txt` keeps every line you had (including the
  start order Mod Command manages) and only gains entries the new build adds,
  and the settings you changed in `UE4SS-settings.ini` — the console, the GUI
  console, anything you edited — are carried into the new build's file. Files
  the old build had and the new one does not are cleared away. The build that
  was there before is always kept in ⧗ Versions, one click to put back.
- **Kept up to date.** Mod Command checks the Nexus page at startup and every
  hour, like mod updates (or press **Check now**). When a newer file is up,
  Settings shows **Update to …** and the rail shows **⬆**. With the new
  **Keep UE4SS up to date automatically** setting (on by default) and a
  premium account, the update just happens — but never under a running game:
  while Zero Company is open, Mod Command tells you and installs it a few
  minutes after you close the game. Turn the setting off, or use a free
  account, and you get one heads-up per new file and the one-click Update.
- ⧗ Versions now lists every file on that Nexus page — the current main file
  first, then older uploads — for anyone keeping the game on an older build.
- A UE4SS copied over the Nexus build by hand is noticed (Diagnostics offers
  the switch back), and installing or restoring UE4SS while the game is
  running now stops with a clear "close the game first".

**Fixed before release: UE4SS switches, updates and restores touch UE4SS's own files only**
- The `ue4ss` folder holds much more than UE4SS: object and header dumps,
  `.jmap` files of hundreds of MB, logs and crash dumps, the GUI console's
  layout, the Zero Company Mod SDK's bridge files and the signatures it
  generates in `UE4SS_Signatures`. A switch, update or restore used to treat
  all of that as "the runtime" — copying it into ⧗ Versions and deleting it
  from the game when the new build did not have it. Now UE4SS is a fixed list
  of its own files (dwmapi.dll, UE4SS.dll/.pdb, the settings file, its
  license and docs, its signature and layout-template folders) plus exactly
  what the installed package shipped, which Mod Command now records. Nothing
  else is ever kept, removed or overwritten, and old kept builds that still
  hold the whole folder put back only UE4SS's own files.
- Files the Mod SDK generated in `UE4SS_Signatures` are never removed. If a
  package ships a signature with the same name, the SDK's file is kept in
  ⧗ Versions first and comes back when you restore the build before it.
- Switching from the stock build no longer mistakes stock settings for your
  own: the stock defaults now match the real stock file (console and GUI
  console off), so only what you actually changed — e.g. turning the GUI
  console on — is carried into the Nexus build's settings.
- Signature files alone no longer count as proof of the Nexus build (the Mod
  SDK writes them too): a UE4SS Mod Command has no record of installing is
  shown as one it cannot identify, with the switch offered.
- The first update check after startup now loads your Nexus account before
  deciding, so a premium account gets the automatic update rather than the
  free-account notice.
- Restoring the oldest kept build no longer removes it from ⧗ Versions before
  it is put back.

**ZCSDK Runtime: its UE4SS signatures**
- Installing or updating the ZCSDK Runtime (v0.10 and later) now also puts its
  UE4SS signature files in `ue4ss\UE4SS_Signatures`; they used to be left out.
  Removing the runtime removes only those files: your own signature files stay,
  and one of yours that shared a name is put back. If your runtime was installed
  without them, Settings → ZCSDK Runtime offers the update.
- UE4SS installs, updates, switches and restores leave the ZCSDK Runtime's
  signature files in place. When the UE4SS package ships a signature with the
  same name, its copy is kept aside and put back when you remove the runtime
  (and dropped if a later UE4SS no longer ships it); a signature you generated
  with the Mod SDK is never replaced. Kept builds in ⧗ Versions carry that
  copy with them.
- The runtime's signature files no longer make a stock UE4SS look like one
  Mod Command cannot identify — it is still recognized as the stock build.

## v1.9.16 (2026-09-27)

Ships together with v1.9.19, v1.9.18 and v1.9.17 above and v1.9.15 below as public 1.0.10.

**Uninstaller fixes**
- **Mod Command kept in the game folder is now removed.** If
  `ZeroCompanyModCommand.exe` sits in the game folder itself, the uninstaller
  used to refuse to delete it (and its README, changelog and old data folders)
  while still deleting itself. Exactly those files next to the uninstaller are
  now removed; everything else in the game folder, and every mod, still stays.
- The uninstaller only deletes itself once `ZeroCompanyModCommand.exe` is
  really gone. If the exe could not be removed it stays, and says so, so you
  can run it again.
- An nxm:// registration for a program whose name merely *starts* with
  `ZeroCompanyModCommand.exe` (say `ZeroCompanyModCommand.exe.bak.exe`) is no
  longer mistaken for Mod Command's and is left alone.
- Run from a developer's build folder (electron-builder's `release\`), the
  uninstaller no longer offers the README, changelog or old data folders there.
- Test mode (the `/appdata:` `/temp:` `/game:` `/regroot:` switches) no longer
  follows a game or archive folder named in the settings file — a new
  `/storage:` switch stands in for a custom archive folder — and an empty
  `/regroot:` is refused instead of meaning the real nxm:// registration.
- The README's Uninstalling section now lists the retoc download folders, the
  pre-1.9.0 archive and data folders, and what happens to an archive folder of
  your own.

**Nexus Mods**
- File downloads from the Nexus CDN (`*.nexus-cdn.com`) now identify Mod
  Command like every other request to Nexus and share the same two-at-a-time
  limit. Downloads do not count against the Nexus API quota, so running the
  API quota down can never block a download.
- The version Mod Command reports to Nexus is now read from the app's own
  version, so it can no longer fall out of step after an update.

**Get the Zero Company Mod SDK**
- The Get button only appears for an address Mod Command will actually open,
  and it names Nexus or GitHub only for the exact sites it can open. An address
  anywhere else is ignored, and the page shows its usual "the download link could
  not be fetched" line instead of a button that does nothing.

**Bundled tools**
- The Oodle DLL (`oo2core_9_win64.dll`) is no longer bundled with retoc.
  Conflict detection is unaffected: listing a mod's containers does not need it.
- The license texts of the bundled tools (7-Zip, retoc) and a source note for
  the ZCSDK Runtime now ship in `resources\tools\licenses`, and the README
  lists each bundled tool with its version, source and license.
- The offline copy of the ZCSDK Runtime that ships with Mod Command is now
  v0.10 (was v0.5). Online, the newest release from GitHub is still installed.

## v1.9.15 (2026-09-27)

**Uninstaller: remove Mod Command, keep your mods**
- The download now includes **ZeroCompanyModCommand-Uninstall.exe**. Close Mod
  Command and run it: it shows everything Mod Command put on this PC — its
  settings and caches in %APPDATA%, the temporary unpack folder, the mod archive
  (library copies, backups, archived versions), the Steam update freeze, the
  nxm:// link registration and the app exe itself — and removes what you tick.
- **Your installed mods are not touched**: everything in `~mods`, `LogicMods`,
  `Binaries\Win64\ue4ss`, `SWZeroCompany\Mods` and any game file a mod replaced
  stays in place and keeps working. Untick the archive to keep it for a later
  reinstall; an nxm:// registration that belongs to another mod manager is left
  alone. No admin rights needed; `/silent`, `/keep-archive` and `/dry-run` work
  from the command line.

## v1.9.14 (2026-09-23)

Ships together with v1.9.13 below as public 1.0.9.

**◆ Forge: the Zero Company Mod SDK's workbench, inside Mod Command**
- Mod Command installs and manages mods. The **Zero Company Mod SDK** is the
  other half — the toolkit that *makes* them — and it is a separate download
  (Mod Command's Get-the-SDK page always points at wherever it is currently
  published). Point Mod Command at an installed
  SDK — Settings → ◆ SDK, where **Detect** looks beside the Mod Command install,
  beside the game folder, and wherever the SDK's own workbench last pointed — and
  the new **◆ Forge** view hosts the SDK's own
  workbench in this window: scaffold a mod from a recipe, check it, build it,
  deploy it, run its doctor, browse its templates, read the real build log.
- Mod Command carries **no copy** of that panel. It loads the SDK's own UI
  straight out of the SDK folder, so a new SDK release shows up in Forge the
  moment you update the SDK — no Mod Command update needed. The SDK declares
  the embed contract it speaks (`tools/sdk-ui/manifest.json`); an SDK that is
  too new or too old for this Mod Command says so on the ◆ SDK card, and
  nothing else in the app changes.
- With **no SDK linked**, ◆ Forge is still in the rail, dimmed. It opens a
  page that explains what the SDK is, what it needs on your machine (Unreal
  Engine 5.6.x, MSVC + the Windows SDK, the .NET 4.8.1 Developer Pack, retoc —
  which Mod Command already bundles — Node.js 22.12 or newer, Python, and the game), and one
  **Get** button, plus "point Mod Command at a folder you already have". Mod
  Command hard-codes **no download address** for the SDK: the address is
  published alongside Mod Command's own update announcement and read at
  startup and hourly, so when the SDK's download moves the button follows it
  with no Mod Command update. The button says where it is about to send you —
  *on Nexus*, *on GitHub* — written from the address itself, so it can never
  name one place and open another. It remembers the last address it was
  given, so it still works offline; if it has never managed to fetch one it
  says so instead of showing a dead link. A modder who has never heard of the
  SDK can now find out it exists without leaving the app.
- Once linked, Mod Command also reads the SDK's own small update file (the
  URL is the SDK's, from its manifest). When a newer SDK is published, ◆ Forge
  gets a badge and the ◆ SDK card names the version and where to get it. The
  check runs at startup and hourly, like mod updates; offline it stays quiet.
- The SDK keeps its own paths — Unreal, the game, retoc, the reflection
  dump — in its own settings, and Mod Command stores none of them. Once an
  SDK is linked, the ◆ SDK card has a **Paths & dependencies…** button that
  jumps straight to the Forge view's Settings. **Detect** now also finds an
  SDK you have already opened in the SDK's own workbench — it reads where
  the workbench last pointed.
- Current with the SDK's 1.0.3 workbench. Inside ◆ Forge the SDK now walks a
  first-time modder through a guided first mod, shows a build stepper that
  explains failures, and adds an editor for the mod's definition, an asset
  drop zone (type or drop a file's path — this window offers no file picker),
  and Test / Conflicts / Publish pages; **Paths & dependencies…** now lands
  directly on the SDK's Settings card (or on one row). The ◆ SDK card shows
  the installed SDK version and its public name (for example 1.29.6 — public
  1.0.3) and a **What's new in the SDK** link that opens the SDK's own
  changelog. The Get-the-SDK page now asks for Node.js 22.12 or newer and
  says plainly that the SDK is not open source (all rights reserved; the mods
  you make with it are yours).
- A word on trust: linking an SDK runs that SDK's build tooling from the
  folder you chose, with the same privileges as running its build script
  yourself. Link only a folder you downloaded from the SDK's own release pages.

**The Holonet's curated-GitHub tab is now labelled GitHub**
- It used to be called The Forge. That name now belongs to the SDK view, so the
  Holonet tab says what it is: the GitHub mods curated by Envian Mods. Nothing
  else about it changed — same list, same Install buttons, same IN HANGAR
  badges.

## v1.9.13 (2026-09-14)

**Signing in to Nexus Mods replaces the personal API key**
- Nexus Mods requires apps like this one to sign you in with your Nexus account
  instead of asking for a personal API key, so the key box is gone from Settings
  and from the first-run assistant.
- What you do now: Settings → Nexus Mods → **Sign in with Nexus Mods**. Your
  browser opens on nexusmods.com, you approve Mod Command there, and the app
  picks it up. That's the whole thing — the app never sees your password.
- Mod Command stores only the tokens Nexus hands back, encrypted with your
  Windows/OS account, and only ever sends them to nexusmods.com. Settings shows
  who you are signed in as, whether the account is Premium, and a **Sign out**
  button. You can also revoke the app's access at any time from your Nexus
  account page.
- Any API key you had saved is **discarded** when this version first starts —
  it is no longer used for anything. One-click downloads, update checking,
  version pickers and mod linking all work again as soon as you sign in.

**Adult content now follows your Nexus account**
- The Holonet's "Show adult content" checkbox is gone. Whether adult-rated mods
  appear is decided by the **content preference on your own Nexus account** —
  the one behind Nexus's age verification — and nothing else.
- Signed out, adult-rated mods are hidden everywhere: browsing, categories,
  searching, the featured strip and the Link wizard alike. (Searching by name
  used to slip past the filter; it no longer does.)
- Signed in, Mod Command asks Nexus what your account says and follows it. If
  your account also asks for adult images to be blurred, those thumbnails are
  blurred here too — hover a card to reveal it. Adult-rated mods always carry
  an **18+** chip either way.
- Settings → Nexus Mods shows what is in force and links straight to your Nexus
  content-preferences page to change it.

**Nexus's request limits are respected**
- Mod Command now reads the request allowance Nexus sends back with every reply
  and shows it in Settings → Nexus Mods: how many requests are left this hour
  and today, and when each resets.
- When the allowance runs out, the app stops rather than hammering, and tells
  you plainly: *"Nexus Mods request limit reached — try again after 16:00."*
  If Nexus asks it to wait a moment, it waits and tries once more.
- Background work — the hourly update check and the file-name index — keeps a
  reserve so your own clicks always have requests to spend, spaces itself out,
  and quietly reschedules for when the allowance refills. Nothing you press has
  to queue behind it.

**Mod Command identifies itself to Nexus Mods**
- Every request to Nexus now carries the app's registered name and version, so
  Nexus can see what its API is being used by. Nothing else changed for you.

**UE4SS now installs the version made for Zero Company**
- Download & install used to fetch the general-purpose UE4SS from its own
  GitHub page. That build knows nothing about this game: it has none of Zero
  Company's signatures, and since the game's last patch it often does nothing
  at all — which is why Lua and DLL mods stopped loading for some of you.
- Settings → UE4SS → **Download & install (Nexus package)** now fetches
  **"UE4SS for Star Wars Zero Company"** by Vercadi from Nexus Mods — the same
  UE4SS plus this game's signatures, loader settings and helpers, tested against
  the current game build on both the Steam and EA App editions. Every one-click
  path uses it now, including the prompt that offers UE4SS before the ZCSDK
  Runtime.
- Premium accounts get it downloaded and installed straight away. Free accounts
  get the file list in the download panel — press **Mod Manager Download** and
  Mod Command takes it from there. Signed out, Mod Command offers to sign you in
  first, and tells you plainly what the GitHub build is if you'd rather have that.
- The Settings card and Diagnostics now say which of the two you have, and for
  the Zero Company package whether the build it was tested on matches the game
  you have installed.
- The stock build from GitHub is still there — ⧗ Versions lists it under a
  warning, and Mod Command falls back to it (and says so) if the Nexus page
  cannot be reached.

**UE4SS mods that bring their own paks install correctly again**
- A UE4SS mod can ship a `paks` folder next to its dll and mount that content
  itself. Mod Command used to spot those pak files first, scatter them into
  `~mods` under new names and throw the dll away, so the mod installed but did
  nothing. Now the whole mod folder goes down intact — dll, settings and its
  `paks` folder — into `ue4ss/Mods/<Mod>`, exactly where the mod expects it.
- ZCUnlocked 1.4.5 is the mod that hit this; reinstall it and it lands right.
  Archives that really are loose paks, LogicMods, plugin mods or a UE4SS runtime
  build are unaffected, and an archive holding both a UE4SS mod and separate
  loose paks still installs each part as its own entry.

## v1.9.12 (2026-09-13)

**Mods that install as a folder in `SWZeroCompany\Mods` now install properly**
- A growing number of mods ship as a **Game Feature plugin**: a folder with a
  `.uplugin` file, an `AssetRegistry.bin` and its paks tucked inside
  `Content\Paks`. Their readmes tell you to copy the whole folder to
  `...\Star Wars Zero Company\SWZeroCompany\Mods\<Name>\` — never into `~mods`.
  "Accurate Clone Commando - Delta Squad" (Nexus mod 174) is one of them.
- Mod Command used to see only the paks inside and treat the download like any
  packaged mod: it renamed them with a `pakchunk99-P###` prefix and dropped them
  into `~mods`. The result was a mod that half-worked — the files mounted, so
  replacements of existing things could show up, but the game never read the
  plugin's own registry, so everything the mod ADDS (new outfits, new weapons)
  simply never appeared in the armory. That is exactly the failure the mod's
  own readme warns about, and it was easy to mistake for a broken mod.
- These now install as their own type, **PLUGIN**. The whole folder goes to
  `SWZeroCompany\Mods\<Name>\` exactly as shipped — nothing renamed, no load
  order prefix, the `.uplugin` and `AssetRegistry.bin` at the folder root and
  `Content\Paks` untouched — which is what makes the game mount it and read its
  registry. Nothing is put in `~mods`. An archive holding several plugin folders
  installs each as its own mod.
- Everything else works as usual: enable, disable (the folder is removed),
  uninstall, updates from Nexus or GitHub, the version vault, squad profiles and
  conflict detection. Renaming a plugin mod changes only the name you see — the
  folder on disk must keep the plugin's own name, so it stays put. Plugin mods
  are not in the Load Order list, because the game does not order them.
- **Already copied some in by hand?** The existing-mods scan (Hangar Bay →
  Import) now finds every plugin folder in `SWZeroCompany\Mods` that Mod Command
  doesn't already manage and offers to adopt it, right where it is, with its
  name and version read from its own files. Diagnostics has a new row for the
  folder: how many plugin folders are there, and how many are managed here.
- One caution, from the mod authors themselves: **unequip anything from a plugin
  mod in game and save before you disable or remove it.** Saves record modded
  gear by where its files live, so pulling the folder out while a squaddie is
  wearing it can upset the save. Mod Command now says so when you disable or
  uninstall one.

**The portable exe now unpacks to a folder you can whitelist**
- Every launch, the portable exe unpacks the app into a temporary folder and
  runs it from there. That folder used to have a different random name each
  time, so when antivirus quarantined a file out of it (`ffmpeg.dll` was the
  usual victim, giving "ffmpeg.dll was not found" at launch) there was nothing
  you could add to your exclusions, and re-downloading never helped.
- The folder is now always `%TEMP%\ZeroCompanyModCommand` (normally
  `C:\Users\<you>\AppData\Local\Temp\ZeroCompanyModCommand`). Add that one path
  to your antivirus exclusions and the problem stays fixed. Nothing else moves:
  settings still live in `%APPDATA%\ZeroCompanyModCommand` and mods still live
  in the game folder.
- If part of the runtime is missing when the app starts, it now says so — a
  message naming the folder, listing the missing files and explaining that
  antivirus most likely quarantined them — instead of failing silently or
  opening a broken window.

**Adult-rated mods are out of the Holonet listing by default**
- Browsing the Holonet — the default listing and any category — no longer
  turns up mods Nexus has flagged as adult, and the Featured Transmissions
  strip leaves them out too. Search still finds them: type a name and you get
  every match, adult or not, each marked with an **18+** tag. A "Show adult
  content" checkbox beside the Holonet's search box puts them back in the
  listing, and the app remembers your choice.

**Mod updates are checked in the background every hour**
- Mod update checks now also run while the app is open, once an hour, instead
  of only when it starts. Leave Mod Command running and the Hangar Bay's
  update badges keep themselves current on their own.
- The startup check now runs when the last one is over an hour old — it used
  to wait twelve. Badges refresh on every check, so one that has been taken
  care of stops showing as available.
- The "updates available" toast only appears when the set of available updates
  actually changes, so an hourly re-check never nags you about the same ones
  again. "Check updates" in the Hangar Bay still runs the check on demand.

## v1.9.11 (2026-09-10)

**UE4SS from two sources: Nexus compatibility build and GitHub**
- The "UE4SS for Star Wars Zero Company" page on Nexus ships a game-specific
  compatibility build (stock UE4SS plus signatures for a tested game build),
  which is often the only UE4SS that works right after a game patch. Mod
  Command now reads that page too and offers the newest build from BOTH
  sources: the Settings card names the other source, and ⧗ Versions has a
  Nexus section (with the tested game build, marked when it matches yours)
  above the GitHub section.
- Installing from Nexus: premium accounts download directly; free accounts
  are taken to the page in the embedded Nexus panel, and the Mod Manager
  Download button installs it here. The runtime it replaces is kept, and
  UE4SS mods and their start order are untouched.
- Update detection follows the source you installed from: GitHub installs
  compare build ids, Nexus installs compare the page's current file. Toasts,
  the button label, Diagnostics and the update check say which source.

**retoc updates from GitHub**
- Settings → retoc now shows the installed version against the newest
  release on GitHub (trumank/retoc), with "⟳ Check GitHub" and "Update from
  GitHub" buttons. An updated copy lives in Mod Command's data folder and is
  preferred over the bundled one, so a new retoc never waits for a Mod Command
  release. The startup check, the update check and Diagnostics report it too.
  (Today the bundled 0.1.5 is the latest release; the card says so.)

## v1.9.10 (2026-09-10)

**UE4SS tells you when a newer build is out**
- UE4SS's experimental channel is a rolling release: the tag never changes,
  only the build inside it. Mod Command now records the exact build it
  installed (from the zip's name) and compares it with the current build at
  startup, in the update check, and in Settings → UE4SS. When you are behind,
  the card says so with both build ids and dates, the button becomes "Update
  to build …", the ⧗ Versions picker marks your row, and a toast appears once
  per new build. Diagnostics reports the installed build too.
- Copies not installed by Mod Command have no recorded build; the card says
  so and offers a reinstall to get current.

## v1.9.9 (2026-09-10)

**Config Editor finds a mod's settings wherever the mod keeps them**
- The editor used to skip a UE4SS mod's `dlls` and `Scripts` folders and stop
  two levels deep, so settings a mod ships next to its code — `dlls\settings.ini`
  (ZCUnlocked 1.4.2), `Scripts\config.lua`, `MXM\settings.lua` — never appeared.
  Every folder of a mod is now scanned, four levels deep.
- Lua settings files are editable too: a `.lua` counts when its name says
  config (`config.lua`, `settings.lua`, `options.lua`, `prefs.lua`…), so `main.lua`
  and other code stays out of the list. `.toml`, `.yml` and `.yaml` are accepted
  as well. `enabled.txt`, `modinfo.json`, mods.txt/mods.json, README/.md and
  .log files are never listed.

## v1.9.8 (2026-09-09)

**Swap UE4SS builds**
- Settings → UE4SS gained a ⧗ Versions button. Every UE4SS install now keeps
  the build it replaces (Binaries\Win64\dwmapi.dll + ue4ss\*, never your
  mods), and the picker restores any kept build in one click — so a frozen
  game version can keep the UE4SS that worked with it. Restoring keeps the
  current build too, so every swap is reversible. Up to five builds are kept.
- The picker also lists the GitHub releases, newest build first, with the
  recommended rolling experimental build marked. The stable 3.0.x zips are
  shown but not installable: they use a flat layout this manager cannot
  deploy and predate UE 5.6 support.
- The Settings card shows which build Mod Command installed. "Download &
  install" still fetches the recommended build.

## v1.9.7 (2026-09-09)

- With the update freeze on, LAUNCH GAME now stops and explains before going
  to Steam: Steam will run its update check and, while an update is pending,
  refuse with "Disk write error – appmanifest_2075800.acf" (the freeze at
  work, not a broken install). OK launches through Steam exactly as before;
  Cancel keeps you on your current build and points at DIRECT LAUNCH.

## v1.9.6 (2026-09-09)

**Two launch buttons, two clear jobs**
- LAUNCH GAME always launches through Steam now, even with the update freeze
  on (it used to switch to a direct start silently). Steam runs its update
  check on that path; with the freeze on and an update pending it shows
  "Disk write error", and Mod Command warns you first.
- DIRECT LAUNCH is the no-update path: local exe, Steam's app-id environment
  set, no relaunch through Steam, no update check.
- The freeze card, its confirmation, Diagnostics and the README say which
  button does what.

## v1.9.5 (2026-09-09)

**Direct launches now really bypass Steam**
- Measured while building 1.9.4: the game calls Steam's "restart if
  necessary" check on boot, so an exe started directly exited within five
  seconds and Steam relaunched it — through Steam's normal launch path,
  update check included. Every direct launch since the update freeze was
  introduced (1.5.0) behaved this way.
- Direct launches (the DIRECT LAUNCH button, the Settings shortcut, and the
  frozen LAUNCH GAME path) now start the exe with Steam's own app-id
  environment set, exactly as the Steam client does. The check then passes,
  the game keeps running under Mod Command's launch, and no update check
  runs. Verified: the launched process stays alive with no Steam-parented
  copy appearing.

## v1.9.4 (2026-09-09)

**Backup launch button + a clear explanation of the update-freeze error**
- New DIRECT LAUNCH button under LAUNCH GAME in the sidebar: starts the game's
  local exe with no Steam update check. Slimmer and muted so it reads as the
  backup option. Hidden on Linux (Proton launches go through Steam) and for
  the EA App edition (whose main button already starts the exe).
- The game's first patch showed what the update freeze looks like from
  Steam's side: pressing Play in Steam while the manifest is locked fails
  with "An error occurred while launching this game: Disk write error –
  appmanifest_2075800.acf". That is the freeze blocking the update, not a
  broken install. The freeze card, its confirmation, the status line, the
  Diagnostics entry and the launch toast now say so and tell you the two ways
  out: turn the freeze off to let Steam update, or keep launching from Mod
  Command to stay on your current build.

## v1.9.3 (2026-09-07)

**7-Zip ships with the app**
- `.7z` and `.rar` mod archives no longer need a separate 7-Zip install on
  Windows: the unmodified 7-Zip 25.01 command-line build (7z.exe + 7z.dll,
  LGPL, license included) rides along in `tools/7-Zip`. A path you set in
  Settings still wins, then the bundled copy, then an installed 7-Zip, then
  PATH. Settings and Diagnostics say which copy is in use.
- Linux builds keep using the system 7-Zip (p7zip / 7zz) for now.

## v1.9.2 (2026-09-07)

**Update checks follow the file you actually installed**
- A Nexus-linked mod is flagged for update only when the site's own
  "update of an existing file" chain says a newer file replaced the one you
  installed. The page-level "Mod version" field (free text that authors rarely
  keep in sync) is no longer consulted, so a page whose field still says 1.0.1
  can't offer a "downgrade" from 1.0.2, and an old file line's number can't
  masquerade as an update for a different line.
- Mods linked by name without a file id, or whose file was retired without a
  chain, fall back to the newest main file — and only when it is strictly newer.
- Premium in-place updates download the file the chain points at, never a
  different file line. Installs via a Nexus download link record the file's
  version instead of the page's.
- GitHub-linked mods are flagged only for a newer release tag, not merely a
  different one.

## v1.9.1 (2026-09-06)

**ZCSDK Runtime updates come from GitHub**
- The runtime that SDK-built content mods need (ZCSDKBridge + ZCSDKLoader) is
  now published by the Zero Company Mod SDK to the
  `EnvianMods/ZCSDK-Runtime-Release` repo. Mod Command reads that repo's
  `latest.json` at startup and installs the newest release from there, so a
  runtime update no longer waits for a Mod Command release.
- Settings → ZCSDK Runtime shows which version an install would use and where
  it comes from, offers "Update to x" when the installed copy is behind the
  newest release, and gained a "Check for updates" button that re-reads the
  repo immediately. A one-time notice appears at startup when an installed
  runtime is behind a new release.
- The copy bundled with the app (`tools/ZCSDKRuntime.zip`, now 0.5) stays as
  the offline fallback: when GitHub is unreachable, or the download fails, the
  bundled copy installs instead.
- "Update available" now means a part is genuinely behind (numeric compare)
  or unversioned; a hand-deployed dev copy that is newer than the package no
  longer shows as an update.

## v1.9.0 (2026-09-06)

**Installing another version of a mod joins its existing entry**
- When a mod's `modinfo.json` names the same title (and author) as a mod you
  already have, installing it no longer creates a second entry. A **newer**
  version replaces the installed one and archives the old version; an **older**
  version is archived as an alternate without touching your install; the
  **same** version is a reinstall. The mod keeps its name, enabled state, load
  and start-order slots, and its place in your profiles.
- Every archived version shows in the mod's **⧗ versions** button, so you can
  roll back or load a different version for testing in one click. Version
  history now follows the title the author shipped, so renaming a mod no longer
  strands its archived versions.

**Nothing is stored beside the app any more**
- Settings and working data now live in your per-user app-data folder
  (`%APPDATA%\ZeroCompanyModCommand` on Windows). A data folder from an
  earlier version found next to the exe is copied there on first start and
  left behind renamed `.migrated-<date>`, never deleted.
- The mod archive in the game folder is now `ModCommandArchive`. An existing
  `ZeroCompanyModArchive` is renamed in place on first start, with everything
  in it (library, backups, archived versions, mirrored manifest) untouched.

## v1.8.3 (2026-09-05)

**Linked the wrong page? Unlink or relink any mod**
- Clicking a linked mod's **◈ NEXUS** or **⎇ GITHUB** badge now opens the
  source dialog instead of jumping straight to the website. A new **Current
  source** section shows what the mod is linked to, with **↗ View page** to
  check it (Nexus pages open inside the app) and **⊘ Unlink** to detach the mod
  back to LOCAL. Pick a different match in the sections below to relink it.
- Unlinking also clears any pending update prompt, so a mistaken link can't
  keep offering updates from the wrong page.

## v1.8.2 (2026-09-05)

**Link mods finds the right Nexus page — even when the title looks nothing like the mod**
- The **Link mods** button now walks your unlinked mods one at a time in a
  wizard. Each step shows the best Nexus match pre-selected in a dropdown (open
  it for the other top candidates), a **↗ View page** button that opens that
  mod's Nexus page inside the app so you can check it before committing, and a
  search box (by title *or* author) for when the recommendations are wrong.
  **Link** attaches your pick and moves on; **Skip** leaves a mod unlinked;
  **Cancel** stops at any point.
- Matching is far smarter. It reads everything a mod record knows — its local
  name, the archive it was installed from, and its author — and adds up the
  evidence from every route: file hash, the Nexus download's embedded mod id,
  a catalog-wide index of every mod's uploaded file names, title search, and
  author search. A mod named after its archive ("ZCUnlocked") is now found even
  though its Nexus page is titled something completely different.
- The file-name index is built once (a progress bar shows it), cached, and only
  refreshes mods that have changed on Nexus since, so repeat scans are instant.

## v1.8.1 (2026-09-05)

**Link mods now matches UE4SS mods, and lets you confirm every match**
- The **Link mods** button (Command Deck toolbar) used to only recognize mods
  Nexus indexes by file hash — in practice loose-pak uploads — so it couldn't
  identify UE4SS mods at all. It now also searches Nexus by name, so mods like
  script and DLL tweaks get candidate sources too.
- Because a name match is a best guess, nothing is linked automatically. Link
  mods now opens a review panel listing each unlinked mod with its candidate
  Nexus sources (with author, version, and a confidence label). Tick the ones
  you want, pick the right source from the dropdown, and press **Link selected**.
  Strong matches are pre-ticked for you; weaker guesses are shown but left for
  you to decide. Mods with no match tell you to link them by hand from their
  LOCAL badge.

## v1.8.0 (2026-09-05)

**Free Nexus accounts can now download and install without leaving the app**
- Pressing Install on a mod (or updating one, or picking a specific version)
  now opens that mod's real Nexus page inside Mod Command, in an isolated,
  themed panel. Sign in if asked, press the page's **Mod Manager Download**
  button, and the file downloads and installs right here — with a progress bar
  and an "Installed ✓" confirmation that closes the panel for you.
- This closes the one gap free accounts had: Nexus only issues download links to
  a logged-in session (never through the API), so the manager brings the page to
  you instead of sending you out to a separate browser. Premium accounts still
  install fully in-app as before, and the website "Mod Manager Download" button
  (nxm://) still works too.
- The embedded page is shown faithfully and runs in its own isolated session; a
  "Sign in to Nexus" control and an "Open in browser" fallback are always there.

## v1.7.1 (2026-09-05)

**Interface**
- The Command Deck is decluttered: the leftover "Hangar Bay" heading and its
  subtitle — a remnant of an earlier window merge — are gone. The installed-mod
  list now follows the overview cards directly, under a slim divider.
- The action buttons above the mod list are slimmer, and **Install folder** and
  **Open ~mods** moved to Settings → Shortcuts, keeping the toolbar focused on
  everyday actions (Check updates, Install archive, Import existing, Config Editor).

**Polish**
- New application icon — the app's holo emblem (a cyan hexagon with an amber
  command hub) now appears on the executable, the window, and the taskbar in
  place of the default Electron icon.

## v1.7.0 (2026-09-05)

**Interface**
- The Command Deck's overview cards are slimmer, taking less vertical space
- The config editor is renamed **Config Editor** and opens as a full-screen
  window from a button in the Hangar Bay action row (it no longer has its own
  sidebar tab); the redundant external Nexus link was removed from that row
  since in-app browsing lives in the Holonet tab
- The Hangar Bay action buttons stay on one line and shrink to fit instead of
  wrapping when the window is narrow

**Content mods built with the Zero Company Mod SDK install like any other pak mod**
- SDK packages ship two sidecars beside the pak trio — `<Mod>.AssetRegistry.bin`
  (the mod's asset registry, so the game can enumerate its new items) and
  `<Mod>.zcsdk.lua` (the runtime manifest). They now install and deploy to
  `~mods` next to the renamed paks, keeping their exact names (the runtime finds
  the manifest by suffix and resolves the registry relative to it); previously
  they were dropped as "non-pak files". Enable/disable, profiles, the version
  vault, multi-mod archives, loose-pak installs (when the folder holds one pak
  group), and Import existing (a hand-copied package in `~mods`) all carry them
- Hangar rows show a ◆ SDK chip on such mods; it turns amber ("RUNTIME MISSING")
  and installs the runtime on click while the game can't discover the content

**ZCSDK Runtime — one-click prerequisite, bundled with the app**
- Settings → ZCSDK Runtime installs the two UE4SS mods that SDK-built content
  mods need (ZCSDKBridge + ZCSDKLoader) from a package bundled with Mod Command —
  nothing to download. UE4SS is fetched first when it is missing. Installing an
  SDK-built mod without a working runtime offers the install right away
- Re-running replaces earlier copies by name (including adopted dev copies whose
  files drifted on disk) after vaulting them, keeps their UE4SS start-order
  slots, and never leaves duplicate folders; the card offers "Update to x.y"
  when the bundled package is newer or the installed copy is unversioned
- Diagnostics and support reports include the runtime's state

**Fixes**
- Zip extraction now uses Windows' own bsdtar by its full path, then the built-in
  extractor, then 7-Zip when present. A bare `tar` on the PATH could be GNU tar
  (which can't read zips), and the built-in extractor rejects the `./` directory
  entry some tools put in zips — SDK-built packages included

## v1.6.0 (2026-09-04)

**Your mod archive now lives in the game folder — and survives everything**
- The archive (installed mods, game-file backups, version vault, and a mirror
  of the manager's records) now defaults to `<game>\ZeroCompanyModArchive`.
  Deleting or updating the app no longer touches your mods: a fresh install
  finds the archive and restores everything automatically — names, versions,
  origins, enabled states, load order, squad profiles, archived versions
- Settings → Paths → Mod archive: move it anywhere (contents are copied,
  verified, then removed from the old location) or reset to the game-folder
  default. Existing installs migrate their archive automatically on first start

**Import from mod managers — not just game files**
- Import existing now also finds: orphaned entries in the manager's own
  archive (a lost settings file no longer strands your mods), a previous Mod
  Command data folder, and other managers' libraries in known locations —
  plus "Import from a manager folder…" for anywhere else
- A Mod Command archive restores with full metadata; foreign libraries import
  every mod folder as its own entry, then try to identify each on Nexus (md5)
  so names and update tracking come back

**Choose any version from the Holonet**
- Every Holonet card gains a ⧗ version picker listing all files the mod's
  Nexus page offers (newest first, with category, size, and date). Premium
  accounts install any version directly — switching an installed mod vaults
  the current version first; free accounts get routed to the exact files page
- Cards refresh in place after any install: buttons flip to "✓ Installed"
  (or "⬆ Update") immediately, without reloading the mod list from Nexus

**First-run experience**
- A setup assistant on first launch walks through game detection, getting and
  saving the Nexus API key (with a link to the key page and step-by-step
  instructions), and registering nxm:// one-click downloads; reopen it any
  time via Settings → Setup assistant
- Settings gains the same API-key guidance and link
- Holonet default sort is now Most endorsed

**Streamlined layout — five tabs instead of seven**
- The Command Deck and Hangar Bay are one tab: the operational overview on
  top, the full mod list (actions, squad profiles, Enable/Disable all) below
- Diagnostics and Load Order are one tab: compact health tiles on top (hover
  for full text), the UE4SS start order next, conflict analysis after it, and
  the pak & IoStore load order at the bottom

## v1.5.0 (2026-09-04)

**Version vault — roll back mod versions, pin them in profiles**
- Whenever a mod updates, the outgoing version is archived automatically (the
  newest 5 per mod are kept). A new ⧗ version button on every Hangar Bay row
  opens the vault: one click rolls back to any archived version — and rolling
  back archives the current version first, so you can roll forward again
- Squad profiles now pin the exact version of every mod they were saved with:
  applying a profile swaps versions back in from the vault where they differ
  (with a clear note when an archived version is no longer available)

**Game update freeze (experimental, opt-in)**
- New Settings toggle that stops the game auto-updating overnight and breaking
  a modded playthrough: it sets Steam's own "update only on launch" flag and
  locks the game's Steam manifest so no update can be scheduled, and the
  Launch button starts the game directly while frozen (a Steam launch is what
  triggers the update check). The freeze is re-asserted at startup if Steam
  unlocked the manifest, Diagnostics reports its state, and turning it off
  restores everything
- Honest limits, shown before enabling: launching from the Steam UI itself can
  still force an update, and online modes may require the current build.
  Steam installs only — EA App users get pointed at the EA App's own
  auto-update setting

**Hangar Bay & Holonet quality of life**
- Enable all / Disable all buttons (disable-all runs one aggregate file-
  ownership check first, so hand-edited files are never silently removed)
- Holonet and Forge cards now show when a mod is already installed: a green
  "IN HANGAR" badge (with a disabled note when all its entries are off), the
  Install button becomes "✓ Installed", and if an update is waiting the card
  offers "⬆ Update" directly

## v1.4.0 (2026-09-04)

**Support reports & sanitized logs**
- Diagnostics gains **Copy support report** and **Save report…**: one text
  block with everything a bug report needs — app/game/launcher/build info,
  tool status, the full mod list (type, version, origin, priorities, install
  build, EA status, pending updates), conflict pairs, UE4SS hook collisions,
  duplicates, missing deployed files, the health scan, and the session log
- Everything is sanitized before it reaches the clipboard or a file: the game
  path, the manager's data folder, your user-profile path, username, and
  machine name are replaced with placeholders; the Nexus API key is never
  included at all
- New session log: the manager records installs, enables/disables, order
  applies, update checks, guided installs, startup recovery, and every error
  in memory (nothing written to disk) — the report carries the recent tail

## v1.3.0 (2026-09-04)

**Multi-mod archives: every mod becomes its own entry**
- An archive that packs several mods now installs each as its own entry, so
  they can be enabled, ordered, updated, and removed separately:
  - every folder with `Scripts/main.lua` or `dlls/main.dll` is one UE4SS mod
    (previously only the first folder in such an archive was installed)
  - pak/utoc/ucas containers split by their containing folder — a mod that
    ships several paks in one folder stays one entry; folders under a
    `LogicMods` path keep their LogicMods deployment
  - each entry reads its own folder's `modinfo.json` for title/version/author
    and EA-compatibility declarations
  - UE4SS runtime archives, game-folder trees, and single mods never split
- Nexus/GitHub downloads that split still track their download: every entry
  carries the origin, and updating any of them replaces all sibling entries
  from a fresh download (enabled state and load-order positions are preserved
  by name across the update)
- Fixed: a Nexus/GitHub download that ships a FOMOD installer now opens the
  guided steps (previously the wizard only opened for local archive installs),
  and the finished install keeps the download's update tracking

## v1.2.0 (2026-09-04)

**EA App support — bridging the Steam and EA mod communities**
- The EA App edition of the game is now detected (registry + EA Games library
  scan, `__Installer` signature) alongside Steam installs; every mod format
  deploys identically for EA players
- Launch works for the EA edition (direct exe launch; the Launch button and
  Command Deck show which launcher owns the install)
- Per-mod EA compatibility: a mod's `modinfo.json` can declare
  `"eaCompatible": false` or `"launchers": ["steam"]`, and an owner-curated
  community list (ea-compat.json, updates live like the featured roster) flags
  known Steam-only mods by Nexus id. EA users see a red warning chip and a
  confirm before enabling; Steam users see an FYI chip so shared setups don't
  surprise EA friends. Diagnostics reports both directions

**Game-build incompatibility warnings**
- Every install/adoption records the game build it happened under (Steam
  manifest build id, or an exe fingerprint for EA/manual installs)
- When the game updates, affected mods get a "game updated" chip and a
  Diagnostics warning; after testing a mod, one click marks it verified on the
  current build

**UE4SS start order**
- New start-order panel in Load Order: drag enabled UE4SS mods; entries are
  written as one managed block in mods.txt placed just before the runtime's
  Keybinds entry, with its "do not move up" warning kept attached
- DLL-pass / Lua-pass tags reflect UE4SS's two start passes (every DLL mod
  starts before any Lua mod; order applies within each pass)
- Everything else in mods.txt — runtime entries, comments, hand-added mods —
  is preserved untouched; a managed mod hand-placed elsewhere moves into the
  block; enabled.txt markers are retired once the block is authoritative

**Linux / Proton / Steam Deck**
- Steam library discovery on Linux (native, classic, and flatpak locations),
  Proton compat-prefix detection, and an AppImage build target
- nxm:// one-click downloads register via a .desktop entry + xdg-mime
- Diagnostics gains Proton guidance (the WINEDLLOVERRIDES line UE4SS needs —
  never applied automatically) and Steam Deck notes; 7-Zip is found via p7zip
- The Launch button routes through Steam so Proton and launch options apply

## v1.1.0 (2026-09-04)

**Guided installers (FOMOD)**
- Archives that ship a FOMOD installer script now install by answering the
  author's own questions — option groups with descriptions, images and
  recommended answers, conditional steps driven by earlier choices, and a Back
  button that returns a step exactly as you left it
- Only the files your answers select are installed; they go through the same
  classification, library, and deploy pipeline as any other mod, and the
  download's update tracking keeps working
- The mod's title/version/author/description come from `fomod/info.xml`
- Installer scripts are read, never executed; every path in them is
  re-validated outside the UI before anything is written. Conditions on other
  game plugins or tool versions don't apply to Zero Company — they're shown as
  a warning and treated as unmet

**Game-folder replacement mods**
- New GAMEFILES mod type: archives laid out against the game root
  (`SWZeroCompany/...`, `Engine/...` — e.g. replacement movies) now install as
  managed mods. The original of every game file a mod replaces is backed up
  first and restored when the mod is disabled or uninstalled
- Two game-folder mods replacing the same file are flagged as a conflict on the
  exact path they both touch

**Safety**
- SHA-256 ownership: every installed and deployed file's hash is recorded.
  Disable/uninstall verifies the deployed files first — a file changed outside
  the manager stops the operation and asks before anything is deleted
- The Nexus API key is now stored encrypted with your OS user credentials
  (Windows DPAPI via Electron safeStorage); an existing plaintext key is
  migrated automatically on first start
- Archive extraction rejects path traversal and strips symbolic links

**Load order pipeline**
- Review before apply: applying a drafted order first shows every conflict pair
  and which winners change, for confirmation
- One-step rollback: “Undo last apply” restores the previous order (and undoes
  the undo if pressed again)
- Startup recovery: enabled mods whose deployed files went missing (game
  update, manual cleanup) are redeployed automatically from the library

## v1.0.0 (2026-09-01)

First public release.

**Mod management**
- Archive/folder/loose-pak installs (drag & drop), auto-classification
  (pak / IoStore / LogicMods / UE4SS mods / UE4SS runtime), enable/disable with a
  canonical mod library, rename, uninstall
- Friendly mod metadata: any mod (UE4SS or pak/IoStore) can ship a `modinfo.json`
  (`{"title", "version", "author", "description"}`) to control its display name
  and details in the Hangar Bay
- Import existing mods: adopts manually-installed mods (paks in ~mods, LogicMods,
  UE4SS folders) into full management without touching the game files. Adopted
  files matching a Nexus upload are identified automatically (md5); anything else
  can be linked by hand — click a mod's LOCAL badge to attach its Nexus page or
  curated GitHub repo so updates get tracked
- Squad profiles: save/apply/delete named mod sets with load order

**Conflict & health detection**
- CONFIRMED asset-overlap conflicts (retoc container inspection), SUSPECTED
  filename conflicts, pairwise conflict report and N×N compatibility matrix
- UE4SS hook & keybind scanning across managed and unmanaged mods
- Duplicate-mod detection: flags the same UE4SS mod active under two folders
  (double execution causes frame stutter); names each folder and which is managed
- Diagnostics: installation health scan and deployed-file audit

**Load order**
- Drag-to-reorder with priority renumbering, one-click suggested order

**Two mod sources + updates**
- Holonet: in-app Nexus Mods browser (search, category filters, sorting, paging)
  with the Featured Transmissions promo strip
- The Forge: curated GitHub mods (owner-vetted allowlist, updates live), installs
  from release archives only, behind a confirmation dialog
- nxm:// one-click download handler; Nexus API key management
- Mod update checks (automatic + on demand): GitHub mods and Nexus premium update
  in place preserving load order/names/enabled state; free Nexus accounts get a
  flagged link and the returning download replaces the old version
- Launcher update banner: the app announces when a newer launcher version is out

**Quality of life**
- Datapad: config editor for game INIs, UE4SS settings and mod configs —
  structured value editing that preserves formatting, automatic first-save backups
- UE4SS one-click runtime install
- Launch via Steam or directly; portable single-exe distribution
