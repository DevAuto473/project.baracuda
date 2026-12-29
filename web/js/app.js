// Barracuda web player: UI + game flow. The engine (WebAssembly) lives in engine-worker.js.
import { pieceSvg } from './pieces.js?v=__BUILD__';
import { t, getLang, initLang, setLang } from './i18n.js?v=__BUILD__';
import { NetViz } from './netviz.js?v=__BUILD__';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
// Barracuda always plays at full strength; the player chooses how it plays (see playOptions), not how well.
// Up to 3 seconds per move (it used to be 5: with traps and attack search every reply felt like a freeze). Draws cost it CONTEMPT centipawns, so it plays for the win.
const ENGINE = { depth: 64, ms: 3000 };
const CONTEMPT = 40;

// ---- no right-click menu and no text selection (remove this block, and the user-select rule in
// style.css, to bring them back). This only stops casual copying: the page source stays readable.
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('selectstart', (e) => e.preventDefault());
document.addEventListener('dragstart', (e) => e.preventDefault());

// Interface size: --ui-scale in css/style.css is the default. ?scale=0.7 tries another value
// (between 0.5 and 1.3) and remembers it in this browser; ?scale=default forgets it.
(function applyScale() {
  try {
    const asked = new URLSearchParams(location.search).get('scale');
    if (asked === 'default') localStorage.removeItem('barracuda-scale');
    else if (asked !== null && Number.isFinite(Number(asked)) && Number(asked) > 0) localStorage.setItem('barracuda-scale', String(Math.min(1.3, Math.max(0.5, Number(asked)))));
    const v = Number(localStorage.getItem('barracuda-scale'));
    if (v >= 0.5 && v <= 1.3) document.documentElement.style.setProperty('--ui-scale', String(v));
  } catch (_) { /* private mode: the default size is used */ }
})();

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- installable app (see sw.js)
// Chrome and Edge offer the install through an event; Safari on iPhone and iPad has no such event,
// so there the button only explains where the option is.
let installPrompt = null;
const standalone = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
const onIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  if (!standalone()) $('installBtn').hidden = false;
});
window.addEventListener('appinstalled', () => { installPrompt = null; $('installBtn').hidden = true; });
async function setupPwa() {
  $('build').textContent = '__BUILD__'.startsWith('__') ? '' : 'v __BUILD__';
  if (!('serviceWorker' in navigator)) return;
  // A new version took over while this (older) page is open: switch to it at once, or, during a game,
  // when the next one starts. Without this the old copy stayed until the second refresh.
  if (navigator.serviceWorker.controller) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (state.moves.length) state.updateReady = true; else location.reload();
    });
  }
  try {
    await navigator.serviceWorker.register('sw.js');
    await navigator.serviceWorker.ready; // the worker only activates once everything is stored
    $('pwaNote').hidden = false; // "ready to play offline"
  } catch (_) { /* no worker (private window, old browser): the site simply needs a connection */ }
  if (onIos() && !standalone()) $('installBtn').hidden = false;
  $('installBtn').onclick = async () => {
    if (installPrompt) {
      installPrompt.prompt();
      try { await installPrompt.userChoice; } catch (_) { /* ignore */ }
      installPrompt = null;
      $('installBtn').hidden = true;
    } else {
      const note = $('pwaNote');
      note.hidden = false;
      note.textContent = t('iosHint');
    }
  };
}
const els = {
  board: $('board'), status: $('status'), color: $('color'), moves: $('moves'),
  evalWhite: $('evalWhite'), evalLabel: $('evalLabel'), evalbar: $('evalbar'),
  thinking: $('thinking'), depth: $('depth'), nps: $('nps'), pv: $('pv'), readYou: $('readyou'), mode: $('mode'),
  promo: $('promo'), promoBox: $('promoBox'),
};

// ---------------------------------------------------------------- engine client
class EngineClient {
  constructor() {
    this.worker = new Worker('js/engine-worker.js?v=__BUILD__');
    this.pending = new Map();
    this.seq = 0;
    this.onInfo = null;
    this.worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'info') { if (this.onInfo) this.onInfo(m); return; }
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      m.error ? p.reject(new Error(m.error)) : p.resolve(m.result);
    };
    this.worker.onerror = (e) => { for (const p of this.pending.values()) p.reject(new Error(e.message || 'worker error')); this.pending.clear(); };
  }
  send(msg, transfer) {
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, ...msg }, transfer || []);
    });
  }
  init(net, useNnue, human) { return this.send({ cmd: 'init', net, useNnue, human }, [net, human].filter(Boolean)); }
  call(fn, ...args) { return this.send({ cmd: 'call', fn, args }); }
}

