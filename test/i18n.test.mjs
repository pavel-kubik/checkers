// Localisation (the I18N block inside public/index.html): string table, language choice, markup keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const block = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
const I18N = block('/*I18N*/', '/*END I18N*/');
const load = (more = '', names = '') =>
  new Function(I18N + more + `return {STR,LANGS,LANG_KEY,PLURALS,pluralForm,t,tn,pickLang,setLang,sideName,applyI18n${names}};`)();
const I = load();
const script = html.slice(html.indexOf('/*END I18N*/'), html.lastIndexOf('</script>'));
const placeholders = (s) => [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();

test('every language has exactly the English keys, with the same placeholders', () => {
  const en = Object.keys(I.STR.en).sort();
  assert.ok(en.length > 150, 'the table holds the whole UI');
  assert.deepEqual(Object.keys(I.LANGS).sort(), Object.keys(I.STR).sort());
  for (const lang of Object.keys(I.STR)) {
    assert.deepEqual(Object.keys(I.STR[lang]).sort(), en, lang + ' keys');
    for (const k of en) {
      assert.deepEqual(placeholders(I.STR[lang][k]), placeholders(I.STR.en[k]), `${lang} ${k} placeholders`);
      assert.ok(I.STR[lang][k].length > 0, `${lang} ${k} is empty`);
    }
  }
});

test('no long dashes in any string', () => {
  for (const lang of Object.keys(I.STR)) {
    for (const [k, v] of Object.entries(I.STR[lang])) assert.doesNotMatch(v, /[–—]/, `${lang} ${k}`);
  }
});

test('t fills placeholders and falls back to English, then to the key', () => {
  I.setLang('en');
  assert.equal(I.t('res.wins', { name: 'Swift Otter 42' }), 'Swift Otter 42 wins');
  assert.equal(I.t('res.wins'), '{name} wins', 'missing values stay visible');
  assert.equal(I.t('nope.key'), 'nope.key');
  I.setLang('es');
  assert.equal(I.t('res.win'), '¡Ganaste!');
  assert.equal(I.t('b.youPlay', { side: I.sideName(-1) }), 'Juegas con Blanco');
  delete I.STR.es['menu.undo'];
  assert.equal(I.t('menu.undo'), 'Undo', 'a missing translation shows English');
  I.STR.es['menu.undo'] = 'Deshacer';
  assert.equal(I.setLang('xx'), 'en', 'unknown languages fall back to English');
});

test('pickLang: saved choice, then browser languages by base tag, else English', () => {
  assert.equal(I.pickLang(null, ['es-MX', 'en-US']), 'es');
  assert.equal(I.pickLang(null, ['de-DE', 'es']), 'es', 'first supported language wins');
  assert.equal(I.pickLang(null, ['de-DE', 'ja']), 'en');
  assert.equal(I.pickLang('en', ['es-ES']), 'en', 'a saved choice beats the browser');
  assert.equal(I.pickLang('es', []), 'es');
  assert.equal(I.pickLang('klingon', ['es_AR']), 'es', 'an unknown saved value is ignored');
  assert.equal(I.pickLang(undefined, undefined), 'en');
  assert.equal(I.pickLang(null, [null, '']), 'en');
});

test('every key used in the markup exists, and the markup text is the English string', () => {
  const used = [...html.matchAll(/data-i18n(?:-aria|-ph)?="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(used.length > 70);
  for (const k of used) assert.ok(k in I.STR.en, 'missing key ' + k);
  // Text written in the page (shown before the script runs) matches the table.
  for (const m of html.matchAll(/data-i18n="([^"]+)"[^>]*>([^<]*)</g)) assert.equal(m[2], I.STR.en[m[1]], m[1]);
  for (const m of html.matchAll(/placeholder="([^"]+)" data-i18n-ph="([^"]+)"/g)) assert.equal(m[1], I.STR.en[m[2]], m[2]);
  for (const m of html.matchAll(/aria-label="([^"]+)" data-i18n-aria="([^"]+)"/g)) assert.equal(m[1], I.STR.en[m[2]], m[2]);
});

test('every t() key in the script exists, including keys built from tables', () => {
  const lits = [...script.matchAll(/\bt\('([^']+)'(?!\+)/g)].map((m) => m[1]);
  assert.ok(lits.length > 80);
  for (const k of lits) assert.ok(k in I.STR.en, 'missing key ' + k);
  // Keys chosen with a ternary: t(cond?'a':'b').
  for (const m of script.matchAll(/\bt\(([^()]*\?[^()]*)\)/g)) {
    for (const q of m[1].matchAll(/'([a-z]+\.[A-Za-z0-9]+)'/g)) assert.ok(q[1] in I.STR.en, 'missing key ' + q[1]);
  }
  const T = new Function(block('/*LOBBY*/', '/*END LOBBY*/') + 'return {LOBBY_STEPS,FAIL_TEXT};')();
  for (const k of Object.values(T.LOBBY_STEPS).flat()) assert.ok('st.' + k in I.STR.en, 'st.' + k);
  for (const v of Object.values(T.FAIL_TEXT)) for (const k of [].concat(typeof v === 'string' ? v : Object.values(v))) assert.ok('fail.' + k in I.STR.en, 'fail.' + k);
  for (const k of ['end.sending', 'end.ok', 'end.failed', 'h.w', 'h.l', 'h.d', 'fail.other', 'lvl.2', 'lvl.4', 'lvl.6']) assert.ok(k in I.STR.en, k);
  for (const k of script.match(/const TITLES=\{[^}]*\}/)[0].matchAll(/:'([^']+)'/g)) assert.ok(k[1] in I.STR.en, k[1]);
  for (const k of script.match(/const TITLE_GAME=\{[^}]*\}/)[0].matchAll(/:'([^']+)'/g)) assert.ok(k[1] in I.STR.en, k[1]);
});

test('no English UI text left in the lobby and game blocks', () => {
  for (const name of ['LOBBY', 'GAMEUI', 'PWA', 'PEEREND']) {
    const src = block(`/*${name}*/`, `/*END ${name}*/`).replace(/^\s*\/\/.*$/gm, '');
    // Sentences in quotes ("Ready. Start ...") would be untranslated UI text.
    const left = [...src.matchAll(/'([A-Z][a-z]+ [a-z][^']{8,})'/g)].map((m) => m[1]).filter((s) => !/^(Socket|Server|GET|Timed|Failed|Matchmaking)/.test(s));
    assert.deepEqual(left, [], name);
  }
});

test('applyI18n fills text, aria-label and placeholder keys', () => {
  I.setLang('es');
  const el = (data) => ({ dataset: data, textContent: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } });
  const a = el({ i18n: 'menu.resign' }), b = el({ i18nAria: 'a.board' }), c = el({ i18nPh: 'prof.search' });
  const root = { querySelectorAll: (sel) => ({ '[data-i18n]': [a], '[data-i18n-aria]': [b], '[data-i18n-ph]': [c] })[sel] };
  I.applyI18n(root);
  assert.equal(a.textContent, 'Rendirse');
  assert.equal(b.attrs['aria-label'], 'Tablero de damas');
  assert.equal(c.attrs.placeholder, 'Buscar país');
  I.setLang('en');
});

test('Spanish reaches the game-over dialog, the lobby and the resign texts', () => {
  const G = load(block('/*GAMEUI*/', '/*END GAMEUI*/') + block('/*LOBBY*/', '/*END LOBBY*/') + block('/*PEEREND*/', '/*END PEEREND*/'),
    ',resultText,lobbyView,lobbySteps,resignReason,resignNote,rematchState');
  G.setLang('es');
  assert.deepEqual(G.resultText({ winner: 1, reason: G.resignReason(-1, false) }, -1, {}), { title: 'Perdiste', sub: 'Blanco se rindió' });
  assert.equal(G.resultText({ winner: -1, reason: 'x' }, null, { 1: 'Ana', [-1]: 'Bea' }).title, 'Gana Bea');
  assert.equal(G.resignReason(1, true), 'Rojo abandonó la partida');
  assert.equal(G.resignNote('ok'), 'Rival avisado ✓');
  assert.equal(G.resignNote(null), '');
  assert.equal(G.rematchState({ mode: 'ai' }).label, 'Revancha');
  const L = { role: 'host', phase: 'wait', reason: '', failedAt: 0, relay: false, opp: false };
  assert.match(G.lobbyView(L).msg, /^Envía la invitación/);
  assert.deepEqual(G.lobbySteps(L).map((s) => s.label), ['Invitar', 'Esperando respuesta', 'Conectando', 'Conectado']);
  assert.match(G.lobbyView({ ...L, phase: 'failed', reason: 'nat', relay: true }).msg, /retransmisión/);
  assert.equal(G.lobbyView({ ...L, phase: 'failed', reason: 'weird' }).msg, 'Algo salió mal.');
  G.setLang('en');
  assert.equal(G.resultText({ winner: 0, reason: 'x' }, 1, {}).title, 'Draw');
});

test('Portuguese (T3.4): Brazilian wording, also picked for pt-PT', () => {
  assert.equal(I.LANGS.pt, 'Português (Brasil)');
  assert.equal(I.pickLang(null, ['pt-BR', 'en']), 'pt');
  assert.equal(I.pickLang(null, ['pt-PT']), 'pt', 'Portugal uses the Brazilian table');
  assert.equal(I.pickLang(null, ['pt_AO']), 'pt', 'Angola');
  assert.equal(I.pickLang(null, ['pt-MZ', 'es']), 'pt', 'Mozambique');
  assert.equal(I.pickLang('en', ['pt-BR']), 'en', 'a saved choice still wins');
  I.setLang('pt');
  assert.equal(I.t('res.win'), 'Você venceu!');
  assert.equal(I.t('b.youPlay', { side: I.sideName(1) }), 'Você joga com Vermelho');
  assert.equal(I.t('res.wins', { name: 'Swift Otter 42' }), 'Swift Otter 42 vence');
  assert.equal(I.t('stats', { w: 3, l: 1, d: 2 }), '3V 1D 2E');
  I.setLang('en');
});

test('Portuguese reaches the game-over dialog and the lobby', () => {
  const G = load(block('/*GAMEUI*/', '/*END GAMEUI*/') + block('/*LOBBY*/', '/*END LOBBY*/') + block('/*PEEREND*/', '/*END PEEREND*/'),
    ',resultText,lobbyView,lobbySteps,resignReason');
  G.setLang('pt');
  assert.deepEqual(G.resultText({ winner: 1, reason: G.resignReason(-1, false) }, -1, {}), { title: 'Você perdeu', sub: 'Branco desistiu' });
  const L = { role: 'host', phase: 'wait', reason: '', failedAt: 0, relay: false, opp: false };
  assert.deepEqual(G.lobbySteps(L).map((s) => s.label), ['Convidar', 'Aguardando resposta', 'Conectando', 'Conectado']);
  assert.equal(G.lobbyView({ ...L, phase: 'failed', reason: 'weird' }).msg, 'Algo deu errado.');
  G.setLang('en');
});

test('plural helper (T3.5): English one|other, Russian 1 | 2-4 | 5+', () => {
  const ru = (n) => I.pluralForm('ru', n);
  for (const n of [1, 21, 31, 101, 1001]) assert.equal(ru(n), 0, `ru ${n}`);
  for (const n of [2, 3, 4, 22, 24, 33, 102, 104]) assert.equal(ru(n), 1, `ru ${n}`);
  for (const n of [0, 5, 9, 10, 11, 12, 13, 14, 19, 20, 25, 100, 111, 112, 114]) assert.equal(ru(n), 2, `ru ${n}`);
  assert.deepEqual([0, 1, 2, 5].map((n) => I.pluralForm('en', n)), [1, 0, 1, 1]);
  assert.equal(I.pluralForm('xx', 1), 0, 'unknown languages use the one|other rule');
  I.setLang('en');
  assert.equal(I.tn('game.pieces', 1), '1 piece');
  assert.equal(I.tn('game.pieces', 12), '12 pieces');
  assert.equal(I.tn('game.kings', 1), ', 1 king');
  assert.equal(I.t('game.pieces'), '{n} pieces', 'no count: counted as 0, placeholder stays visible');
  I.setLang('ru');
  assert.deepEqual([1, 2, 5, 11, 21, 22].map((n) => I.tn('game.pieces', n)),
    ['1 шашка', '2 шашки', '5 шашек', '11 шашек', '21 шашка', '22 шашки']);
  assert.deepEqual([1, 3, 12].map((n) => I.tn('game.kings', n)), [', 1 дамка', ', 3 дамки', ', 12 дамок']);
  I.setLang('es');
  assert.deepEqual([1, 2].map((n) => I.tn('game.pieces', n)), ['1 pieza', '2 piezas']);
  I.setLang('en');
});

test('every counted string has exactly the forms of its language rule', () => {
  const forms = (l) => Math.max(...Array.from({ length: 200 }, (_, n) => I.pluralForm(l, n))) + 1;
  assert.equal(forms('en'), 2);
  assert.equal(forms('ru'), 3);
  for (const lang of Object.keys(I.STR)) {
    for (const k of Object.keys(I.STR[lang])) {
      const n = I.STR[lang][k].split('|').length;
      if (I.PLURALS.has(k)) {
        assert.equal(n, forms(lang), `${lang} ${k} forms`);
        for (const f of I.STR[lang][k].split('|')) assert.match(f, /\{n\}/, `${lang} ${k} form shows the count`);
      } else assert.equal(n, 1, `${lang} ${k} has a stray |`);
    }
  }
});

test('Russian (T3.5): detection for Russia and CIS locales, translations with placeholders', () => {
  assert.equal(I.LANGS.ru, 'Русский');
  assert.equal(I.pickLang(null, ['ru-RU', 'en']), 'ru');
  assert.equal(I.pickLang(null, ['ru']), 'ru');
  assert.equal(I.pickLang(null, ['ru_KZ']), 'ru', 'Kazakhstan');
  assert.equal(I.pickLang(null, ['ru-BY']), 'ru', 'Belarus');
  assert.equal(I.pickLang(null, ['kk-KZ', 'ru-KZ', 'en']), 'ru', 'Russian as a second browser language');
  assert.equal(I.pickLang('en', ['ru-RU']), 'en', 'a saved choice still wins');
  I.setLang('ru');
  assert.equal(I.t('res.win'), 'Вы победили!');
  assert.equal(I.t('b.youPlay', { side: I.sideName(-1) }), 'Ваш цвет: Белые');
  assert.equal(I.t('res.wins', { name: 'Swift Otter 42' }), 'Победа: Swift Otter 42');
  assert.equal(I.t('stats', { w: 3, l: 1, d: 2 }), '3В 1П 2Н');
  I.setLang('en');
});

test('Russian reaches the game-over dialog, the lobby and the resume prompt', () => {
  const G = load(block('/*GAMEUI*/', '/*END GAMEUI*/') + block('/*LOBBY*/', '/*END LOBBY*/') + block('/*PEEREND*/', '/*END PEEREND*/'),
    ',resultText,lobbyView,lobbySteps,resignReason');
  G.setLang('ru');
  assert.deepEqual(G.resultText({ winner: -1, reason: G.resignReason(1, false) }, 1, {}), { title: 'Вы проиграли', sub: 'Красные сдались' });
  const L = { role: 'host', phase: 'wait', reason: '', failedAt: 0, relay: false, opp: false };
  assert.deepEqual(G.lobbySteps(L).map((s) => s.label), ['Приглашение', 'Ждём ответ', 'Связь', 'Готово']);
  assert.equal(G.lobbyView({ ...L, phase: 'failed', reason: 'weird' }).msg, 'Что-то пошло не так.');
  G.setLang('en');
});

test('French (T3.6): detection for France, Belgium, West Africa and Canada, 0 and 1 are singular', () => {
  assert.equal(I.LANGS.fr, 'Français');
  for (const l of ['fr', 'fr-FR', 'fr-BE', 'fr-CA', 'fr_SN', 'fr-CI', 'fr-CH']) assert.equal(I.pickLang(null, [l]), 'fr', l);
  assert.equal(I.pickLang(null, ['wo-SN', 'fr-SN', 'en']), 'fr', 'French as a second browser language');
  assert.equal(I.pickLang(null, ['xx-BE', 'fr-BE']), 'fr', 'an unknown first language falls through to French');
  assert.equal(I.pickLang('en', ['fr-FR']), 'en', 'a saved choice still wins');
  assert.deepEqual([0, 1, 2, 12].map((n) => I.pluralForm('fr', n)), [0, 0, 1, 1]);
  for (const [k, v] of Object.entries(I.STR.fr)) assert.doesNotMatch(v, / [:!?]/, `${k}: a no-break space goes before : ! ? so they never wrap alone`);
  I.setLang('fr');
  assert.deepEqual([0, 1, 2, 12].map((n) => I.tn('game.pieces', n)), ['0 pion', '1 pion', '2 pions', '12 pions']);
  assert.deepEqual([1, 3].map((n) => I.tn('game.kings', n)), [', 1 dame', ', 3 dames']);
  assert.equal(I.t('res.win'), 'Vous avez gagné\u00a0!');
  assert.equal(I.t('b.youPlay', { side: I.sideName(-1) }), 'Vous jouez les Blancs');
  assert.equal(I.t('res.wins', { name: 'Swift Otter 42' }), 'Victoire\u00a0: Swift Otter 42');
  assert.equal(I.t('stats', { w: 3, l: 1, d: 2 }), '3V 1D 2N');
  I.setLang('en');
});

test('French reaches the game-over dialog, the lobby and the resume prompt', () => {
  const G = load(block('/*GAMEUI*/', '/*END GAMEUI*/') + block('/*LOBBY*/', '/*END LOBBY*/') + block('/*PEEREND*/', '/*END PEEREND*/') +
    block('/*RESUME*/', '/*END RESUME*/'), ',resultText,lobbyView,lobbySteps,resignReason,resumeLabel');
  G.setLang('fr');
  assert.deepEqual(G.resultText({ winner: -1, reason: G.resignReason(1, false) }, 1, {}), { title: 'Vous avez perdu', sub: 'Les Rouges ont abandonné' });
  const L = { role: 'host', phase: 'wait', reason: '', failedAt: 0, relay: false, opp: false };
  assert.deepEqual(G.lobbySteps(L).map((s) => s.label), ['Inviter', 'Attente réponse', 'Connexion', 'Connecté']);
  assert.equal(G.lobbyView({ ...L, phase: 'failed', reason: 'weird' }).msg, 'Une erreur s\'est produite.');
  const rec = { opp: 'Ana', side: 1, moves: [[1, 2]] };
  assert.equal(G.resumeLabel(rec), 'La partie contre Ana a été interrompue après 1 coup. Vous jouez les Rouges.');
  assert.equal(G.resumeLabel({ ...rec, moves: [[1, 2], [3, 4]] }), 'La partie contre Ana a été interrompue après 2 coups. Vous jouez les Rouges.');
  G.setLang('en');
});

test('Turkish (T3.7): detection for Turkey and Cyprus, one count form, no suffix glued to a name', () => {
  assert.equal(I.LANGS.tr, 'Türkçe');
  for (const l of ['tr', 'tr-TR', 'tr_TR', 'tr-CY']) assert.equal(I.pickLang(null, [l]), 'tr', l);
  assert.equal(I.pickLang(null, ['ku-TR', 'tr-TR', 'en']), 'tr', 'Turkish as a second browser language');
  assert.equal(I.pickLang('en', ['tr-TR']), 'en', 'a saved choice still wins');
  assert.deepEqual([0, 1, 2, 12].map((n) => I.pluralForm('tr', n)), [0, 0, 0, 0]);
  // Turkish suffixes follow vowel harmony, so a name or side never gets one glued on ({name}'in, {side}la).
  for (const [k, v] of Object.entries(I.STR.tr)) assert.doesNotMatch(v, /\{(name|opp|side|lvl|c|reason)\}['’]?[a-zçğıöşü]/i, `${k}: no suffix after a name placeholder`);
  I.setLang('tr');
  assert.deepEqual([0, 1, 2, 12].map((n) => I.tn('game.pieces', n)), ['0 taş', '1 taş', '2 taş', '12 taş']);
  assert.deepEqual([1, 3].map((n) => I.tn('game.kings', n)), [', 1 dama', ', 3 dama']);
  assert.equal(I.t('res.win'), 'Kazandınız!');
  assert.equal(I.t('b.youPlay', { side: I.sideName(-1) }), 'Taşlarınız: Beyaz');
  assert.equal(I.t('res.wins', { name: 'Swift Otter 42' }), 'Kazanan: Swift Otter 42');
  assert.equal(I.t('stats', { w: 3, l: 1, d: 2 }), '3G 1M 2B');
  I.setLang('en');
});

test('Turkish reaches the game-over dialog, the lobby and the resume prompt', () => {
  const G = load(block('/*GAMEUI*/', '/*END GAMEUI*/') + block('/*LOBBY*/', '/*END LOBBY*/') + block('/*PEEREND*/', '/*END PEEREND*/') +
    block('/*RESUME*/', '/*END RESUME*/'), ',resultText,lobbyView,lobbySteps,resignReason,resumeLabel');
  G.setLang('tr');
  assert.deepEqual(G.resultText({ winner: -1, reason: G.resignReason(1, false) }, 1, {}), { title: 'Kaybettiniz', sub: 'Kırmızı pes etti' });
  assert.deepEqual(G.resultText({ winner: 1, reason: G.resignReason(-1, true) }, null, { 1: 'Ana', [-1]: 'Can' }), { title: 'Kazanan: Ana', sub: 'Beyaz oyundan ayrıldı' });
  const L = { role: 'host', phase: 'wait', reason: '', failedAt: 0, relay: false, opp: false };
  assert.deepEqual(G.lobbySteps(L).map((s) => s.label), ['Davet', 'Yanıt bekleniyor', 'Bağlanıyor', 'Bağlandı']);
  assert.equal(G.lobbyView({ ...L, phase: 'failed', reason: 'weird' }).msg, 'Bir şeyler ters gitti.');
  const rec = { opp: 'Ayşe', side: 1, moves: [[1, 2]] };
  assert.equal(G.resumeLabel(rec), 'Ayşe ile oynanan oyun 1 hamleden sonra yarıda kaldı. Taşlarınız: Kırmızı.');
  assert.equal(G.resumeLabel({ ...rec, moves: [[1, 2], [3, 4]] }), 'Ayşe ile oynanan oyun 2 hamleden sonra yarıda kaldı. Taşlarınız: Kırmızı.');
  G.setLang('en');
});

test('Ukrainian (T3.8): detection, Russian plural rule reused, counted strings', () => {
  assert.equal(I.LANGS.uk, 'Українська');
  for (const l of ['uk', 'uk-UA', 'uk_UA']) assert.equal(I.pickLang(null, [l]), 'uk', l);
  assert.equal(I.pickLang(null, ['uk-UA', 'ru-RU', 'en']), 'uk', 'Ukrainian listed before Russian wins');
  assert.equal(I.pickLang(null, ['de-DE', 'uk-UA']), 'uk', 'Ukrainian as a second browser language');
  assert.equal(I.pickLang('en', ['uk-UA']), 'en', 'a saved choice still wins');
  const ns = [0, 1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 101, 111, 112];
  assert.deepEqual(ns.map((n) => I.pluralForm('uk', n)), ns.map((n) => I.pluralForm('ru', n)));
  I.setLang('uk');
  assert.deepEqual([1, 2, 5, 12, 21].map((n) => I.tn('game.pieces', n)), ['1 шашка', '2 шашки', '5 шашок', '12 шашок', '21 шашка']);
  assert.deepEqual([1, 3, 11].map((n) => I.tn('game.kings', n)), [', 1 дамка', ', 3 дамки', ', 11 дамок']);
  assert.equal(I.t('res.win'), 'Ви перемогли!');
  assert.equal(I.t('b.youPlay', { side: I.sideName(1) }), 'Ваш колір: Червоні');
  assert.equal(I.t('stats', { w: 3, l: 1, d: 2 }), '3В 1П 2Н');
  // Ukrainian text uses the Ukrainian letters, never Russian-only ones (ы, э, ъ, ё).
  for (const [k, v] of Object.entries(I.STR.uk)) assert.doesNotMatch(v, /[ыэъёЫЭЪЁ]/, `${k}: no Russian-only letters`);
  I.setLang('en');
});

test('Ukrainian reaches the game-over dialog, the lobby and the resume prompt', () => {
  const G = load(block('/*GAMEUI*/', '/*END GAMEUI*/') + block('/*LOBBY*/', '/*END LOBBY*/') + block('/*PEEREND*/', '/*END PEEREND*/') +
    block('/*RESUME*/', '/*END RESUME*/'), ',resultText,lobbyView,lobbySteps,resignReason,resumeLabel');
  G.setLang('uk');
  assert.deepEqual(G.resultText({ winner: -1, reason: G.resignReason(1, false) }, 1, {}), { title: 'Ви програли', sub: 'Червоні здалися' });
  assert.deepEqual(G.resultText({ winner: 1, reason: G.resignReason(-1, true) }, null, { 1: 'Ана', [-1]: 'Олег' }), { title: 'Перемога: Ана', sub: 'Білі покинули партію' });
  const L = { role: 'host', phase: 'wait', reason: '', failedAt: 0, relay: false, opp: false };
  assert.deepEqual(G.lobbySteps(L).map((s) => s.label), ['Запрошення', 'Чекаємо відповідь', 'Зв\'язок', 'Готово']);
  assert.equal(G.lobbyView({ ...L, phase: 'failed', reason: 'weird' }).msg, 'Щось пішло не так.');
  const rec = { opp: 'Оксана', side: 1, moves: [[1, 2]] };
  assert.equal(G.resumeLabel(rec), 'Партію перервано (суперник: Оксана), зроблено 1 хід. Ваш колір: Червоні.');
  assert.equal(G.resumeLabel({ ...rec, moves: [[1, 2], [3, 4], [5, 6]] }), 'Партію перервано (суперник: Оксана), зроблено 3 ходи. Ваш колір: Червоні.');
  assert.equal(G.resumeLabel({ ...rec, moves: Array(11).fill([1, 2]) }), 'Партію перервано (суперник: Оксана), зроблено 11 ходів. Ваш колір: Червоні.');
  G.setLang('en');
});

test('Italian (T3.9): detection for Italy, Switzerland and San Marino, default one|other plurals', () => {
  assert.equal(I.LANGS.it, 'Italiano');
  for (const l of ['it', 'it-IT', 'it_IT', 'it-CH', 'it-SM']) assert.equal(I.pickLang(null, [l]), 'it', l);
  assert.equal(I.pickLang(null, ['de-CH', 'it-CH', 'en']), 'it', 'Italian as a second browser language');
  assert.equal(I.pickLang('en', ['it-IT']), 'en', 'a saved choice still wins');
  assert.deepEqual([0, 1, 2, 11].map((n) => I.pluralForm('it', n)), [1, 0, 1, 1]);
  I.setLang('it');
  assert.deepEqual([0, 1, 2, 12].map((n) => I.tn('game.pieces', n)), ['0 pedine', '1 pedina', '2 pedine', '12 pedine']);
  assert.deepEqual([1, 3].map((n) => I.tn('game.kings', n)), [', 1 dama', ', 3 dame']);
  assert.equal(I.t('res.win'), 'Hai vinto!');
  assert.equal(I.t('b.youPlay', { side: I.sideName(-1) }), 'Giochi con il Bianco');
  assert.equal(I.t('res.wins', { name: 'Swift Otter 42' }), 'Vince Swift Otter 42');
  assert.equal(I.t('stats', { w: 3, l: 1, d: 2 }), '3V 1S 2P');
  // Straight apostrophes only, so the strings stay plain ASCII quotes in the source.
  for (const [k, v] of Object.entries(I.STR.it)) assert.doesNotMatch(v, /[‘’]/, `${k}: straight apostrophes`);
  I.setLang('en');
});

test('Italian reaches the game-over dialog, the lobby and the resume prompt', () => {
  const G = load(block('/*GAMEUI*/', '/*END GAMEUI*/') + block('/*LOBBY*/', '/*END LOBBY*/') + block('/*PEEREND*/', '/*END PEEREND*/') +
    block('/*RESUME*/', '/*END RESUME*/'), ',resultText,lobbyView,lobbySteps,resignReason,resumeLabel');
  G.setLang('it');
  assert.deepEqual(G.resultText({ winner: -1, reason: G.resignReason(1, false) }, 1, {}), { title: 'Hai perso', sub: 'Il Rosso ha abbandonato' });
  assert.deepEqual(G.resultText({ winner: 1, reason: G.resignReason(-1, true) }, null, { 1: 'Ana', [-1]: 'Luca' }), { title: 'Vince Ana', sub: 'Il Bianco ha lasciato la partita' });
  const L = { role: 'host', phase: 'wait', reason: '', failedAt: 0, relay: false, opp: false };
  assert.deepEqual(G.lobbySteps(L).map((s) => s.label), ['Invito', 'Attesa risposta', 'Connessione', 'Connesso']);
  assert.equal(G.lobbyView({ ...L, phase: 'failed', reason: 'weird' }).msg, 'Qualcosa è andato storto.');
  const rec = { opp: 'Giulia', side: 1, moves: [[1, 2]] };
  assert.equal(G.resumeLabel(rec), 'La partita contro Giulia si è interrotta dopo 1 mossa. Giochi con il Rosso.');
  assert.equal(G.resumeLabel({ ...rec, moves: [[1, 2], [3, 4]] }), 'La partita contro Giulia si è interrotta dopo 2 mosse. Giochi con il Rosso.');
  G.setLang('en');
});

test('Dutch (T3.10): detection for the Netherlands, Belgium and Suriname, default one|other plurals', () => {
  assert.equal(I.LANGS.nl, 'Nederlands');
  for (const l of ['nl', 'nl-NL', 'nl_NL', 'nl-BE', 'nl-SR']) assert.equal(I.pickLang(null, [l]), 'nl', l);
  assert.equal(I.pickLang(null, ['fr-BE', 'nl-BE', 'en']), 'fr', 'the first browser language still wins in Belgium');
  assert.equal(I.pickLang(null, ['de-DE', 'nl-BE', 'en']), 'nl', 'Dutch as a second browser language');
  assert.equal(I.pickLang('en', ['nl-NL']), 'en', 'a saved choice still wins');
  assert.deepEqual([0, 1, 2, 11].map((n) => I.pluralForm('nl', n)), [1, 0, 1, 1]);
  I.setLang('nl');
  assert.deepEqual([0, 1, 2, 12].map((n) => I.tn('game.pieces', n)), ['0 schijven', '1 schijf', '2 schijven', '12 schijven']);
  assert.deepEqual([1, 3].map((n) => I.tn('game.kings', n)), [', 1 dam', ', 3 dammen']);
  assert.equal(I.t('res.win'), 'Je wint!');
  assert.equal(I.t('b.youPlay', { side: I.sideName(-1) }), 'Je speelt met Wit');
  assert.equal(I.t('res.wins', { name: 'Swift Otter 42' }), 'Swift Otter 42 wint');
  assert.equal(I.t('stats', { w: 3, l: 1, d: 2 }), '3G 1V 2R');
  for (const [k, v] of Object.entries(I.STR.nl)) assert.doesNotMatch(v, /[‘’]/, `${k}: straight apostrophes`);
  I.setLang('en');
});

test('Dutch reaches the game-over dialog, the lobby and the resume prompt', () => {
  const G = load(block('/*GAMEUI*/', '/*END GAMEUI*/') + block('/*LOBBY*/', '/*END LOBBY*/') + block('/*PEEREND*/', '/*END PEEREND*/') +
    block('/*RESUME*/', '/*END RESUME*/'), ',resultText,lobbyView,lobbySteps,resignReason,resumeLabel');
  G.setLang('nl');
  assert.deepEqual(G.resultText({ winner: -1, reason: G.resignReason(1, false) }, 1, {}), { title: 'Je verliest', sub: 'Rood heeft opgegeven' });
  assert.deepEqual(G.resultText({ winner: 1, reason: G.resignReason(-1, true) }, null, { 1: 'Ana', [-1]: 'Daan' }), { title: 'Ana wint', sub: 'Wit heeft het spel verlaten' });
  const L = { role: 'host', phase: 'wait', reason: '', failedAt: 0, relay: false, opp: false };
  assert.deepEqual(G.lobbySteps(L).map((s) => s.label), ['Uitnodiging', 'Wacht op antwoord', 'Verbinden', 'Verbonden']);
  assert.equal(G.lobbyView({ ...L, phase: 'failed', reason: 'weird' }).msg, 'Er ging iets mis.');
  const rec = { opp: 'Sanne', side: 1, moves: [[1, 2]] };
  assert.equal(G.resumeLabel(rec), 'Het spel tegen Sanne is onderbroken na 1 zet. Je speelt met Rood.');
  assert.equal(G.resumeLabel({ ...rec, moves: [[1, 2], [3, 4]] }), 'Het spel tegen Sanne is onderbroken na 2 zetten. Je speelt met Rood.');
  G.setLang('en');
});

test('Polish (T3.11): detection, own 1|2-4|5+ rule (only exactly 1 is singular), counted strings', () => {
  assert.equal(I.LANGS.pl, 'Polski');
  for (const l of ['pl', 'pl-PL', 'pl_PL']) assert.equal(I.pickLang(null, [l]), 'pl', l);
  assert.equal(I.pickLang(null, ['de-DE', 'pl-PL', 'en']), 'pl', 'Polish as a second browser language');
  assert.equal(I.pickLang('en', ['pl-PL']), 'en', 'a saved choice still wins');
  const ns = [0, 1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 101, 111, 112, 122];
  assert.deepEqual(ns.map((n) => I.pluralForm('pl', n)), [2, 0, 1, 1, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 1]);
  assert.notEqual(I.pluralForm('pl', 21), I.pluralForm('ru', 21), '21 differs from Russian');
  I.setLang('pl');
  assert.deepEqual([0, 1, 2, 5, 12, 21, 22].map((n) => I.tn('game.pieces', n)),
    ['0 pionków', '1 pionek', '2 pionki', '5 pionków', '12 pionków', '21 pionków', '22 pionki']);
  assert.deepEqual([1, 3, 11].map((n) => I.tn('game.kings', n)), [', 1 damka', ', 3 damki', ', 11 damek']);
  assert.equal(I.t('res.win'), 'Wygrana!');
  assert.equal(I.t('b.youPlay', { side: I.sideName(-1) }), 'Twój kolor: Białe');
  assert.equal(I.t('res.wins', { name: 'Swift Otter 42' }), 'Wygrana: Swift Otter 42');
  assert.equal(I.t('stats', { w: 3, l: 1, d: 2 }), '3W 1P 2R');
  for (const [k, v] of Object.entries(I.STR.pl)) assert.doesNotMatch(v, /[‘’„”]/, `${k}: no curly quotes`);
  I.setLang('en');
});

test('Polish reaches the game-over dialog, the lobby and the resume prompt', () => {
  const G = load(block('/*GAMEUI*/', '/*END GAMEUI*/') + block('/*LOBBY*/', '/*END LOBBY*/') + block('/*PEEREND*/', '/*END PEEREND*/') +
    block('/*RESUME*/', '/*END RESUME*/'), ',resultText,lobbyView,lobbySteps,resignReason,resumeLabel');
  G.setLang('pl');
  assert.deepEqual(G.resultText({ winner: -1, reason: G.resignReason(1, false) }, 1, {}), { title: 'Przegrana', sub: 'Czerwone poddały się' });
  assert.deepEqual(G.resultText({ winner: 1, reason: G.resignReason(-1, true) }, null, { 1: 'Ana', [-1]: 'Kuba' }), { title: 'Wygrana: Ana', sub: 'Białe opuściły grę' });
  const L = { role: 'host', phase: 'wait', reason: '', failedAt: 0, relay: false, opp: false };
  assert.deepEqual(G.lobbySteps(L).map((s) => s.label), ['Zaproszenie', 'Czekam na odpowiedź', 'Łączenie', 'Połączono']);
  assert.equal(G.lobbyView({ ...L, phase: 'failed', reason: 'weird' }).msg, 'Coś poszło nie tak.');
  const rec = { opp: 'Zosia', side: 1, moves: [[1, 2]] };
  assert.equal(G.resumeLabel(rec), 'Gra (przeciwnik: Zosia) została przerwana po 1 ruchu. Twój kolor: Czerwone.');
  assert.equal(G.resumeLabel({ ...rec, moves: [[1, 2], [3, 4], [5, 6]] }), 'Gra (przeciwnik: Zosia) została przerwana po 3 ruchach. Twój kolor: Czerwone.');
  assert.equal(G.resumeLabel({ ...rec, moves: Array(11).fill([1, 2]) }), 'Gra (przeciwnik: Zosia) została przerwana po 11 ruchach. Twój kolor: Czerwone.');
  G.setLang('en');
});

test('Czech (T3.12): detection for Czechia and Slovakia, 1|2-4|5+ rule, counted strings', () => {
  assert.equal(I.LANGS.cs, 'Čeština');
  for (const l of ['cs', 'cs-CZ', 'cs_CZ', 'sk', 'sk-SK']) assert.equal(I.pickLang(null, [l]), 'cs', l);
  assert.equal(I.pickLang(null, ['de-DE', 'sk-SK', 'en']), 'cs', 'Slovak as a second browser language reads Czech');
  assert.equal(I.pickLang(null, ['en-GB', 'cs-CZ']), 'en', 'browser order still wins');
  assert.equal(I.pickLang('en', ['cs-CZ']), 'en', 'a saved choice still wins');
  assert.equal(I.pickLang('sk', ['en']), 'en', 'the alias is only for browser languages, not a saved choice');
  const ns = [0, 1, 2, 3, 4, 5, 11, 12, 21, 22, 24, 101, 102];
  assert.deepEqual(ns.map((n) => I.pluralForm('cs', n)), [2, 0, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2]);
  assert.notEqual(I.pluralForm('cs', 22), I.pluralForm('pl', 22), '22 differs from Polish');
  I.setLang('cs');
  assert.deepEqual([0, 1, 2, 4, 5, 12].map((n) => I.tn('game.pieces', n)),
    ['0 kamenů', '1 kámen', '2 kameny', '4 kameny', '5 kamenů', '12 kamenů']);
  assert.deepEqual([1, 3, 7].map((n) => I.tn('game.kings', n)), [', 1 dáma', ', 3 dámy', ', 7 dam']);
  assert.equal(I.t('res.win'), 'Výhra!');
  assert.equal(I.t('b.youPlay', { side: I.sideName(-1) }), 'Hraješ za Bílé');
  assert.equal(I.t('res.wins', { name: 'Swift Otter 42' }), 'Vyhrává Swift Otter 42');
  assert.equal(I.t('stats', { w: 3, l: 1, d: 2 }), '3V 1P 2R');
  for (const [k, v] of Object.entries(I.STR.cs)) assert.doesNotMatch(v, /[‘’„“”—–]/, `${k}: no curly quotes or long dashes`);
  I.setLang('en');
});

test('Czech reaches the game-over dialog, the lobby and the resume prompt', () => {
  const G = load(block('/*GAMEUI*/', '/*END GAMEUI*/') + block('/*LOBBY*/', '/*END LOBBY*/') + block('/*PEEREND*/', '/*END PEEREND*/') +
    block('/*RESUME*/', '/*END RESUME*/'), ',resultText,lobbyView,lobbySteps,resignReason,resumeLabel');
  G.setLang('cs');
  assert.deepEqual(G.resultText({ winner: -1, reason: G.resignReason(1, false) }, 1, {}), { title: 'Prohra', sub: 'Červené se vzdaly' });
  assert.deepEqual(G.resultText({ winner: 1, reason: G.resignReason(-1, true) }, null, { 1: 'Jana', [-1]: 'Petr' }), { title: 'Vyhrává Jana', sub: 'Bílé opustily hru' });
  const L = { role: 'host', phase: 'wait', reason: '', failedAt: 0, relay: false, opp: false };
  assert.deepEqual(G.lobbySteps(L).map((s) => s.label), ['Pozvánka', 'Čekám na odpověď', 'Připojování', 'Připojeno']);
  assert.equal(G.lobbyView({ ...L, phase: 'failed', reason: 'weird' }).msg, 'Něco se pokazilo.');
  const rec = { opp: 'Tereza', side: 1, moves: [[1, 2]] };
  assert.equal(G.resumeLabel(rec), 'Hra se soupeřem Tereza byla přerušena po 1 tahu. Hraješ za Červené.');
  assert.equal(G.resumeLabel({ ...rec, moves: [[1, 2], [3, 4], [5, 6]] }), 'Hra se soupeřem Tereza byla přerušena po 3 tazích. Hraješ za Červené.');
  assert.equal(G.resumeLabel({ ...rec, moves: Array(7).fill([1, 2]) }), 'Hra se soupeřem Tereza byla přerušena po 7 tazích. Hraješ za Červené.');
  G.setLang('en');
});

test('Filipino (T3.13): detection for fil and tl, English stays the default, one count form', () => {
  assert.equal(I.LANGS.fil, 'Filipino');
  for (const l of ['fil', 'fil-PH', 'fil_PH', 'tl', 'tl-PH']) assert.equal(I.pickLang(null, [l]), 'fil', l);
  assert.equal(I.pickLang(null, ['en-PH', 'fil-PH']), 'en', 'English first in the browser keeps English (it is official there)');
  assert.equal(I.pickLang(null, ['ceb-PH', 'tl-PH', 'en']), 'fil', 'Tagalog as a second browser language');
  assert.equal(I.pickLang('en', ['fil-PH']), 'en', 'a saved choice still wins');
  assert.equal(I.pickLang('tl', ['en']), 'en', 'the alias is only for browser languages, not a saved choice');
  assert.deepEqual([0, 1, 2, 12, 21].map((n) => I.pluralForm('fil', n)), [0, 0, 0, 0, 0]);
  I.setLang('fil');
  assert.deepEqual([0, 1, 2, 12].map((n) => I.tn('game.pieces', n)), ['0 piyesa', '1 piyesa', '2 piyesa', '12 piyesa']);
  assert.deepEqual([1, 3].map((n) => I.tn('game.kings', n)), [', 1 hari', ', 3 hari']);
  assert.equal(I.t('res.win'), 'Panalo ka!');
  assert.equal(I.t('b.youPlay', { side: I.sideName(-1) }), 'Ikaw ang Puti');
  assert.equal(I.t('res.wins', { name: 'Swift Otter 42' }), 'Swift Otter 42 ang panalo');
  assert.equal(I.t('g.toMove', { name: I.sideName(1) }), 'Turno: Pula');
  for (const [k, v] of Object.entries(I.STR.fil)) assert.doesNotMatch(v, /[‘’„“”—–]/, `${k}: no curly quotes or long dashes`);
  I.setLang('en');
});

test('Filipino reaches the game-over dialog, the lobby and the resume prompt', () => {
  const G = load(block('/*GAMEUI*/', '/*END GAMEUI*/') + block('/*LOBBY*/', '/*END LOBBY*/') + block('/*PEEREND*/', '/*END PEEREND*/') +
    block('/*RESUME*/', '/*END RESUME*/'), ',resultText,lobbyView,lobbySteps,resignReason,resumeLabel');
  G.setLang('fil');
  assert.deepEqual(G.resultText({ winner: -1, reason: G.resignReason(1, false) }, 1, {}), { title: 'Talo ka', sub: 'Sumuko ang Pula' });
  assert.deepEqual(G.resultText({ winner: 1, reason: G.resignReason(-1, true) }, null, { 1: 'Maria', [-1]: 'Jose' }), { title: 'Maria ang panalo', sub: 'Umalis sa laro ang Puti' });
  const L = { role: 'host', phase: 'wait', reason: '', failedAt: 0, relay: false, opp: false };
  assert.deepEqual(G.lobbySteps(L).map((s) => s.label), ['Imbitasyon', 'Hintay sa sagot', 'Kumokonekta', 'Konektado']);
  assert.equal(G.lobbyView({ ...L, phase: 'failed', reason: 'weird' }).msg, 'May nangyaring mali.');
  const rec = { opp: 'Maria', side: 1, moves: [[1, 2]] };
  assert.equal(G.resumeLabel(rec), 'Naputol ang laro laban kay Maria pagkatapos ng 1 galaw. Ikaw ang Pula.');
  assert.equal(G.resumeLabel({ ...rec, moves: Array(7).fill([1, 2]) }), 'Naputol ang laro laban kay Maria pagkatapos ng 7 galaw. Ikaw ang Pula.');
  G.setLang('en');
});

test('home (redesign): board, Play, Play a friend, Play offline with computer and 2 players', () => {
  const home = html.slice(html.indexOf('<section id="scrHome"'), html.indexOf('<section id="scrAI"'));
  const ids = [...home.matchAll(/id="(\w+)"/g)].map((m) => m[1]);
  for (const id of ['homeBoard', 'goPlay', 'goFriend', 'goOffline', 'offBox', 'goAI', 'goLocal', 'goManual']) assert.ok(ids.includes(id), id);
  assert.ok(ids.indexOf('homeBoard') < ids.indexOf('goPlay') && ids.indexOf('goPlay') < ids.indexOf('goFriend') && ids.indexOf('goFriend') < ids.indexOf('goOffline'), 'board, then Play, Play a friend, Play offline');
  assert.match(home, /id="goOffline" aria-expanded="false" aria-controls="offBox"/);
  const off = home.slice(home.indexOf('id="offBox"'));
  assert.ok(off.indexOf('goAI') < off.indexOf('goManual') && off.indexOf('goLocal') < off.indexOf('goManual'), 'computer and 2 players sit inside Play offline');
  assert.match(script, /\$\('goPlay'\)\.onclick=\(\)=>homeOnline\('queue'\)/, 'Play finds a random opponent');
  assert.match(script, /\$\('goFriend'\)\.onclick=\(\)=>homeOnline\('room'\)/, 'Play a friend opens a room with link and QR');
  for (const l of Object.keys(I.STR)) for (const k of ['home.play', 'home.playSub', 'home.friendSub', 'home.offline', 'home.offlineSub', 'home.manual']) assert.ok(I.STR[l][k], `${l} ${k}`);
});

// ---------- T1.8 language switch on every screen ----------
const L = load('', ',langRows,langBtnText');

test('language sheet lists every language in LANGS once, under its own name, current one ticked', () => {
  const rows = L.langRows('es');
  assert.deepEqual(rows.map((r) => r.code), Object.keys(L.LANGS));
  assert.equal(new Set(rows.map((r) => r.code)).size, rows.length, 'no duplicates');
  for (const r of rows) assert.equal(r.name, L.LANGS[r.code]);
  assert.deepEqual(rows.filter((r) => r.on).map((r) => r.code), ['es']);
});

test('header language button: code in capitals and a label in the current language', () => {
  L.setLang('es');
  assert.deepEqual(L.langBtnText(), { code: 'ES', label: 'Idioma: Español' });
  L.setLang('fil');
  assert.equal(L.langBtnText().code, 'FIL');
  L.setLang('en');
  assert.deepEqual(L.langBtnText(), { code: 'EN', label: 'Language: English' });
  for (const l of Object.keys(L.STR)) assert.ok(L.STR[l]['lang.ttl'], l + ' has lang.ttl');
});

test('header has one language button (globe, no flag) before the profile chip and the menu button', () => {
  const header = html.slice(html.indexOf('<header>'), html.indexOf('</header>'));
  const ids = [...header.matchAll(/<button[^>]*id="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, ['backBtn', 'langBtn', 'profBtn', 'menuBtn']);
  const btn = header.slice(header.indexOf('id="langBtn"'), header.indexOf('id="profBtn"'));
  assert.match(btn, /aria-haspopup="dialog"/);
  assert.doesNotMatch(btn, /[\u{1F1E6}-\u{1F1FF}]/u, 'never a flag');
  assert.match(script, /\$\('profBtn'\)\.hidden=s==='game'/, 'the chip hides in a game, the language button does not');
  assert.doesNotMatch(script, /\$\('langBtn'\)\.hidden/);
});

test('the profile editor has no language field', () => {
  const dlg = html.slice(html.indexOf('<dialog id="profDlg">'), html.indexOf('</dialog>', html.indexOf('<dialog id="profDlg">')));
  assert.doesNotMatch(dlg, /<select|pLang|lang\.ttl|prof\.lang/);
  assert.doesNotMatch(html, /pLang|prof\.lang/);
});

test('switching language mid-game redraws texts and keeps position, turn, move list and connection', () => {
  const src = html.slice(html.indexOf('/*LANGSWITCH*/'), html.indexOf('/*END LANGSWITCH*/'));
  const calls = [];
  const el = (id) => ({ id, open: id === 'overDlg', textContent: '' });
  const els = {};
  const $ = (id) => (els[id] ||= el(id));
  const G = { board: [[0, 1], [-1, 0]], turn: -1, log: ['11-15', '22-18'], over: null };
  const peer = { live: true, dc: { readyState: 'open' } };
  const before = JSON.stringify({ G, peer });
  const store = {};
  const fn = new Function('L', '$', 'G', 'peer', 'localStorage', 'log', I18N + `
    const applyLang=()=>log.push('applyLang'),renderChip=()=>log.push('chip'),renderPwa=()=>{},renderVer=()=>{},
      renderLobby=()=>log.push('lobby'),render=()=>log.push('render'),showOver=()=>log.push('over'),profileTexts=()=>log.push('prof'),renderVar=()=>log.push('var');
    ${src}; switchLang(L); return LANG;`);
  const lang = fn('ru', $, G, peer, { setItem: (k, v) => { store[k] = v; } }, calls);
  assert.equal(lang, 'ru');
  assert.equal(store['checkers.lang'], 'ru', 'remembered on this device');
  assert.deepEqual(calls, ['applyLang', 'chip', 'lobby', 'render', 'over', 'var'], 'redraws the open screen, game-over dialog and rules picker');
  assert.equal(JSON.stringify({ G, peer }), before, 'game and connection untouched');
  L.setLang('ru');
  assert.equal(els.scanMsg.textContent, L.t('scan.point'), 'idle scanner hint follows the language');
  L.setLang('en');
});
