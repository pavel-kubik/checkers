// Relay-only privacy mode (T5.5): rtcConfig in the LOBBY block of public/index.html.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const block = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
const lob = new Function(block('/*I18N*/', '/*END I18N*/') + block('/*LOBBY*/', '/*END LOBBY*/') +
  'return {rtcConfig,hasRelay,lobbyView,FAIL_TEXT,RELAY_KEY,t,setLang};')();

const STUN = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }];
const WORKER = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: ['stun:stun.cloudflare.com:3478'] },
  { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:80?transport=tcp', 'turns:turn.cloudflare.com:443?transport=tcp'], username: 'u', credential: 'c' },
];

test('setting off: the server list is passed through unchanged, no transport policy', () => {
  assert.deepEqual(lob.rtcConfig(WORKER, false), { iceServers: WORKER });
  assert.deepEqual(lob.rtcConfig(STUN, false), { iceServers: STUN });
  assert.deepEqual(lob.rtcConfig(undefined, false), { iceServers: [] });
});

test('setting on: relay policy, only TURN servers and URLs, credentials kept', () => {
  const c = lob.rtcConfig(WORKER, true);
  assert.equal(c.iceTransportPolicy, 'relay');
  assert.deepEqual(c.iceServers, [WORKER[2]]);
  assert.ok(lob.hasRelay(c.iceServers));
  for (const s of c.iceServers) for (const u of [].concat(s.urls)) assert.match(u, /^turns?:/);
});

test('setting on: STUN URLs mixed into a TURN entry are dropped, string urls work', () => {
  const c = lob.rtcConfig([{ urls: ['stun:x:3478', 'turn:x:3478'], username: 'a', credential: 'b' }, { urls: 'turns:y:443' }], true);
  assert.deepEqual(c.iceServers, [{ urls: ['turn:x:3478'], username: 'a', credential: 'b' }, { urls: ['turns:y:443'] }]);
});

test('setting on without any relay (file://, no TURN secrets, /api/turn down): null, never direct', () => {
  assert.equal(lob.rtcConfig(STUN, true), null);
  assert.equal(lob.rtcConfig([], true), null);
  assert.equal(lob.rtcConfig(undefined, true), null);
  assert.equal(lob.rtcConfig([null, { urls: [] }], true), null);
});

test('the input list is not changed', () => {
  const list = JSON.parse(JSON.stringify(WORKER));
  lob.rtcConfig(list, true);
  assert.deepEqual(list, WORKER);
});

test('norelay failure has its own text and can be retried', () => {
  lob.setLang('en');
  assert.equal(lob.FAIL_TEXT.norelay, 'norelay');
  const v = lob.lobbyView({ role: 'host', phase: 'failed', reason: 'norelay', failedAt: 0, relay: false, opp: false });
  assert.equal(v.msg, lob.t('fail.norelay'));
  assert.match(v.msg, /Hide my IP address/);
  assert.equal(v.bad, true);
  assert.equal(v.retry, true);
});

test('the setting is a device-local key and the page wires it into the peer connection', () => {
  assert.equal(lob.RELAY_KEY, 'checkers.relayOnly');
  assert.match(html, /<input type="checkbox" id="relayChk">/);
  assert.match(html, /new RTCPeerConnection\(cfg\)/);
  assert.ok(!/new RTCPeerConnection\(\{iceServers/.test(html), 'every peer connection goes through rtcConfig');
});