// ---------------------------------------------------------------- state
const state = {
  startFen: START_FEN, moves: [], sans: [], fen: START_FEN, legal: [], inCheck: false,
  status: 'ongoing', human: 'w', flipped: false, last: null, selected: null,
  thinking: false, token: 0, ready: false, evalWhite: 0, drag: null, error: null,
  finished: false, thanks: null, thanksTimer: 0,
  pred: null, noteUntil: 0, read: { hit: 0, total: 0 }, defending: null, gambles: 0, goalDone: false,
};

// ---------------------------------------------------------------- opponent model
// Barracuda studies the player: before each of their moves it predicts two replies, the best one
// (from its own search) and the natural-looking one a human tends to play (a shallow search).
// How often this player picks the natural move when it is not the best one is remembered in this
// browser and decides how eagerly Barracuda sets traps for them.
const MODEL_KEY = 'barracuda-opponent';
const model = (() => {
  try { return Object.assign({ chances: 0, falls: 0 }, JSON.parse(localStorage.getItem(MODEL_KEY) || '{}')); } catch (_) { return { chances: 0, falls: 0 }; }
})();
const saveModel = () => { try { localStorage.setItem(MODEL_KEY, JSON.stringify(model)); } catch (_) { /* private mode */ } };
// 0..100; starts at 50 and follows the player's record (Laplace-smoothed), never below 15
const trapLevel = () => Math.max(15, Math.round(100 * (model.falls + 1) / (model.chances + 2)));
// How it plays, from the four selects; read before every search, so a change counts from its next move.
const AMOUNT = [0, 35, 65, 100];
// Barracuda aims for at least this many in every game (tricky: on "A lot"): until it has played them they come first.
const AT_LEAST = { brilliant: 1, tricky: 3 };
const played = (mark) => state.sans.filter((x) => x.endsWith(mark)).length;
const owed = () => ($('brilliantSel').value !== '0' && played('!!') < AT_LEAST.brilliant ? 1 : 0)
  + ($('trickySel').value === '3' && played('!?') < AT_LEAST.tricky ? 2 : 0);
const playOptions = () => {
  return { strange: $('styleSel').value !== 'classic', tal: $('styleSel').value === 'tal', tricky: AMOUNT[Number($('trickySel').value)], trap: $('trickySel').value === '0' ? 0 : trapLevel(), brilliant: AMOUNT[Number($('brilliantSel').value)], goal: state.goalDone ? 0 : Number($('goalSel').value) }; // once reached, it just finishes the game
};
// What this game's settings are and how far along they are, under the chips.
function renderPlan() {
  const o = playOptions(), sel = (id) => $(id).selectedOptions[0].textContent, parts = [];
  if (!o.strange) parts.push(t('planClassic'));
  else {
    parts.push(t(o.tal ? 'planTal' : 'planAttack'));
    if (o.tal) parts.push(`${t('sacs')} \u2066${state.gambles}\u2069`);
    if ($('goalSel').value !== '0') parts.push(`${sel('goalSel')} ${state.goalDone ? '✓' : '…'}`);
  }
  $('plan').textContent = parts.join(' · ');
  $('cntB').textContent = played('!!'); $('allB').textContent = t('tallyAll', { n: totals['!!'] });
  $('cntT').textContent = played('!?'); $('allT').textContent = t('tallyAll', { n: totals['!?'] });
}
// All of Barracuda's brilliant and tricky moves in this browser; taken back when the move is undone.
const totals = (() => {
  try { return Object.assign({ '!!': 0, '!?': 0 }, JSON.parse(localStorage.getItem('barracuda-tally') || '{}')); } catch (_) { return { '!!': 0, '!?': 0 }; }
})();
function tally(mark, by) {
  if (!(mark in totals)) return;
  totals[mark] = Math.max(0, totals[mark] + by);
  try { localStorage.setItem('barracuda-tally', JSON.stringify(totals)); } catch (_) { /* private mode */ }
  if (by < 0) return;
  const el = $(mark === '!!' ? 'cntB' : 'cntT').parentElement;
  el.classList.remove('up'); void el.offsetWidth; el.classList.add('up');
}
const showNote = (text) => { els.pv.textContent = text; state.noteUntil = performance.now() + 2500; };
function renderMode() {
  els.mode.textContent = state.defending === null ? '-' : $('styleSel').value === 'classic' ? t('modeClassic') : t(state.defending ? 'modeDefence' : 'modeAttack');
  els.mode.classList.toggle('attack', state.defending === false && $('styleSel').value !== 'classic');
  els.mode.classList.toggle('defence', state.defending === true);
}
function renderRead() {
  els.readYou.textContent = state.read.total ? `\u2066${state.read.hit}/${state.read.total}\u2069` : '-';
}

