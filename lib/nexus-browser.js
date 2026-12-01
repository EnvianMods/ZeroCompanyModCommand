'use strict';
// Sec-CH-UA client hints for the embedded Nexus panel.
//
// Chrome sends the low-entropy client hints (Sec-CH-UA, Sec-CH-UA-Mobile,
// Sec-CH-UA-Platform) on every request to a secure origin. In Electron only
// requests made by a page's own renderer carry them; navigations (the page
// itself, Cloudflare's challenge iframe) and worker requests go out without
// them, which Cloudflare reads as a bot. The values are not invented here:
// they are the bundled Chromium's own navigator.userAgentData, read once from
// the app window (learnClientHints), and they are only added to requests
// that lack them.

let lowEntropyHints = null;

function hintsFromUserAgentData(d) {
  if (!d || !Array.isArray(d.brands) || !d.brands.length) return null;
  return {
    'sec-ch-ua': d.brands.map((b) => `"${b.brand}";v="${b.version}"`).join(', '),
    'sec-ch-ua-mobile': d.mobile ? '?1' : '?0',
    'sec-ch-ua-platform': `"${d.platform || ''}"`,
  };
}

async function learnClientHints(webContents) {
  try {
    const d = await webContents.executeJavaScript(
      '(() => { const d = navigator.userAgentData; return d ? { brands: d.brands.map((b) => ({ brand: b.brand, version: b.version })), mobile: d.mobile, platform: d.platform } : null; })()');
    const h = hintsFromUserAgentData(d);
    if (h) lowEntropyHints = h;
  } catch (_) {}
  return lowEntropyHints;
}

// Chrome sends client hints to potentially trustworthy origins only.
function sendsHints(url) {
  return /^https:\/\//i.test(url) || /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//i.test(url);
}

// Returns the headers with the hints added when the request has none.
function withClientHints(headers, url, hints = lowEntropyHints) {
  if (!hints || !sendsHints(String(url || ''))) return headers;
  const have = new Set(Object.keys(headers || {}).map((k) => k.toLowerCase()));
  if (have.has('sec-ch-ua')) return headers;
  const out = { ...(headers || {}) };
  for (const [k, v] of Object.entries(hints)) if (!have.has(k)) out[k] = v;
  return out;
}

module.exports = { hintsFromUserAgentData, learnClientHints, withClientHints };
