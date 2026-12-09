// Rules picker (VARPICK block in public/index.html) and variant-aware quick match (T4.2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VARIANTS } from '../shared/engine.js';
import { Matchmaker, queueVariant } from '../shared/match.js';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const block = html.slice(html.indexOf('/*VARPICK*/'), html.indexOf('/*END VARPICK*/'));
const P = new Function(block + 'return {pickVariant,varRows,VAR_KEY,VAR_LOCALES};')();

test('pickVariant: saved choice, then the browser locale, else English', () => {
  const p = (s, l) => P.pickVariant(s, l, VARIANTS).id;
  assert.equal(p(null, ['ru-RU']), 'russian');
  assert.equal(p(null, ['uk']), 'russian');
  assert.equal(p(null, ['kk-KZ', 'en']), 'russian');
  assert.equal(p(null, ['en-UA']), 'russian', 'region counts too');
  assert.equal(p(null, ['en-US', 'ru']), 'english', 'the first real preference decides');
  assert.equal(p(null, ['de-DE']), 'english');
  assert.equal(p('english', ['ru-RU']), 'english', 'a saved choice beats the browser');
  assert.equal(p('russian', ['en-US']), 'russian');
  assert.equal(p('nope', ['ru']), 'russian', 'unknown saved value is ignored');
  assert.equal(p('__proto__', []), 'english');
  assert.equal(p(undefined, undefined), 'english');
  assert.equal(p(null, ['pt-BR']), 'brazilian');
  assert.equal(p(null, ['pt-PT']), 'brazilian');
  assert.equal(p(null, ['pt']), 'brazilian');
  assert.equal(p(null, ['en-BR']), 'brazilian', 'region counts too');
  assert.equal(p(null, ['es-ES', 'pt-BR']), 'spanish', 'the first real preference decides');
  assert.equal(p('brazilian', ['ru-RU']), 'brazilian', 'a saved choice beats the browser');
  assert.equal(p(null, ['nl-NL']), 'international');
  assert.equal(p(null, ['nl-BE']), 'international');
  assert.equal(p(null, ['fr-FR']), 'international');
  assert.equal(p(null, ['en-SN']), 'international', 'West African region counts too');
  assert.equal(p(null, ['pt-BR', 'nl']), 'brazilian');
  assert.equal(p('international', ['ru-RU']), 'international', 'a saved choice beats the browser');
  assert.equal(p(null, ['en-US']), 'english', 'US locale keeps English checkers - pool is chosen by hand');
  assert.equal(p('pool', ['en-US']), 'pool', 'a saved pool choice is kept');
  assert.equal(p(null, ['it-IT']), 'italian');
  assert.equal(p(null, ['it-CH']), 'italian');
  assert.equal(p(null, ['en-IT']), 'italian', 'region counts too');
  assert.equal(p(null, ['de-CH', 'it']), 'english', 'Swiss German keeps English');
  assert.equal(p('italian', ['ru-RU']), 'italian', 'a saved choice beats the browser');
  assert.equal(p(null, ['es-ES']), 'spanish');
  assert.equal(p(null, ['es-MX']), 'spanish');
  assert.equal(p(null, ['es']), 'spanish');
  assert.equal(p(null, ['ca-ES']), 'spanish', 'Catalan in Spain');
  assert.equal(p(null, ['en-AR']), 'spanish', 'region counts too');
  assert.equal(p(null, ['en', 'es-US']), 'spanish', 'plain English looks further');
  assert.equal(p(null, ['pt-BR', 'es']), 'brazilian', 'Brazil keeps Brazilian draughts');
  assert.equal(p('english', ['es-ES']), 'english', 'a saved choice beats the browser');
  assert.equal(p(null, ['cs-CZ']), 'czech');
  assert.equal(p(null, ['cs']), 'czech');
  assert.equal(p(null, ['sk-SK']), 'czech', 'Slovakia plays Czech rules');
  assert.equal(p(null, ['en-CZ']), 'czech', 'region counts too');
  assert.equal(p('english', ['cs-CZ']), 'english', 'a saved choice beats the browser');
  assert.equal(p(null, ['tr-TR']), 'turkish');
  assert.equal(p(null, ['tr']), 'turkish');
  assert.equal(p(null, ['ar-LB']), 'turkish', 'the Levant plays dama');
  assert.equal(p(null, ['en-KW']), 'turkish', 'region counts too');
  assert.equal(p(null, ['fil-PH']), 'filipino');
  assert.equal(p(null, ['fil']), 'filipino');
  assert.equal(p(null, ['tl']), 'filipino', 'Tagalog');
  assert.equal(p(null, ['ceb-PH']), 'filipino', 'Cebuano');
  assert.equal(p(null, ['en-PH']), 'filipino', 'region counts too');
  assert.equal(p('english', ['fil-PH']), 'english', 'a saved choice beats the browser');
  assert.equal(p(null, ['ar']), 'english', 'Arabic alone does not decide (North Africa plays other games)');
  assert.equal(p('english', ['tr-TR']), 'english', 'a saved choice beats the browser');
  assert.equal(P.VAR_KEY, 'checkers.variant');
  for (const id of Object.keys(P.VAR_LOCALES)) assert.ok(VARIANTS[id], id + ' exists in the engine');
});