// Called when the human has just played `uci`: score the predictions and update the model.
async function judgePrediction(uci) {
  const p = state.pred;
  state.pred = null;
  if (!p || p.ply !== state.moves.length - 1) return; // predicted for another position
  state.read.total++;
  const hit = uci === p.human || uci === p.deep;
  if (hit) state.read.hit++;
  if (p.human && p.deep && p.human !== p.deep) { // the natural move was not the best one
    model.chances++;
    if (uci === p.human) model.falls++;
    saveModel();
  }
  renderRead();
  try {
    const before = movesStr().split(' ').slice(0, -1).join(' ');
    if (p.trap && uci === p.trap) {
      showNote(t('trapSprung', { m: await engine.call('san', state.startFen, before, uci) }));
    } else if (hit) showNote(t('predHit', { m: await engine.call('san', state.startFen, before, uci) }));
    else if (p.deep) showNote(t('predMiss', { m: await engine.call('san', state.startFen, before, p.deep) }));
  } catch (_) { /* the note is optional */ }
}
let engine;
let viz = null;
let collect = null;      // {type: 'googleform'|'http', ...} from config.json, or null when nothing is collected
let customFen = null;    // optional ?fen=... start position
let manifestInfo = null;

const turn = () => state.fen.split(' ')[1];
const movesStr = () => state.moves.join(' ');
const isOver = () => state.status !== 'ongoing';
const humanToMove = () => !isOver() && turn() === state.human;
const canInteract = () => state.ready && humanToMove() && !state.thinking;

function parseBoard(fen) {
  const rows = fen.split(' ')[0].split('/');
  const b = new Array(64).fill(null);
  rows.forEach((row, i) => {
    let f = 0;
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') f += +ch;
      else { b[(7 - i) * 8 + f] = ch; f++; }
    }
  });
  return b; // index = rank*8 + file, a1 = 0
}
const sqName = (i) => 'abcdefgh'[i % 8] + (1 + (i >> 3));
const sqIndex = (name) => (name.charCodeAt(0) - 97) + (name.charCodeAt(1) - 49) * 8;
const isWhitePiece = (p) => p === p.toUpperCase();

function destinationsFrom(from) {
  const name = sqName(from);
  const out = new Map();
  for (const m of state.legal) if (m.startsWith(name)) out.set(m.slice(2, 4), true);
  return out;
}

// ---------------------------------------------------------------- rendering
function render() {
  const b = parseBoard(state.fen);
  const dests = state.selected != null && canInteract() ? destinationsFrom(state.selected) : new Map();
  let kingInCheck = -1;
  if (state.inCheck) kingInCheck = b.findIndex((p) => p === (turn() === 'w' ? 'K' : 'k'));
  let html = '';
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const file = state.flipped ? 7 - col : col;
      const rank = state.flipped ? row : 7 - row;
      const i = rank * 8 + file;
      const light = (file + rank) % 2 === 1;
      const cls = ['sq'];
      if (light) cls.push('l');
      if (state.last && (state.last[0] === i || state.last[1] === i)) cls.push('last');
      if (i === state.selected) cls.push('sel');
      if (i === kingInCheck) cls.push('check');
      if (state.drag && state.drag.from === i) cls.push('drag');
      let inner = '';
      if (col === 0) inner += `<span class="coord r">${rank + 1}</span>`;
      if (row === 7) inner += `<span class="coord f">${'abcdefgh'[file]}</span>`;
      if (b[i]) inner += pieceSvg(b[i]);
      if (dests.has(sqName(i))) inner += `<span class="hint${b[i] ? ' cap' : ''}"></span>`;
      html += `<div class="${cls.join(' ')}" data-sq="${i}">${inner}</div>`;
    }
  }
  els.board.innerHTML = html;
  els.evalbar.classList.toggle('flipped', state.flipped);
  renderMoves();
  renderStatus();
  renderEval();
}

