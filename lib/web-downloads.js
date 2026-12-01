'use strict';
// Free Nexus accounts start downloads on the website, and the nxm:// link that
// comes back cannot say which mod row asked for it. These remember that (an
// optional file pressed on a particular row must land under that row) and
// apply it to the install plan, exactly as the premium path does.

const PENDING_WEB_MS = 60 * 60 * 1000;

// `${modId}:${fileId}` -> { parentId, at }. Entries expire, so a stale one
// never re-parents a later download; taking one removes it.
function createPendingWebDownloads({ ttlMs = PENDING_WEB_MS, now = Date.now } = {}) {
  const map = new Map();
  const key = (modId, fileId) => `${Number(modId)}:${Number(fileId)}`;
  return {
    remember(modId, fileId, parentId) {
      if (parentId) map.set(key(modId, fileId), { parentId, at: now() });
      else map.delete(key(modId, fileId));
    },
    // The entry without removing it: handleNxm reads it before the download
    // and takes it only once the install went through, so a failed download
    // keeps the row for the retried link.
    peek(modId, fileId) {
      const hit = map.get(key(modId, fileId)) || null;
      return hit && now() - hit.at < ttlMs ? hit : null;
    },
    take(modId, fileId) {
      const k = key(modId, fileId);
      const hit = map.get(k) || null;
      map.delete(k);
      return hit && now() - hit.at < ttlMs ? hit : null;
    },
    get size() { return map.size; },
  };
}

// The user pressed the button on a specific mod row: that row is the parent,
// even when another entry of the same Nexus mod is installed too. A child of
// that row which IS this file (or an older one on its update chain) is
// replaced rather than joined by a second copy.
// updateChain(updates, fileId) -> the file ids that fileId was updated to.
function pinPlanToParent(plan, mods, modId, fileId, updates, parentMod, updateChain) {
  if (!parentMod || plan.parentId === parentMod.id) return plan;
  const child = mods.find((m) => m.parentId === parentMod.id
    && m.origin && m.origin.type === 'nexus' && m.origin.modId === modId
    && (m.origin.fileId === fileId
      || (m.origin.fileId != null && updateChain(updates, m.origin.fileId).includes(fileId)))) || null;
  return {
    ...plan, parentId: parentMod.id, mode: child ? 'replace-child' : 'child',
    childId: child ? child.id : null, childFileId: child ? child.origin.fileId : null,
  };
}

module.exports = { PENDING_WEB_MS, createPendingWebDownloads, pinPlanToParent };