test('picker lists every variant once with name, countries and summary keys that exist in every language', () => {
  const rows = P.varRows('russian', VARIANTS);
  assert.deepEqual(rows.map((r) => r.id), Object.keys(VARIANTS));
  assert.ok(rows.some((r) => r.id === 'brazilian'));
  assert.ok(rows.some((r) => r.id === 'international'));
  assert.ok(rows.some((r) => r.id === 'pool'));
  assert.ok(rows.some((r) => r.id === 'italian'));
  assert.ok(rows.some((r) => r.id === 'spanish'));
  assert.ok(rows.some((r) => r.id === 'czech'));
  assert.ok(rows.some((r) => r.id === 'turkish'));
  assert.ok(rows.some((r) => r.id === 'filipino'));
  assert.deepEqual(rows.filter((r) => r.on).map((r) => r.id), ['russian']);
  const I = new Function(html.slice(html.indexOf('/*I18N*/'), html.indexOf('/*END I18N*/')) + 'return {STR};')();
  for (const lang of Object.keys(I.STR)) for (const r of rows) for (const k of [r.name, r.where, r.sum]) assert.ok(I.STR[lang][k], `${lang} ${k}`);
});

test('every screen that starts a game shows the rules picker', () => {
  for (const id of ['varHome', 'varAI', 'varOn']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(html, /<dialog id="varDlg"/);
});

const sock = () => { const s = { out: [], send: (t) => s.out.push(JSON.parse(t)), close() {} }; s.last = () => s.out[s.out.length - 1]; return s; };

test('quick match pairs only players who asked for the same rules', () => {
  const mm = new Matchmaker({ rnd: () => 0.1 });
  const en = sock(), ru = sock(), ru2 = sock(), en2 = sock();
  mm.connect(en, 'queue');
  mm.connect(ru, 'queue', null, 'russian');
  assert.deepEqual(ru.last(), { t: 'queued' }, 'an English player does not take a Russian one');
  mm.connect(ru2, 'queue', null, 'russian');
  assert.equal(ru.last().t, 'paired');
  assert.equal(ru2.last().t, 'paired');
  assert.deepEqual(mm.stats(), { queue: 1, rooms: 0, pairs: 1 });
  mm.connect(en2, 'queue', null, 'english');
  assert.equal(en.last().t, 'paired', 'missing variant means English');
  assert.equal(mm.queueVar.size, 0);
  const x = sock(); mm.connect(x, 'queue', null, 'russian'); mm.close(x);
  assert.equal(mm.queueVar.size, 0, 'leaving clears the entry');
});

test('queueVariant accepts short lower-case ids only', () => {
  assert.equal(queueVariant('russian'), 'russian');
  assert.equal(queueVariant('brazilian'), 'brazilian');
  assert.equal(queueVariant('international'), 'international');
  assert.equal(queueVariant('pool'), 'pool');
  assert.equal(queueVariant('italian'), 'italian');
  assert.equal(queueVariant('spanish'), 'spanish');
  assert.equal(queueVariant('czech'), 'czech');
  assert.equal(queueVariant('turkish'), 'turkish');
  assert.equal(queueVariant('filipino'), 'filipino');
  for (const v of [undefined, null, '', 'Russian', 'a b', 'x'.repeat(17), '__proto__']) assert.equal(queueVariant(v), 'english', String(v));
});