function renderMoves() {
  let h = '';
  const first = Number(state.startFen.split(' ')[5] || 1);
  const blackStarts = state.startFen.split(' ')[1] === 'b';
  state.sans.forEach((san, i) => {
    const ply = i + (blackStarts ? 1 : 0);
    if (ply % 2 === 0) h += `<li class="no">${first + (ply >> 1)}.</li>`;
    else if (i === 0) h += `<li class="no">${first}.</li><li>…</li>`;
    h += `<li class="${i === state.sans.length - 1 ? 'cur' : ''}${san.endsWith('!!') ? ' brill' : san.endsWith('!?') ? ' trick' : ''}">${san}</li>`;
  });
  els.moves.innerHTML = h;
  renderPlan();
  els.moves.scrollTop = els.moves.scrollHeight;
}

function renderThinking() {
  els.thinking.textContent = t(state.thinking ? 'thinkingNow' : 'idle');
  renderViz();
}

function renderViz() {
  if (!viz) return;
  viz.setThinking(state.thinking);
  const status = $('vizStatus');
  status.classList.toggle('on', state.thinking);
  status.textContent = state.thinking ? t('viz.thinking') : netInfo.hasNet ? t('viz.idle') : '';
  $('vizNote').textContent = !netInfo.hasNet ? t('viz.none') : t(netInfo.nnue ? 'viz.used' : 'viz.notUsed');
}

function renderStatus() {
  const s = els.status;
  s.className = 'status';
  renderThinking();
  if (state.error) { s.textContent = state.error; return; }
  if (!state.ready) { s.textContent = t('loading'); return; }
  if (isOver()) {
    const [res, ...rest] = state.status.split(' ');
    const why = rest.join(' ');
    const you = (res === '1-0' && state.human === 'w') || (res === '0-1' && state.human === 'b');
    s.classList.add('over');
    s.textContent = `${res} — ${t('reason.' + why)}${res === '1/2-1/2' ? '' : you ? t('youWin') : t('engineWins')}`;
  } else if (state.thinking) {
    s.textContent = t('engineThinking');
  } else {
    s.classList.add('you');
    s.textContent = t('yourMove') + (state.inCheck ? t('inCheck') : '');
  }
}

function renderEval() {
  const cp = state.evalWhite;
  const mate = Math.abs(cp) >= 29000;
  const share = mate ? (cp > 0 ? 0.97 : 0.03) : Math.min(0.97, Math.max(0.03, 1 / (1 + Math.exp(-cp / 300))));
  els.evalWhite.style.height = `${(share * 100).toFixed(1)}%`;
  els.evalLabel.textContent = mate ? t('mate') : (Math.abs(cp) / 100).toFixed(1);
}

// ---------------------------------------------------------------- game flow
async function refresh() {
  const [fen, legal, status, chk] = await Promise.all([
    engine.call('fen', state.startFen, movesStr()),
    engine.call('legal', state.startFen, movesStr()),
    engine.call('status', state.startFen, movesStr()),
    engine.call('inCheck', state.startFen, movesStr()),
  ]);
  state.fen = fen;
  state.legal = legal ? legal.split(' ') : [];
  state.status = status;
  state.inCheck = !!chk;
  if (viz && netInfo.hasNet && !state.thinking) {
    try {
      const j = await engine.call('netView', state.startFen, movesStr());
      if (j) viz.setView(JSON.parse(j));
    } catch (_) { /* visualisation is optional */ }
  }
}

async function newGame() {
  if (state.updateReady) { location.reload(); return; }
  state.token++;
  state.thinking = false;
  let side = els.color.value;
  if (side === 'r') side = Math.random() < 0.5 ? 'w' : 'b';
  state.human = side;
  state.flipped = side === 'b';
  hideThanks();
  state.finished = false;
  state.startFen = customFen || START_FEN;
  state.moves = []; state.sans = []; state.last = null; state.selected = null; state.evalWhite = 0;
  els.pv.innerHTML = '&nbsp;'; els.depth.textContent = '-'; els.nps.textContent = '-'; renderThinking();
  state.pred = null; state.noteUntil = 0; state.read = { hit: 0, total: 0 }; state.defending = null; state.goalDone = false; state.gambles = 0; renderRead(); renderMode();
  // clear the old game right away instead of after the engine round-trips
  state.fen = state.startFen; state.legal = []; state.status = 'ongoing'; state.inCheck = false;
  render();
  await engine.call('newGame');
  await refresh();
  render();
  maybeEngineMove();
}

async function playMove(uci, byEngine, strange = '', mark = '') {
  const san = await engine.call('san', state.startFen, movesStr(), uci);
  const mover = parseBoard(state.fen)[sqIndex(uci.slice(0, 2))]; // the piece being moved (FEN letter)
  state.moves.push(uci);
  state.sans.push(san + mark);
  tally(mark, 1);
  state.last = [sqIndex(uci.slice(0, 2)), sqIndex(uci.slice(2, 4))];
  state.selected = null;
  await refresh();
  render();
  if (byEngine && viz && mover) viz.decide(mover, mark ? san + mark : strange ? san + '!?' : san); // the chosen piece forms out of the network
  if (strange) showNote(t('styledNote', { m: strange }));
  if (!byEngine) await judgePrediction(uci);
  if (isOver()) handleGameOver();
  if (!byEngine) maybeEngineMove();
}

