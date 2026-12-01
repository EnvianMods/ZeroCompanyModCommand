'use strict';
const test = require('node:test');
const assert = require('node:assert');
const nexusHttp = require('../lib/nexus-http');
const { hintsFromUserAgentData, withClientHints } = require('../lib/nexus-browser');

const ELECTRON_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Zero Company Mod Command/1.9.24 Chrome/140.0.7339.0 Electron/44.0.0 Safari/537.36';

test('the app-wide fallback UA and the panel session UA are the same identified string', () => {
  const fallback = nexusHttp.identifiedUserAgent(ELECTRON_UA);
  // The session starts from the fallback and is identified again: no change.
  assert.strictEqual(nexusHttp.identifiedUserAgent(fallback), fallback);
  const ver = nexusHttp.appHeaders()['Application-Version'];
  assert.match(fallback, new RegExp(` ZeroCompanyModCommand/${ver.replace(/\./g, '\\.')} Chrome/140`));
  assert.match(fallback, /Electron\/44\.0\.0/);
  assert.doesNotMatch(fallback, /Zero Company Mod Command\//);
});

const HINTS = hintsFromUserAgentData({
  brands: [{ brand: 'Chromium', version: '140' }, { brand: 'Not=A?Brand', version: '24' }],
  mobile: false, platform: 'Windows',
});

test('client hints are built from navigator.userAgentData', () => {
  assert.deepStrictEqual(HINTS, {
    'sec-ch-ua': '"Chromium";v="140", "Not=A?Brand";v="24"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
  });
  assert.strictEqual(hintsFromUserAgentData(null), null);
  assert.strictEqual(hintsFromUserAgentData({ brands: [] }), null);
});

test('client hints fill only secure requests that lack them', () => {
  const nav = withClientHints({ Accept: 'text/html' }, 'https://challenges.cloudflare.com/x', HINTS);
  assert.strictEqual(nav['sec-ch-ua'], HINTS['sec-ch-ua']);
  assert.strictEqual(nav.Accept, 'text/html');
  const own = { 'Sec-CH-UA': '"page"', 'Sec-CH-UA-Mobile': '?0' };
  assert.strictEqual(withClientHints(own, 'https://www.nexusmods.com/', HINTS), own);
  const plain = { Accept: '*/*' };
  assert.strictEqual(withClientHints(plain, 'http://example.com/', HINTS), plain);
  assert.strictEqual(withClientHints(plain, 'https://www.nexusmods.com/', null), plain);
});

test('cookie-loss marker: missing after it was planted is reported; first run and present are fine', () => {
  const { cookieMarkerCheck, COOKIE_MARKER } = require('../lib/nexus-panel');
  assert.strictEqual(COOKIE_MARKER.host, 'mc-cookie-check.invalid');
  const mark = { name: 'mc_cookie_check', domain: 'mc-cookie-check.invalid' };
  const other = { name: 'mc_cookie_check', domain: 'evil.example' };
  assert.deepStrictEqual(cookieMarkerCheck([mark], '2026-12-01T00:00:00Z'), { marker: true, problem: null });
  assert.deepStrictEqual(cookieMarkerCheck([], null), { marker: false, problem: null }, 'first run: nothing planted yet');
  const lost = cookieMarkerCheck([other], '2026-12-01T00:00:00Z');
  assert.strictEqual(lost.marker, false);
  assert.match(lost.problem, /could not be read back/);
  assert.deepStrictEqual(cookieMarkerCheck(null, '2026-12-01T00:00:00Z'), { marker: false, problem: null }, 'unreadable store is reported by the caller');
});

test('the support report carries the panel cookie line', () => {
  const { createPanelDiary } = require('../lib/nexus-panel');
  const d = createPanelDiary();
  assert.ok(d.reportLines().includes('Panel cookies: no problem detected'));
  d.cookieProblem('lost');
  assert.ok(d.reportLines().includes('Panel cookies: lost'));
});
