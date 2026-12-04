'use strict';
/* =========================================================
   金フレ 英単語クイズ（Web版）
   ① 書き取りモード  ② 意味選択モード  ③ 学習モード
   ========================================================= */

// ---------- データ ----------
// data.js の単語データは暗号化されていて、起動時にパスワードで復号してから使う
let WORDS = [];                 // 1000語（例文つき）
let SENSES = [];                // 品詞ごとの意味（1138件）
let WORD_BY_ID = new Map();
let SENSES_BY_WORD = new Map();
let MIN_ID = 1;
let MAX_ID = 1;

function initData(data) {
  WORDS = data.words;
  SENSES = data.senses;
  WORD_BY_ID = new Map(WORDS.map(w => [w.id, w]));
  SENSES_BY_WORD = new Map();
  for (const s of SENSES) {
    if (!SENSES_BY_WORD.has(s.word_id)) SENSES_BY_WORD.set(s.word_id, []);
    SENSES_BY_WORD.get(s.word_id).push(s);
  }
  MIN_ID = Math.min(...WORDS.map(w => w.id));
  MAX_ID = Math.max(...WORDS.map(w => w.id));
}

const RANGE_STEP = 50;
const LEARN_PAGE_SIZE = 10;
const TIME_CHOICES = [5, 10, 30, null];
const WRITE_TYPES = [
  { id: 'normal', label: '通常', desc: '日本語文＋英語穴埋め' },
  { id: 'meaning', label: '意味', desc: '意味だけ' },
  { id: 'example', label: '例文', desc: '英語穴埋めだけ' },
];
const CHOICE_DIRS = [
  { id: 'en2ja', label: '英 → 日', desc: '英単語の意味を選ぶ' },
  { id: 'ja2en', label: '日 → 英', desc: '意味に合う英単語を選ぶ' },
];
const TARGETS = [
  { id: 'all', label: 'すべて' },
  { id: 'weak', label: '苦手のみ' },
  { id: 'unlearned', label: '覚えた単語を除く' },
];
const MODE_NAMES = { write: '① 書き取り', choice: '② 意味選択', learn: '③ 学習' };

// ---------- 保存（ブラウザ内） ----------
const STORE_KEY = 'kinfre-quiz-v1';
const DEFAULT_SETTINGS = {
  minId: 1, maxId: 50, num: 20, shuffle: false, time: 10,
  writeType: 'normal', choiceDir: 'en2ja', target: 'all',
};

function loadStore() {
  let data = null;
  try { data = JSON.parse(localStorage.getItem(STORE_KEY)); } catch (e) { data = null; }
  data = data && typeof data === 'object' ? data : {};
  return {
    stats: data.stats || {},          // { id: { c: 正解数, w: 誤答数, miss: 直近が不正解か } }
    learned: data.learned || {},      // { id: true }
    settings: Object.assign({}, DEFAULT_SETTINGS, data.settings || {}),
    sound: data.sound !== false,
  };
}
let store = loadStore();
function saveStore() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (e) { /* 保存できない環境では無視 */ }
}

function recordResult(id, ok) {
  const st = store.stats[id] || { c: 0, w: 0, miss: false };
  if (ok) { st.c += 1; st.miss = false; } else { st.w += 1; st.miss = true; }
  store.stats[id] = st;
  saveStore();
}
const isWeak = id => !!(store.stats[id] && store.stats[id].miss);
const isMastered = id => !!(store.learned[id] || (store.stats[id] && store.stats[id].c > 0 && !store.stats[id].miss));

// ---------- 効果音・読み上げ ----------
const SOUNDS = {
  correct: new Audio('sounds/correct.mp3'),
  incorrect: new Audio('sounds/incorrect.mp3'),
  result: new Audio('sounds/result.mp3'),
};
function playSound(name) {
  if (!store.sound) return;
  const a = SOUNDS[name];
  if (!a) return;
  try { a.currentTime = 0; const p = a.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* 無視 */ }
}
const HAS_TTS = 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
// 読み上げ音声の一覧は後から読み込まれることがあるので、届いたら覚えておく
let ttsVoices = [];
function refreshVoices() { try { ttsVoices = window.speechSynthesis.getVoices() || []; } catch (e) { ttsVoices = []; } }
if (HAS_TTS) {
  refreshVoices();
  window.speechSynthesis.onvoiceschanged = refreshVoices;
}
// 英語の音声を選ぶ（PCに入っている音声 → オンライン音声の順。日本語版Windowsでは英語の音声がないこともある）
function pickEnglishVoice() {
  if (!ttsVoices.length) refreshVoices();
  const en = ttsVoices.filter(v => /^en[-_]/i.test(v.lang));
  const us = en.filter(v => /^en[-_]US/i.test(v.lang));
  return us.find(v => v.localService) || en.find(v => v.localService) || us[0] || en[0] || null;
}
let lastUtterance = null;   // 途中で消されないように参照を持っておく（Chromeの不具合対策）
let ttsWarned = false;
function speak(text) {
  if (!HAS_TTS) { toast('このブラウザは読み上げに対応していません'); return; }
  const synth = window.speechSynthesis;
  const voice = pickEnglishVoice();
  if (!voice && ttsVoices.length && !ttsWarned) {
    ttsWarned = true;
    toast('英語の読み上げ音声が見つかりません。Windowsの「設定 → 時刻と言語 → 音声」で英語の音声を追加してください');
  }
  if (synth.speaking || synth.pending) synth.cancel();
  synth.resume();   // 一定時間たつと読み上げが止まったままになる不具合への対策
  // cancel() の直後に speak() すると無視されることがあるので、少し待ってから読む
  setTimeout(() => {
    const u = new SpeechSynthesisUtterance(text);
    if (voice) u.voice = voice;
    u.lang = voice ? voice.lang : 'en-US';
    u.rate = 0.9;
    u.onerror = e => {
      if (e.error === 'interrupted' || e.error === 'canceled') return;
      toast(`読み上げできませんでした（${e.error}）`);
    };
    lastUtterance = u;
    synth.speak(u);
  }, 80);
}