async function maybeEngineMove() {
  if (!state.ready || isOver() || turn() === state.human || state.thinking) return;
  const token = ++state.token;
  state.thinking = true;
  renderThinking();
  renderStatus();
  let res;
  const started = performance.now();
  try {
    const o = playOptions();
    await engine.call('setPlay', o.tal ? 2 : o.strange ? 1 : 0, o.tricky, o.brilliant, o.goal, CONTEMPT, o.trap, owed());
    res = await engine.call('search', state.startFen, movesStr(), ENGINE.ms, ENGINE.depth);
  } catch (err) {
    state.thinking = false;
    state.error = t('engineError') + err.message;
    renderStatus();
    return;
  }
  if (token !== state.token) return; // cancelled (new game / undo)
  state.thinking = false;
  renderThinking();
  const [best, score] = res.split(' ');
  if (best === 'none') { await refresh(); render(); return; }
  state.evalWhite = Number(score);
  // did the strange style replace the textbook move? (SAN of the textbook move, for the note)
  let strange = '';
  try {
    if (await engine.call('lastStyled')) {
      const plain = await engine.call('lastObjective');
      if (plain) strange = await engine.call('san', state.startFen, movesStr(), plain);
    }
  } catch (_) { /* the note is optional */ }
  let trap = '';
  try { trap = await engine.call('lastTrap'); } catch (_) { /* optional */ }
  let switched = '';
  try {
    const def = !!(await engine.call('lastDefending'));
    if (state.defending !== null && def !== state.defending) switched = def ? 'toDefence' : 'toAttack';
    state.defending = def;
    renderMode();
  } catch (_) { /* optional */ }
  const deep = res.split(' ')[5] || ''; // "<best> <score> <depth> <nodes> <best> <expected reply> ..."
  // B brilliant, T tricky (after Chess.com's definitions, see MoveLabel in search.h), "goal" = what the player asked for
  let mark = '', note = '';
  try {
    const [, label, reached] = (await engine.call('lastTags')).split(' ');
    const san = await engine.call('san', state.startFen, movesStr(), best);
    if (label === 'B') { mark = '!!'; note = t('brilliantNote', { m: san }); }
    if (label === 'T') { mark = '!?'; note = t('trickyNote', { m: san }); }
    if (label === 'G') { state.gambles++; note = t('talNote', { m: san }); }
    if (reached) state.goalDone = true;
    if (reached) note = t('goalNote', { g: t('goal' + $('goalSel').value) });
  } catch (_) { /* optional */ }
  await playMove(best, true, strange, mark);
  if (note) showNote(note);
  else if (switched && !strange) showNote(t(switched));
  if (token !== state.token || isOver()) return;
  // what will the human play now? (kept hidden until they move)
  let human = '';
  try { human = await engine.call('predict', state.startFen, movesStr()); } catch (_) { /* optional */ }
  const ply = state.moves.length;
  if (token === state.token) state.pred = { human, deep, trap, ply };
}

// The game as PGN, without our !! and !? marks: the point is to let another site judge the moves itself.
function pgn() {
  const names = state.human === 'w' ? ['You', 'Barracuda'] : ['Barracuda', 'You'];
  const result = isOver() ? state.status.split(' ')[0] : '*';
  const tags = [['Event', 'Barracuda'], ['Site', location.origin + location.pathname], ['Date', new Date().toISOString().slice(0, 10).replaceAll('-', '.')], ['White', names[0]], ['Black', names[1]], ['Result', result]];
  if (state.startFen !== START_FEN) tags.push(['SetUp', '1'], ['FEN', state.startFen]);
  const parts = state.startFen.split(' ');
  let no = Number(parts[5] || 1), white = parts[1] !== 'b';
  const body = state.sans.map((san, i) => {
    const head = white ? `${no}. ` : i === 0 ? `${no}... ` : '';
    if (!white) no++;
    white = !white;
    return head + san.replace(/[!?]+$/, '');
  });
  return tags.map(([k, v]) => `[${k} "${v}"]`).join('\n') + '\n\n' + [...body, result].join(' ') + '\n';
}