// ---------- 小さな道具 ----------
const $app = document.getElementById('app');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shuffleArr = arr => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const now = () => performance.now();
const posTag = p => `<span class="pos-tag ${esc(p)}">${esc(p)}</span>`;
const speakBtn = word => HAS_TTS ? `<button class="speak-btn" data-act="speak" data-text="${esc(word)}" aria-label="発音">🔊</button>` : '';
const vtTag = w => w.verb_type ? `<span class="vt-tag">${esc(w.verb_type)}</span>` : '';
const fmtSec = s => `${s.toFixed(1)}秒`;
const fmtElapsed = sec => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2000);
}

function setTitle(text) { document.getElementById('topbar-title').textContent = text; }

// 意味の一覧（品詞タグつき）
function meaningLines(wordId) {
  return (SENSES_BY_WORD.get(wordId) || [])
    .map(s => `<div class="meaning-line">${posTag(s.pos)}${esc(s.meaning)}</div>`).join('');
}

// 例文の空欄： "(       ed)" のように、空欄の中に語尾が入っていることがある
const BLANK_RE = /\(\s{2,}([^)]*)\)/;
function sentenceHtml(eng, fillWord) {
  const m = eng.match(BLANK_RE);
  if (!m) return esc(eng);
  const before = eng.slice(0, m.index);
  const after = eng.slice(m.index + m[0].length);
  const suffix = m[1].trim();
  if (fillWord != null) {
    return `${esc(before)}<span class="fill">${esc(fillWord)}</span>${esc(suffix)}${esc(after)}`;
  }
  return `${esc(before)}<span class="blank">&nbsp;</span>${suffix ? `<span class="muted">${esc(suffix)}</span>` : ''}${esc(after)}`;
}

// ---------- 解答の判定（pygame版と同じ2段階） ----------
function normalizeStrict(text) {
  let t = String(text).normalize('NFKC').trim().toLowerCase();
  for (const d of '‐‑‒–—―−ー') t = t.split(d).join('-');
  t = t.split(/\s+/).filter(Boolean).join(' ');
  t = t.replace(/ - /g, '-').replace(/- /g, '-').replace(/ -/g, '-');
  return t;
}
function normalizeLoose(text) {
  let t = normalizeStrict(text);
  for (const ch of ['-', ' ', "'", '’', '`', '.']) t = t.split(ch).join('');
  return t;
}
function judge(input, answer) {
  if (normalizeStrict(input) === normalizeStrict(answer)) return 'correct';
  if (normalizeLoose(input) === normalizeLoose(answer)) return 'almost';
  return 'wrong';
}

// ---------- ② 誤答候補の選び方 ----------
// 意味を「、」で区切った項目
function meaningItems(m) {
  return m.split(/[、，,]/)
    .map(s => s.replace(/（[^）]*）/g, '').replace(/[～〜]/g, '').trim())
    .filter(Boolean);
}
const kanjiOf = m => new Set(m.match(/[一-鿿]/g) || []);
// 正解と紛らわしい（＝正解が2つに見える）意味かどうか
function tooSimilar(a, b) {
  if (a === b) return true;
  const ia = meaningItems(a), ib = new Set(meaningItems(b));
  if (ia.some(x => ib.has(x))) return true;
  const ka = kanjiOf(a), kb = kanjiOf(b);
  let inter = 0;
  for (const k of ka) if (kb.has(k)) inter++;
  return inter >= 2 && inter / Math.min(ka.size, kb.size) >= 0.5;
}

// 候補を「近い番号（±100）→ それ以外 → 他の品詞」の順に並べる
function orderedCandidates(target, list, keyId) {
  const near = [], far = [];
  for (const x of list) (Math.abs(keyId(x) - target.word_id) <= 100 ? near : far).push(x);
  return shuffleArr(near).concat(shuffleArr(far));
}

function buildChoiceQuestion(word, dir) {
  const senses = SENSES_BY_WORD.get(word.id);
  const sense = senses[Math.floor(Math.random() * senses.length)];
  const targetMeanings = senses.map(s => s.meaning);
  const picked = [];

  if (dir === 'en2ja') {
    // 選択肢は「意味」。同じ品詞の意味から選ぶ
    const ok = s => s.word !== word.word && targetMeanings.every(m => !tooSimilar(m, s.meaning));
    const samePos = SENSES.filter(s => s.pos === sense.pos && ok(s));
    const otherPos = SENSES.filter(s => s.pos !== sense.pos && ok(s));
    const order = orderedCandidates(sense, samePos, s => s.word_id).concat(shuffleArr(otherPos));
    for (const s of order) {
      if (picked.length >= 3) break;
      if (picked.some(p => p.word === s.word || tooSimilar(p.meaning, s.meaning))) continue;
      picked.push(s);
    }
    const options = shuffleArr([{ text: sense.meaning, correct: true }].concat(picked.map(s => ({ text: s.meaning, correct: false }))));
    return { word, sense, dir, options };
  }

  // 日 → 英：選択肢は「英単語」。その単語のどの意味も正解と紛らわしくないものだけを使う
  const wordOk = wid => {
    const w = WORD_BY_ID.get(wid);
    if (w.word === word.word) return false;
    return (SENSES_BY_WORD.get(wid) || []).every(s => !tooSimilar(s.meaning, sense.meaning));
  };
  const samePos = SENSES.filter(s => s.pos === sense.pos && wordOk(s.word_id));
  const otherPos = SENSES.filter(s => s.pos !== sense.pos && wordOk(s.word_id));
  const order = orderedCandidates(sense, samePos, s => s.word_id).concat(shuffleArr(otherPos));
  for (const s of order) {
    if (picked.length >= 3) break;
    if (picked.some(p => p.word === s.word)) continue;
    picked.push(s);
  }
  const options = shuffleArr([{ text: word.word, correct: true }].concat(picked.map(s => ({ text: s.word, correct: false }))));
  return { word, sense, dir, options };
}

// ---------- 出題する単語を集める ----------
function wordsInRange(minId, maxId) {
  return WORDS.filter(w => w.id >= minId && w.id <= maxId);
}
function poolFor(settings) {
  let list = wordsInRange(settings.minId, settings.maxId);
  if (settings.target === 'weak') list = list.filter(w => isWeak(w.id));
  if (settings.target === 'unlearned') list = list.filter(w => !store.learned[w.id]);
  return list;
}
function pickQuestions(list, num, shuffle) {
  if (shuffle) return shuffleArr(list).slice(0, num);
  return list.slice().sort((a, b) => a.id - b.id).slice(0, num);
}

// =========================================================
//  画面
// =========================================================
let screen = 'home';
let setupMode = null;   // 'write' | 'choice' | 'learn'
let session = null;     // クイズ中の状態
let learn = null;       // 学習モードの状態
let timer = { id: null, deadline: 0, limit: null };

function stopTimer() {
  if (timer.id) clearInterval(timer.id);
  timer.id = null;
}
function startTimer(limit, onTimeout) {
  stopTimer();
  timer.limit = limit;
  if (limit == null) return;
  timer.deadline = now() + limit * 1000;
  const tick = () => {
    const left = Math.max(0, timer.deadline - now());
    const bar = document.querySelector('.timer');
    if (bar) {
      bar.firstElementChild.style.width = `${(left / (limit * 1000)) * 100}%`;
      bar.classList.toggle('danger', left < 3000);
    }
    const label = document.getElementById('time-left');
    if (label) label.textContent = `${Math.ceil(left / 1000)}秒`;
    if (left <= 0) { stopTimer(); onTimeout(); }
  };
  tick();
  timer.id = setInterval(tick, 100);
}

// ---------- パスワードで単語データを開く ----------
const KEY_STORE = 'kinfre-quiz-key';   // この端末で復号に使う鍵（パスワードそのものは保存しない）
const b64ToBytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const bytesToB64 = b => btoa(String.fromCharCode(...b));
const hasEncData = () => typeof WORD_DATA_ENC !== 'undefined' && WORD_DATA_ENC && WORD_DATA_ENC.ct;
const hasPlainData = () => typeof WORD_DATA !== 'undefined' && WORD_DATA && WORD_DATA.words;

async function deriveKeyBytes(password) {
  const enc = WORD_DATA_ENC;
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: b64ToBytes(enc.salt), iterations: enc.iter }, base, 256);
  return new Uint8Array(bits);
}
async function decryptWithKey(keyBytes) {
  const enc = WORD_DATA_ENC;
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(enc.iv) }, key, b64ToBytes(enc.ct));
  return JSON.parse(new TextDecoder().decode(plain));
}
function loadSavedKey() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY_STORE));
    // データを作り直すと salt が変わるので、そのときはパスワードを入れ直す
    if (saved && saved.salt === WORD_DATA_ENC.salt && saved.key) return b64ToBytes(saved.key);
  } catch (e) { /* 無視 */ }
  return null;
}
function saveKey(keyBytes) {
  try { localStorage.setItem(KEY_STORE, JSON.stringify({ salt: WORD_DATA_ENC.salt, key: bytesToB64(keyBytes) })); } catch (e) { /* 無視 */ }
}

function renderMessage(title, html) {
  screen = 'message';
  setTitle('金フレ 英単語クイズ');
  $app.innerHTML = `<div class="card" style="margin-top:20px"><p class="section-title">${esc(title)}</p>${html}</div>`;
}

function renderUnlock(message = '') {
  screen = 'unlock';
  setTitle('金フレ 英単語クイズ');
  $app.innerHTML = `
    <div class="hero"><h1>金フレ 英単語クイズ</h1></div>
    <div class="card" style="margin-top:14px">
      <p class="section-title">パスワードを入力してください</p>
      <p class="muted" style="margin:0 0 10px">一度開けば、この端末では次から入力しなくても使えます。</p>
      <input class="answer-input" id="password" type="password" autocomplete="current-password" autocapitalize="off" spellcheck="false" enterkeyhint="go">
      <p class="warning" id="unlock-msg">${esc(message)}</p>
      <button class="btn gold block" data-act="unlock" id="unlock-btn">開く</button>
    </div>`;
  setTimeout(() => document.getElementById('password').focus(), 0);
}

async function tryUnlock() {
  const input = document.getElementById('password');
  const btn = document.getElementById('unlock-btn');
  if (!input || btn.disabled) return;
  if (!input.value) { document.getElementById('unlock-msg').textContent = 'パスワードを入力してください。'; return; }
  btn.disabled = true;
  btn.textContent = '確認中…';
  try {
    const keyBytes = await deriveKeyBytes(input.value);
    const data = await decryptWithKey(keyBytes);
    saveKey(keyBytes);
    initData(data);
    renderHome();
  } catch (e) {
    renderUnlock('パスワードが違います。');
  }
}

async function boot() {
  if (hasPlainData()) { initData(WORD_DATA); renderHome(); return; }
  if (!hasEncData()) {
    renderMessage('単語データがありません', '<p>web版フォルダで <code>python tools/build_encrypted_data.py "word_quiz_data.db のパス"</code> を実行して、暗号化した data.js を作ってください。</p>');
    return;
  }
  if (!(window.crypto && crypto.subtle)) {
    renderMessage('このブラウザでは開けません', '<p>暗号化されたデータを開くには、https のURL（GitHub Pages など）で開いてください。</p>');
    return;
  }
  const saved = loadSavedKey();
  if (saved) {
    try { initData(await decryptWithKey(saved)); renderHome(); return; } catch (e) { localStorage.removeItem(KEY_STORE); }
  }
  renderUnlock();
}