async function undo() {
  if (!state.ready || !state.moves.length) return;
  state.token++; // drop any running search
  state.thinking = false;
  state.finished = false;
  state.pred = null;
  hideThanks();
  renderThinking();
  // go back to the last position where it was the human's turn
  do {
    state.moves.pop();
    tally((state.sans.pop().match(/[!?]{2}$/) || [''])[0], -1);
    await refresh();
  } while (state.moves.length && turn() !== state.human);
  if (!state.moves.length) state.last = null;
  else { const m = state.moves[state.moves.length - 1]; state.last = [sqIndex(m.slice(0, 2)), sqIndex(m.slice(2, 4))]; }
  state.selected = null;
  render();
  maybeEngineMove(); // when the human plays Black and undoes the first move, the engine opens again
}

// ---------------------------------------------------------------- learning from games
const shareEnabled = () => {
  try { return localStorage.getItem('barracuda-share') !== '0'; } catch (_) { return true; }
};

function gameRecord() {
  const [result] = state.status.split(' ');
  return {
    v: 1,
    id: (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)),
    t: new Date().toISOString(),
    start: state.startFen === START_FEN ? 'startpos' : state.startFen,
    moves: movesStr(),
    result,                       // 1-0, 0-1 or 1/2-1/2 (White's point of view)
    human: state.human,
    level: 'max',
    eval: manifestInfo ? manifestInfo.eval : 'classical',
    net: manifestInfo ? manifestInfo.version : 0,
  };
}

// Fire-and-forget upload of the anonymous game record (moves + result only). Returns true when sent.
async function submitGame(rec) {
  if (!collect || !shareEnabled() || !rec.moves) return false;
  try {
    if (collect.type === 'googleform') {
      await fetch(collect.formUrl, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ [collect.entry]: JSON.stringify(rec) }) });
    } else if (collect.type === 'http') {
      await fetch(collect.url, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(rec) });
    } else {
      return false;
    }
    return true;
  } catch (_) {
    return false; // offline or blocked: the game is simply not saved
  }
}

const engineWon = () => {
  const [res] = state.status.split(' ');
  return (res === '1-0' && state.human === 'b') || (res === '0-1' && state.human === 'w');
};

function handleGameOver() {
  if (state.finished) return;
  state.finished = true;
  const sending = submitGame(gameRecord());
  if (!engineWon()) return;
  // let the player see the final position for a moment, then turn the board black and say thanks
  const pause = new Promise((r) => { state.thanksTimer = setTimeout(r, 1500); });
  Promise.all([sending, pause]).then(([sent]) => { if (state.finished && isOver()) showThanks(sent); });
}

function renderThanks() {
  if (!state.thanks) return;
  const { sent } = state.thanks;
  $('thanksTitle').textContent = t('thanks.title');
  // the "learned from you" message is only shown when the game really was saved for training
  $('thanksMsg').textContent = t(sent ? 'thanks.msg' : 'thanks.plain');
  $('thanksNote').textContent = sent ? t('thanks.sent') : collect && !shareEnabled() ? t('thanks.off') : '';
}
function showThanks(sent) {
  state.thanks = { sent };
  renderThanks();
  const o = $('boardOverlay');
  o.hidden = false;
  requestAnimationFrame(() => o.classList.add('show'));
}
function hideThanks() {
  clearTimeout(state.thanksTimer);
  state.thanks = null;
  const o = $('boardOverlay');
  o.classList.remove('show');
  o.hidden = true;
}

// ---------------------------------------------------------------- input
function squareAtPoint(x, y) {
  const r = els.board.getBoundingClientRect();
  const col = Math.floor(((x - r.left) / r.width) * 8);
  const row = Math.floor(((y - r.top) / r.height) * 8);
  if (col < 0 || col > 7 || row < 0 || row > 7) return null;
  return (state.flipped ? row : 7 - row) * 8 + (state.flipped ? 7 - col : col);
}

function tryMove(from, to) {
  const prefix = sqName(from) + sqName(to);
  const cands = state.legal.filter((m) => m.startsWith(prefix));
  if (!cands.length) return false;
  if (cands.length > 1) { askPromotion(cands); return true; }
  playMove(cands[0], false);
  return true;
}

function askPromotion(cands) {
  const white = state.human === 'w';
  els.promoBox.innerHTML = '';
  for (const type of ['q', 'r', 'b', 'n']) {
    const uci = cands.find((m) => m.endsWith(type));
    if (!uci) continue;
    const btn = document.createElement('button');
    btn.setAttribute('aria-label', t('promote') + ' ' + ({ q: 'Q', r: 'R', b: 'B', n: 'N' })[type]);
    btn.innerHTML = pieceSvg(white ? type.toUpperCase() : type);
    btn.onclick = () => { els.promo.hidden = true; playMove(uci, false); };
    els.promoBox.appendChild(btn);
  }
  els.promo.hidden = false;
}
els.promo.addEventListener('click', (e) => { if (e.target === els.promo) { els.promo.hidden = true; state.selected = null; render(); } });

els.board.addEventListener('pointerdown', (e) => {
  if (!canInteract() || e.button > 0) return;
  const sq = squareAtPoint(e.clientX, e.clientY);
  if (sq == null) return;
  const b = parseBoard(state.fen);
  if (state.selected != null && state.selected !== sq && destinationsFrom(state.selected).has(sqName(sq))) {
    tryMove(state.selected, sq);
    return;
  }
  const p = b[sq];
  if (p && isWhitePiece(p) === (state.human === 'w')) {
    state.selected = sq;
    startDrag(e, sq, p);
    render();
  } else {
    state.selected = null;
    render();
  }
});

function startDrag(e, from, piece) {
  const size = els.board.getBoundingClientRect().width / 8;
  const el = document.createElement('div');
  el.className = 'floating';
  el.style.width = el.style.height = size + 'px';
  el.innerHTML = pieceSvg(piece);
  el.style.left = e.clientX + 'px';
  el.style.top = e.clientY + 'px';
  document.body.appendChild(el);
  state.drag = { from, el, moved: false };
  const move = (ev) => { el.style.left = ev.clientX + 'px'; el.style.top = ev.clientY + 'px'; state.drag.moved = true; };
  const up = (ev) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    el.remove();
    const d = state.drag;
    state.drag = null;
    const to = squareAtPoint(ev.clientX, ev.clientY);
    if (d.moved && to != null && to !== d.from && destinationsFrom(d.from).has(sqName(to))) tryMove(d.from, to);
    else render();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

// ---------------------------------------------------------------- boot
const PLAY_SELECTS = [['styleSel', 'style', 'tal'], ['trickySel', 'tricky', '3'], ['brilliantSel', 'brilliant', '3'], ['goalSel', 'goal', '0']];
function loadSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('barracuda-settings') || '{}'); } catch (_) { /* storage unavailable */ }
  els.color.value = saved.color || 'w';
  if (saved.style === 'strange' && !saved.v) saved.style = 'tal'; // saved before Tal existed, when strange was the only attacking style
  for (const [id, key, first] of PLAY_SELECTS) {
    $(id).value = saved[key] ?? first;
    if (!$(id).value) $(id).value = first; // an option that no longer exists
  }
  $('play').dataset.style = $('styleSel').value;
}
function saveSettings() {
  try { localStorage.setItem('barracuda-settings', JSON.stringify({ v: 2, color: els.color.value, ...Object.fromEntries(PLAY_SELECTS.map(([id, key]) => [key, $(id).value])) })); } catch (_) { /* ignore */ }
}

let netInfo = { manifest: null, nnue: false, hasNet: false };
function renderNet() {
  const { manifest: m, nnue, hasNet } = netInfo;
  $('netEval').textContent = t(nnue ? 'netNnue' : hasNet ? 'netClassicViz' : 'netClassic');
  $('netTrained').textContent = m && m.epochs ? t('trainedFmt', { epochs: m.epochs, m: (m.samples / 1e6).toFixed(1) }) : t('notYet');
  const elo = m ? `${m.elo}${m.elo_error ? ' ± ' + m.elo_error : ''}` : '-';
  $('netElo').textContent = m ? t('eloFmt', { elo }) : '-';
  $('netElo').title = m ? m.elo_basis : '';
  const locale = getLang() === 'ar' ? 'ar-u-nu-latn' : undefined; // keep Western digits in Arabic
  $('netUpdated').textContent = m ? new Date(m.updated).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' }) : '-';
  $('eloBadge').textContent = m ? t('eloBadge', { elo: m.elo }) : t('eloNone');
}
function showManifest(m, nnueActive, hasNet) { netInfo = { manifest: m, nnue: nnueActive, hasNet: !!hasNet }; renderNet(); renderViz(); }

function changeLanguage(next) {
  setLang(next);
  renderNet();
  render();
  renderThanks();
  if (viz) viz.kick();
  $('langBtn').textContent = t('langButton');
  $('langBtn').lang = next === 'ar' ? 'en' : 'ar';
}