// ---------- ホーム ----------
function renderHome() {
  screen = 'home';
  session = null;
  stopTimer();
  setTitle('金フレ 英単語クイズ');
  const answered = Object.keys(store.stats).length;
  const weak = Object.keys(store.stats).filter(id => isWeak(+id)).length;
  const learned = Object.keys(store.learned).length;
  $app.innerHTML = `
    <div class="hero">
      <h1>金フレ 英単語クイズ</h1>
      <p class="muted">TOEIC L&amp;R 頻出1000語</p>
    </div>

    <div class="mode-list">
      <button class="mode-card" data-act="setup" data-mode="write">
        <span class="mode-num">1</span>
        <span><span class="mode-name">書き取り</span><br><span class="mode-desc">例文の空欄に英単語を入力する</span></span>
      </button>
      <button class="mode-card" data-act="setup" data-mode="choice">
        <span class="mode-num">2</span>
        <span><span class="mode-name">意味選択</span><br><span class="mode-desc">英単語の意味を4択で選ぶ</span></span>
      </button>
      <button class="mode-card" data-act="setup" data-mode="learn">
        <span class="mode-num">3</span>
        <span><span class="mode-name">学習</span><br><span class="mode-desc">10語ずつ一覧で覚える</span></span>
      </button>
    </div>

    <div class="card" style="margin-top:14px">
      <p class="section-title">記録</p>
      <div class="stat-grid">
        <div><div class="num">${answered}</div><div class="lbl">解いた単語</div></div>
        <div><div class="num">${weak}</div><div class="lbl">苦手な単語</div></div>
        <div><div class="num">${learned}</div><div class="lbl">覚えた単語</div></div>
      </div>
      <div class="row" style="margin-top:12px">
        <button class="btn gold small" data-act="weak-start" data-mode="write" ${weak ? '' : 'disabled'}>苦手を書き取りで復習</button>
        <button class="btn gold small" data-act="weak-start" data-mode="choice" ${weak ? '' : 'disabled'}>苦手を意味選択で復習</button>
      </div>
    </div>

    <div class="card">
      <p class="section-title">記録の引き継ぎ</p>
      <p class="muted" style="margin:0 0 10px">記録はこのブラウザの中に保存されます。PCとスマホで記録を移したいときは、書き出したファイルをもう一方で読み込んでください。</p>
      <div class="row">
        <button class="btn ghost small" data-act="export">記録を書き出す</button>
        <button class="btn ghost small" data-act="import">記録を読み込む</button>
        <span class="spacer"></span>
        <button class="btn ghost small" data-act="reset" style="color:var(--ng);border-color:var(--ng)">記録をリセット</button>
      </div>
      <input type="file" id="import-file" accept="application/json,.json" hidden>
    </div>

    ${hasEncData() && !hasPlainData() ? `
    <div class="card">
      <p class="section-title">パスワード</p>
      <p class="muted" style="margin:0 0 10px">この端末に保存した鍵を消して、次に開くときにパスワードを聞くようにします（記録は消えません）。</p>
      <button class="btn ghost small" data-act="lock">この端末でロックする</button>
    </div>` : ''}`;
  document.getElementById('import-file').addEventListener('change', importRecords);
}