async function boot() {
  initLang();
  loadSettings();
  $('langBtn').textContent = t('langButton');
  $('langBtn').lang = getLang() === 'ar' ? 'en' : 'ar';
  $('langBtn').onclick = () => changeLanguage(getLang() === 'ar' ? 'en' : 'ar');
  render();
  viz = new NetViz($('vizCanvas'));
  engine = new EngineClient();
  engine.onInfo = (m) => {
    if (!state.thinking) return;
    if (m.view) { try { viz.setView(JSON.parse(m.view)); } catch (_) { /* ignore a malformed frame */ } }
    els.depth.textContent = String(m.depth);
    els.nps.textContent = `\u2066${t('speedFmt', { n: m.npsK })}\u2069`; // isolate so Arabic pages keep the number order
    if (performance.now() > state.noteUntil) els.pv.textContent = m.pv;
    state.evalWhite = m.score;
    renderEval();
  };

  let manifest = null, net = null;
  try {
    const r = await fetch('net/manifest.json', { cache: 'no-cache' });
    if (r.ok) manifest = await r.json();
  } catch (_) { /* offline or missing: fall back to the classical evaluator */ }
  if (manifest && manifest.net) { // downloaded for the visualisation even when it does not play yet
    try {
      const r = await fetch(`net/${manifest.net}?v=${manifest.version}`);
      if (r.ok) net = await r.arrayBuffer();
    } catch (_) { /* use classical */ }
  }
  let human = null; // how people choose moves (published by `barracuda-cli publish`), optional
  if (manifest && manifest.human) {
    try {
      const r = await fetch(`net/${manifest.human}?v=${manifest.version}`);
      if (r.ok) human = await r.arrayBuffer();
    } catch (_) { /* the stand-in predictor is used */ }
  }
  let info;
  try {
    info = await engine.init(net, !!net && manifest.eval === 'nnue', human);
  } catch (err) {
    state.error = t('startError') + err.message;
    renderStatus();
    window.__barracudaReady = true; // let the loading screen go: the error is on the page
    return;
  }
  manifestInfo = manifest;
  showManifest(manifest, info.nnue, info.hasNet);
  try { // optional: where anonymous games are sent (see README)
    const r = await fetch('config.json', { cache: 'no-cache' });
    if (r.ok) { const c = await r.json(); collect = c && c.collect && c.collect.type ? c.collect : null; }
  } catch (_) { /* no config: nothing is collected */ }
  $('shareWrap').hidden = !collect;
  $('shareBox').checked = shareEnabled();
  $('shareBox').onchange = (e) => { try { localStorage.setItem('barracuda-share', e.target.checked ? '1' : '0'); } catch (_) { /* ignore */ } };
  // small screens: three tabs under the board (the tab bar is hidden on desktop, where everything is shown)
  const right = $('right');
  const tabs = [...document.querySelectorAll('#tabs button')];
  const selectTab = (name) => {
    right.dataset.tab = name;
    tabs.forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
    if (viz) viz.kick();
    try { localStorage.setItem('barracuda-tab', name); } catch (_) { /* ignore */ }
  };
  tabs.forEach((b) => { b.onclick = () => selectTab(b.dataset.tab); });
  try { const saved = localStorage.getItem('barracuda-tab'); if (saved) selectTab(saved); } catch (_) { /* ignore */ }
  $('thanksNew').onclick = () => { saveSettings(); newGame(); };
  $('thanksShow').onclick = hideThanks;
  const wanted = new URLSearchParams(location.search).get('fen'); // e.g. ?fen=<FEN> starts from that position
  if (wanted) { const f = await engine.call('fen', wanted, ''); if (f && !f.startsWith('!')) customFen = f; }
  state.ready = true;
  await newGame();
  window.__barracudaReady = true; // the board is drawn: the loading screen (js/splash.js) may leave
  setupPwa();

  $('newGame').onclick = () => { saveSettings(); newGame(); };
  $('undo').onclick = undo;
  $('copyPgn').onclick = async () => {
    try { await navigator.clipboard.writeText(pgn()); } catch (_) { return; }
    $('copyPgn').textContent = t('copied');
    setTimeout(() => { $('copyPgn').textContent = t('copyPgn'); }, 1500);
  };
  $('flip').onclick = () => { state.flipped = !state.flipped; render(); };
  els.color.onchange = saveSettings;
  for (const [id] of PLAY_SELECTS) $(id).onchange = () => { if (id === 'goalSel') state.goalDone = false; $('play').dataset.style = $('styleSel').value; saveSettings(); renderMode(); renderPlan(); showNote(t('planChanged')); if (viz) { viz.resize(); } };
}

boot();