function exportRecords() {
  const blob = new Blob([JSON.stringify({ app: 'kinfre-quiz', version: 1, exportedAt: new Date().toISOString(), stats: store.stats, learned: store.learned }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  const d = new Date();
  a.href = URL.createObjectURL(blob);
  a.download = `kinfre_record_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function importRecords(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (!data || data.app !== 'kinfre-quiz') throw new Error('format');
      store.stats = data.stats || {};
      store.learned = data.learned || {};
      saveStore();
      toast('記録を読み込みました');
      renderHome();
    } catch (err) {
      toast('このファイルは読み込めません');
    }
  };
  reader.readAsText(file);
}

// ---------- 設定画面 ----------
function renderSetup(mode, warning = '') {
  screen = 'setup';
  setupMode = mode;
  stopTimer();
  setTitle(`${MODE_NAMES[mode]}：設定`);
  const s = store.settings;
  const ranges = [];
  for (let start = MIN_ID; start <= MAX_ID; start += RANGE_STEP) {
    const end = Math.min(start + RANGE_STEP - 1, MAX_ID);
    const list = wordsInRange(start, end);
    const rate = list.length ? list.filter(w => isMastered(w.id)).length / list.length : 0;
    ranges.push({ start, end, rate });
  }
  const isQuiz = mode !== 'learn';
  const pool = isQuiz ? poolFor(s) : wordsInRange(s.minId, s.maxId);
  const maxNum = pool.length;
  const num = clamp(s.num, 1, Math.max(1, maxNum));

  const segHtml = (key, items, cur) => `<div class="seg">${items.map(it =>
    `<button class="${cur === it.id ? 'on' : ''}" data-act="set" data-key="${key}" data-val="${it.id}">${esc(it.label)}${it.desc ? `<span class="desc">${esc(it.desc)}</span>` : ''}</button>`).join('')}</div>`;

  $app.innerHTML = `
    <div class="card">
      <div class="setting-block">
        <p class="section-title">出題範囲</p>
        <div class="range-grid">
          ${ranges.map(r => `<button class="${s.minId === r.start && s.maxId === r.end ? 'on' : ''}" data-act="range" data-min="${r.start}" data-max="${r.end}">
            ${r.start}-${r.end}<span class="bar"><i style="width:${Math.round(r.rate * 100)}%"></i></span></button>`).join('')}
        </div>
        <div class="row" style="margin-top:10px">
          <span class="muted">自由に指定：</span>
          <div class="num-input"><input type="number" id="min-id" min="${MIN_ID}" max="${MAX_ID}" value="${s.minId}" inputmode="numeric"></div>
          <span>〜</span>
          <div class="num-input"><input type="number" id="max-id" min="${MIN_ID}" max="${MAX_ID}" value="${s.maxId}" inputmode="numeric"></div>
        </div>
        <p class="muted" style="margin:6px 0 0">緑のバーは、正解済みまたは「覚えた」単語の割合です。</p>
      </div>

      ${isQuiz ? `
      <div class="setting-block">
        <p class="section-title">${mode === 'write' ? '出題形式' : '出題の向き'}</p>
        ${mode === 'write' ? segHtml('writeType', WRITE_TYPES, s.writeType) : segHtml('choiceDir', CHOICE_DIRS, s.choiceDir)}
      </div>

      <div class="setting-block">
        <p class="section-title">出題する単語</p>
        ${segHtml('target', TARGETS, s.target)}
      </div>

      <div class="setting-block">
        <p class="section-title">問題数 <span class="muted">（この条件で最大 ${maxNum} 問）</span></p>
        <div class="num-input">
          <button data-act="num" data-delta="-5">−5</button>
          <input type="number" id="num" min="1" max="${maxNum}" value="${num}" inputmode="numeric">
          <button data-act="num" data-delta="5">+5</button>
          <button class="btn ghost small" data-act="num-all">全部</button>
        </div>
      </div>

      <div class="setting-block">
        <p class="section-title">出題順</p>
        ${segHtml('shuffle', [{ id: 'false', label: '順番通り' }, { id: 'true', label: 'シャッフル' }], String(s.shuffle))}
      </div>

      <div class="setting-block">
        <p class="section-title">1問の制限時間</p>
        ${segHtml('time', TIME_CHOICES.map(t => ({ id: String(t), label: t == null ? '無制限' : `${t}秒` })), String(s.time))}
      </div>` : ''}

      ${warning ? `<p class="warning">${esc(warning)}</p>` : ''}
    </div>
    <button class="btn gold block" data-act="start" ${isQuiz && maxNum === 0 ? 'disabled' : ''}>${isQuiz ? (maxNum === 0 ? '出題できる単語がありません' : 'スタート') : '学習をはじめる'}</button>
  `;

  const applyRangeInputs = () => {
    let a = parseInt(document.getElementById('min-id').value, 10);
    let b = parseInt(document.getElementById('max-id').value, 10);
    if (isNaN(a) || isNaN(b)) return;
    a = clamp(a, MIN_ID, MAX_ID); b = clamp(b, MIN_ID, MAX_ID);
    if (a > b) [a, b] = [b, a];
    store.settings.minId = a; store.settings.maxId = b;
    saveStore();
    renderSetup(mode);
  };
  document.getElementById('min-id').addEventListener('change', applyRangeInputs);
  document.getElementById('max-id').addEventListener('change', applyRangeInputs);
  const numEl = document.getElementById('num');
  if (numEl) numEl.addEventListener('change', () => {
    const v = parseInt(numEl.value, 10);
    store.settings.num = clamp(isNaN(v) ? 1 : v, 1, Math.max(1, maxNum));
    saveStore();
    numEl.value = store.settings.num;
  });
}

// ---------- クイズ開始 ----------
function startQuiz(mode, words, settings) {
  if (!words.length) { renderSetup(mode, '出題できる単語がありません。'); return; }
  session = {
    mode,
    settings: Object.assign({}, settings),
    items: words.map(w => mode === 'choice' ? buildChoiceQuestion(w, settings.choiceDir) : { word: w }),
    index: 0,
    score: 0,
    results: [],
    startTs: now(),
    qStartTs: 0,
    phase: 'answer',
    hint: false,
  };
  showQuestion();
}

function startFromSetup() {
  const s = store.settings;
  if (setupMode === 'learn') { startLearn(s.minId, s.maxId); return; }
  const pool = poolFor(s);
  const num = clamp(s.num, 1, pool.length);
  startQuiz(setupMode, pickQuestions(pool, num, s.shuffle), s);
}

function showQuestion() {
  session.phase = 'answer';
  session.hint = false;
  session.qStartTs = now();
  if (session.mode === 'write') renderWriteQuestion();
  else renderChoiceQuestion();
  startTimer(session.settings.time, onTimeout);
}

function quizHeader() {
  const total = session.items.length;
  return `
    <div class="quiz-head">
      <span class="pill">${session.index + 1} / ${total}</span>
      <span class="pill">正解 ${session.score}</span>
      <span class="spacer"></span>
      ${session.settings.time == null ? '<span class="muted">制限時間なし</span>' : '<span class="pill" id="time-left"></span>'}
    </div>
    ${session.settings.time == null ? '' : '<div class="timer"><i style="width:100%"></i></div>'}`;
}

// ---------- ① 書き取り ----------
function renderWriteQuestion() {
  screen = 'quiz';
  const w = session.items[session.index].word;
  const type = session.settings.writeType;
  setTitle(MODE_NAMES.write);
  let body = '';
  if (type === 'normal') {
    body = `<div class="q-jp">${esc(w.question_jp)}</div><div class="q-en">${sentenceHtml(w.question_eng)}</div>`;
  } else if (type === 'meaning') {
    body = `<div class="q-meaning">${meaningLines(w.id)}</div>`;
  } else {
    body = `<div class="q-en">${sentenceHtml(w.question_eng)}</div>`;
  }
  $app.innerHTML = `
    ${quizHeader()}
    <div class="card">${body}</div>
    <div class="card">
      <input class="answer-input" id="answer" type="text" placeholder="英単語を入力" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="done">
      <div class="hint-text" id="hint"></div>
      <div class="row" style="margin-top:12px">
        <button class="btn ghost" data-act="hint">ヒント</button>
        <span class="spacer"></span>
        <button class="btn gold" data-act="submit">解答する</button>
      </div>
    </div>`;
  const input = document.getElementById('answer');
  setTimeout(() => input.focus(), 0);
}

function showHint() {
  if (session.phase !== 'answer') return;
  const w = session.items[session.index].word.word;
  session.hint = true;
  const text = w.split('').map((ch, i) => (i === 0 || ch === ' ' || ch === '-') ? ch : '_').join(' ');
  document.getElementById('hint').textContent = `${text}　（${w.replace(/[\s-]/g, '').length}文字）`;
  const input = document.getElementById('answer');
  if (input) input.focus();
}

function submitWrite(timeout = false) {
  if (!session || session.phase !== 'answer') return;
  stopTimer();
  const item = session.items[session.index];
  const input = document.getElementById('answer');
  const raw = timeout ? '' : (input ? input.value : '');
  const verdict = timeout ? 'timeout' : judge(raw, item.word.word);
  const ok = verdict === 'correct' || verdict === 'almost';
  if (ok) session.score += 1;
  session.results.push({
    id: item.word.id, ok, verdict, hint: session.hint,
    answer: timeout ? '（時間切れ）' : (raw.trim() || '（未入力）'),
    time: (now() - session.qStartTs) / 1000,
  });
  recordResult(item.word.id, ok);
  playSound(ok ? 'correct' : 'incorrect');
  session.phase = 'feedback';
  renderWriteFeedback();
}

function renderWriteFeedback() {
  const item = session.items[session.index];
  const w = item.word;
  const r = session.results[session.results.length - 1];
  const verdictText = {
    correct: r.hint ? '正解！（ヒントあり）' : '正解！',
    almost: '正解（表記ゆれを吸収しました）',
    wrong: '不正解',
    timeout: '時間切れ',
  }[r.verdict];
  $app.innerHTML = `
    ${quizHeader()}
    <div class="feedback ${r.ok ? 'ok' : 'ng'}">
      <div class="verdict">${r.ok ? '✓' : '✗'} ${verdictText}</div>
      <div class="answer-word">${esc(w.word)} ${speakBtn(w.word)} ${vtTag(w)}</div>
      ${r.ok ? '' : `<div class="muted">あなたの解答：${esc(r.answer)}</div>`}
      <div class="q-jp" style="margin-top:8px">${esc(w.question_jp)}</div>
      <div class="q-en">${sentenceHtml(w.question_eng, w.word)}</div>
      <div style="margin-top:6px">${meaningLines(w.id)}</div>
    </div>
    ${r.ok ? '' : `
    <div class="card">
      <input class="answer-input" id="retype" type="text" placeholder="打ち直し（任意）：${esc(w.word)}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="next">
      <div class="muted" id="retype-msg" style="margin-top:4px">正しい綴りを打つと練習になります（Enterで次へ）</div>
    </div>`}
    ${nextBar()}`;
  const retype = document.getElementById('retype');
  if (retype) {
    retype.addEventListener('input', () => {
      const good = judge(retype.value, w.word) !== 'wrong';
      document.getElementById('retype-msg').textContent = good ? '✓ 正しい綴りです' : '正しい綴りを打つと練習になります（Enterで次へ）';
      retype.style.borderColor = good ? 'var(--ok)' : '';
    });
    setTimeout(() => retype.focus(), 0);
  } else {
    setTimeout(() => document.getElementById('next-btn').focus(), 0);
  }
}

// ---------- ② 意味選択 ----------
function renderChoiceQuestion() {
  screen = 'quiz';
  setTitle(MODE_NAMES.choice);
  const q = session.items[session.index];
  const isEn = q.dir === 'en2ja';
  const prompt = isEn
    ? `<div class="big-word">${esc(q.word.word)} ${speakBtn(q.word.word)}</div><div style="margin-top:6px">${posTag(q.sense.pos)}<span class="muted">の意味は？</span></div>`
    : `<div class="q-meaning">${posTag(q.sense.pos)}${esc(q.sense.meaning)}</div><div class="muted" style="margin-top:6px">この意味の英単語は？</div>`;
  $app.innerHTML = `
    ${quizHeader()}
    <div class="card" id="prompt-card">${prompt}</div>
    <div class="choices">
      ${q.options.map((o, i) => `<button class="choice ${isEn ? '' : 'en'}" data-act="choose" data-idx="${i}"><span class="key">${i + 1}</span><span class="text">${esc(o.text)}</span><span class="mark"></span></button>`).join('')}
    </div>
    <div id="choice-feedback"></div>`;
}

// 答えたあとの「次へ」ボタン（画面の下に固定して、スクロールしなくても押せるようにする）
function nextBar() {
  return `<div class="next-bar"><button class="btn gold block" data-act="next" id="next-btn">${session.index + 1 < session.items.length ? '次の問題へ' : '結果を見る'}（Enter）</button></div>`;
}

function choose(idx, timeout = false) {
  if (!session || session.phase !== 'answer') return;
  stopTimer();
  const q = session.items[session.index];
  const picked = timeout ? null : q.options[idx];
  const ok = !!(picked && picked.correct);
  if (ok) session.score += 1;
  session.results.push({
    id: q.word.id, ok, verdict: timeout ? 'timeout' : (ok ? 'correct' : 'wrong'),
    answer: timeout ? '（時間切れ）' : picked.text,
    time: (now() - session.qStartTs) / 1000,
  });
  recordResult(q.word.id, ok);
  playSound(ok ? 'correct' : 'incorrect');
  session.phase = 'feedback';

  // 色だけに頼らず、文字の印でも正解・不正解がわかるようにする（ハイコントラスト表示対策）
  document.querySelectorAll('.choice').forEach((el, i) => {
    el.disabled = true;
    const mark = el.querySelector('.mark');
    if (q.options[i].correct) { el.classList.add('correct'); mark.textContent = '✓ 正解'; }
    else if (i === idx && !timeout) { el.classList.add('wrong'); mark.textContent = '✗ あなたの解答'; }
  });
  // 問題を出していた場所を、そのまま答えの表示に置き換える（縦に長くならないように）
  const w = q.word;
  const card = document.getElementById('prompt-card');
  card.className = `feedback ${ok ? 'ok' : 'ng'}`;
  card.innerHTML = `
    <div class="verdict">${timeout ? '時間切れ' : ok ? '正解！' : '不正解'}</div>
    <div class="answer-word">${esc(w.word)} ${speakBtn(w.word)} ${vtTag(w)}</div>
    <div style="margin-top:4px">${meaningLines(w.id)}</div>
    <details class="example-toggle">
      <summary>例文を見る</summary>
      <div class="example">
        <div>${esc(w.question_jp)}</div>
        <div class="en">${sentenceHtml(w.question_eng, w.word)}</div>
      </div>
    </details>`;
  document.getElementById('choice-feedback').innerHTML = nextBar();
  setTimeout(() => {
    window.scrollTo(0, 0);
    document.getElementById('next-btn').focus({ preventScroll: true });
  }, 0);
}

function onTimeout() {
  if (!session || session.phase !== 'answer') return;
  if (session.mode === 'write') submitWrite(true);
  else choose(-1, true);
}

function nextQuestion() {
  if (!session || session.phase !== 'feedback') return;
  if (session.index + 1 < session.items.length) {
    session.index += 1;
    showQuestion();
  } else {
    renderResult();
  }
}

// ---------- 結果 ----------
function renderResult() {
  screen = 'result';
  stopTimer();
  playSound('result');
  const s = session;
  s.phase = 'done';
  setTitle(`${MODE_NAMES[s.mode]}：結果`);
  const total = s.items.length;
  const elapsed = (now() - s.startTs) / 1000;
  const avg = s.results.length ? s.results.reduce((a, r) => a + r.time, 0) / s.results.length : 0;
  const wrongs = s.results.filter(r => !r.ok);
  const almost = s.results.filter(r => r.verdict === 'almost').length;
  const hinted = s.results.filter(r => r.ok && r.hint).length;
  $app.innerHTML = `
    <div class="card">
      <div class="score-big">${s.score}<small> / ${total} 問</small></div>
      <p class="muted" style="text-align:center;margin:4px 0 12px">正答率 ${Math.round((s.score / total) * 100)}%</p>
      <dl class="kv">
        <dt>かかった時間</dt><dd>${fmtElapsed(elapsed)}</dd>
        <dt>1問の平均</dt><dd>${fmtSec(avg)}</dd>
        ${s.mode === 'write' ? `<dt>表記ゆれで正解</dt><dd>${almost}問</dd><dt>ヒントを使って正解</dt><dd>${hinted}問</dd>` : ''}
        <dt>時間切れ</dt><dd>${s.results.filter(r => r.verdict === 'timeout').length}問</dd>
      </dl>
    </div>

    ${wrongs.length ? `
    <div class="card">
      <p class="section-title">間違えた単語（${wrongs.length}語）</p>
      ${wrongs.map(r => {
        const w = WORD_BY_ID.get(r.id);
        return `<div class="wrong-item">
          <div><span class="muted">No.${w.id}</span> <span class="w">${esc(w.word)}</span> ${speakBtn(w.word)}</div>
          <div>${meaningLines(w.id)}</div>
          <div class="your">あなたの解答：${esc(r.answer)}</div>
        </div>`;
      }).join('')}
    </div>` : '<div class="card" style="text-align:center;font-weight:700;color:var(--ok)">全問正解です！</div>'}

    <div class="row">
      ${wrongs.length ? '<button class="btn gold" data-act="retry-wrong">間違えた単語をもう一度</button>' : ''}
      <button class="btn ghost" data-act="retry-same">同じ設定でもう一度</button>
      <span class="spacer"></span>
      <button class="btn" data-act="home">ホームへ</button>
    </div>`;
}

// ---------- ③ 学習 ----------
function startLearn(minId, maxId, page = 0) {
  const words = wordsInRange(minId, maxId);
  if (!words.length) { renderSetup('learn', 'この範囲には単語がありません。'); return; }
  learn = {
    minId, maxId, words, page,
    hideMeaning: learn ? learn.hideMeaning : false,
    hideWord: learn ? learn.hideWord : false,
    revealed: new Set(),
    openEx: new Set(),
  };
  renderLearn();
}

function renderLearn(keepScroll = false) {
  screen = 'learn';
  stopTimer();
  const L = learn;
  const pages = Math.ceil(L.words.length / LEARN_PAGE_SIZE);
  L.page = clamp(L.page, 0, pages - 1);
  const list = L.words.slice(L.page * LEARN_PAGE_SIZE, (L.page + 1) * LEARN_PAGE_SIZE);
  setTitle(`${MODE_NAMES.learn}：${L.minId}-${L.maxId}`);
  const y = window.scrollY;

  const item = w => {
    const st = store.stats[w.id];
    const learned = !!store.learned[w.id];
    const shown = L.revealed.has(w.id);
    const cover = (html, kind) => `<span class="hidden-cover" data-act="reveal" data-id="${w.id}" data-kind="${kind}">${html}</span>`;
    const wordHtml = `<span class="word">${esc(w.word)}</span>`;
    const meanings = meaningLines(w.id);
    return `
      <div class="card learn-item ${learned ? 'is-learned' : ''}">
        <div class="head">
          <span class="id">No.${w.id}</span>
          ${L.hideWord && !shown ? cover('&nbsp;', 'word') : wordHtml}
          ${speakBtn(w.word)}
          ${vtTag(w)}
          <span class="spacer"></span>
          ${st ? `<span class="mini-stat ${st.miss ? 'bad' : ''}">○${st.c} ×${st.w}</span>` : ''}
          <label class="learn-check"><input type="checkbox" data-act="learned" data-id="${w.id}" ${learned ? 'checked' : ''}>覚えた</label>
        </div>
        <div class="meanings">${L.hideMeaning && !shown ? cover('&nbsp;', 'meaning') : meanings}</div>
        <button class="link-btn" data-act="example" data-id="${w.id}">${L.openEx.has(w.id) ? '例文を閉じる' : '例文を見る'}</button>
        ${L.openEx.has(w.id) ? `<div class="example"><div>${esc(w.question_jp)}</div><div class="en">${sentenceHtml(w.question_eng, w.word)}</div></div>` : ''}
      </div>`;
  };

  $app.innerHTML = `
    <div class="learn-tools">
      <div class="row">
        <div class="seg" style="flex:1">
          <button class="${L.hideMeaning ? 'on' : ''}" data-act="toggle-hide" data-key="hideMeaning">意味を隠す</button>
          <button class="${L.hideWord ? 'on' : ''}" data-act="toggle-hide" data-key="hideWord">英単語を隠す</button>
        </div>
      </div>
    </div>
    ${list.map(item).join('')}
    <div class="row" style="margin:6px 0 14px">
      <button class="btn ghost" data-act="page" data-delta="-1" ${L.page === 0 ? 'disabled' : ''}>← 前の10語</button>
      <span class="spacer" style="text-align:center;font-weight:700">${L.page + 1} / ${pages}</span>
      <button class="btn ghost" data-act="page" data-delta="1" ${L.page >= pages - 1 ? 'disabled' : ''}>次の10語 →</button>
    </div>
    <div class="card">
      <p class="section-title">このページの${list.length}語でテスト</p>
      <div class="row">
        <button class="btn gold" data-act="learn-test" data-mode="write">書き取り</button>
        <button class="btn gold" data-act="learn-test" data-mode="choice">意味選択</button>
      </div>
      <p class="muted" style="margin:8px 0 0">出題形式・制限時間などは、各モードの設定画面で選んだものを使います。</p>
    </div>`;
  if (keepScroll) window.scrollTo(0, y);
  else window.scrollTo(0, 0);
}

// =========================================================
//  操作の受け付け
// =========================================================
const actions = {
  setup: el => { renderSetup(el.dataset.mode); window.scrollTo(0, 0); },
  range: el => {
    store.settings.minId = +el.dataset.min;
    store.settings.maxId = +el.dataset.max;
    saveStore();
    renderSetup(setupMode);
  },
  set: el => {
    const key = el.dataset.key;
    let val = el.dataset.val;
    if (key === 'shuffle') val = val === 'true';
    if (key === 'time') val = val === 'null' ? null : +val;
    store.settings[key] = val;
    saveStore();
    const y = window.scrollY;
    renderSetup(setupMode);
    window.scrollTo(0, y);
  },
  num: el => {
    const max = Math.max(1, +document.getElementById('num').max);
    store.settings.num = clamp((+document.getElementById('num').value || 0) + +el.dataset.delta, 1, max);
    saveStore();
    document.getElementById('num').value = store.settings.num;
  },
  'num-all': () => {
    const max = Math.max(1, +document.getElementById('num').max);
    store.settings.num = max;
    saveStore();
    document.getElementById('num').value = max;
  },
  start: () => startFromSetup(),
  submit: () => submitWrite(false),
  hint: () => showHint(),
  choose: el => choose(+el.dataset.idx),
  next: () => nextQuestion(),
  speak: el => speak(el.dataset.text),
  home: () => renderHome(),
  'retry-wrong': () => {
    const ids = session.results.filter(r => !r.ok).map(r => r.id);
    startQuiz(session.mode, ids.map(id => WORD_BY_ID.get(id)), session.settings);
  },
  'retry-same': () => {
    const s = session.settings;
    const prev = session.items.map(it => it.word);
    // 同じ単語で解き直す（シャッフル設定なら順番を入れ替える。意味選択の選択肢は作り直す）
    startQuiz(session.mode, s.shuffle ? shuffleArr(prev) : prev, s);
  },
  'weak-start': el => {
    const words = WORDS.filter(w => isWeak(w.id));
    const s = Object.assign({}, store.settings, { shuffle: true });
    startQuiz(el.dataset.mode, shuffleArr(words), s);
  },
  export: () => exportRecords(),
  import: () => document.getElementById('import-file').click(),
  reset: () => {
    if (!window.confirm('正誤の記録と「覚えた」の印をすべて消します。よろしいですか？')) return;
    store.stats = {};
    store.learned = {};
    saveStore();
    toast('記録をリセットしました');
    renderHome();
  },
  unlock: () => tryUnlock(),
  lock: () => {
    try { localStorage.removeItem(KEY_STORE); } catch (e) { /* 無視 */ }
    location.reload();
  },
  reveal: el => { learn.revealed.add(+el.dataset.id); renderLearn(true); },
  example: el => {
    const id = +el.dataset.id;
    if (learn.openEx.has(id)) learn.openEx.delete(id); else learn.openEx.add(id);
    renderLearn(true);
  },
  'toggle-hide': el => {
    const key = el.dataset.key;
    learn[key] = !learn[key];
    learn.revealed.clear();
    renderLearn(true);
  },
  page: el => { learn.page += +el.dataset.delta; learn.revealed.clear(); learn.openEx.clear(); renderLearn(); },
  'learn-test': el => {
    const list = learn.words.slice(learn.page * LEARN_PAGE_SIZE, (learn.page + 1) * LEARN_PAGE_SIZE);
    const s = store.settings;
    startQuiz(el.dataset.mode, s.shuffle ? shuffleArr(list) : list, s);
  },
};

$app.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.tagName === 'INPUT') return;
  const fn = actions[el.dataset.act];
  if (fn) { e.preventDefault(); fn(el); }
});

$app.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset && el.dataset.act === 'learned') {
    const id = +el.dataset.id;
    if (el.checked) store.learned[id] = true; else delete store.learned[id];
    saveStore();
    el.closest('.learn-item').classList.toggle('is-learned', el.checked);
  }
});

document.addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return;   // 日本語入力の変換中は無視
  if (screen === 'unlock') {
    if (e.key === 'Enter') { e.preventDefault(); tryUnlock(); }
    return;
  }
  if (screen === 'quiz' && session) {
    if (session.phase === 'answer') {
      if (session.mode === 'write' && e.key === 'Enter') { e.preventDefault(); submitWrite(false); }
      if (session.mode === 'choice' && /^[1-4]$/.test(e.key)) { e.preventDefault(); choose(+e.key - 1); }
    } else if (session.phase === 'feedback' && e.key === 'Enter' && !e.repeat) {
      e.preventDefault();
      nextQuestion();
    }
  } else if (screen === 'learn') {
    if (e.target.tagName === 'INPUT') return;
    if (e.key === 'ArrowLeft') actions.page({ dataset: { delta: -1 } });
    if (e.key === 'ArrowRight') actions.page({ dataset: { delta: 1 } });
  }
});

// ヘッダーのボタン
document.getElementById('btn-home').addEventListener('click', () => {
  if (!WORDS.length) return;   // まだパスワードで開いていない
  if (screen === 'quiz' && session && session.phase !== 'done') {
    if (!window.confirm('クイズを中断してホームに戻りますか？')) return;
  }
  renderHome();
  window.scrollTo(0, 0);
});
const soundBtn = document.getElementById('btn-sound');
function updateSoundBtn() {
  soundBtn.classList.toggle('off', !store.sound);
  soundBtn.textContent = store.sound ? '🔔' : '🔕';
}
soundBtn.addEventListener('click', () => {
  store.sound = !store.sound;
  saveStore();
  updateSoundBtn();
});
updateSoundBtn();

// オフライン対応（http/https で開いたときだけ）
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

boot();
