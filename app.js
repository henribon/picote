'use strict';
// Interface do Picote. A mesma página serve de popup (mode=popup),
// de gravador/editor por cima da página (mode=dock) e de aba cheia (mode=tab).

const P = new URLSearchParams(location.search);
const MODE = P.get('mode') || 'tab';
// aba livre: o mesmo gravador, numa janela flutuante (Document Picture-in-Picture) que fica por cima
const FLOAT = MODE === 'dock' && P.get('float') === '1';
const D = PicoteDSP;
const DB = PicoteDB;
const HAS_EXT = typeof chrome !== 'undefined' && !!chrome.runtime?.id;
const MAX_SLICES = 64;
const MAX_STEM_SEC = 300;

const DEFAULTS = {
  format: 'wav',
  rate: 44100,
  bits: 16,
  kbps: 320,
  channels: 'stereo',
  folder: 'Picote',
  autoTrim: true,
  openEditor: true,
  simple: false,
};

const STEM_NAMES = { vocals: 'Vozes', drums: 'Bateria', bass: 'Baixo', other: 'Outros' };

const S = {
  settings: { ...DEFAULTS },
  tabId: Number(P.get('tabId')) || null,
  view: 'rec', // rec | ouvir | edit | lib | set
  prevView: 'rec',
  panel: 'corte', // corte | picote | pitch | mixer | stems
  chopMode: 'ataques',
  sens: 0.5,
  parts: 8,
  rec: { recording: false, elapsed: 0, peaks: [], bpm: null, key: null, camelot: null, peak: 0, site: '' },
  take: null,
  chs: null,
  sr: 48000,
  mono: null,
  sel: -1,
  cursor: 0,
  vw: null, // trecho visível [início, fim] em segundos quando há zoom; null = gravação inteira
  stems: null,
  stemMix: null,
  sep: null,
  hist: [],
  redo: [],
  libQuery: '',
  libSort: 'new',
  libConfirm: null,
  isolated: false,
  // escuta do tom e BPM (Ouvidinho)
  listen: { capturing: false, listening: false, recording: false, tabId: null, site: '', title: '', result: null, error: '', bpmMul: 1 },
};

// ---------- utilidades ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function fmtTime(sec) {
  if (!isFinite(sec)) sec = 0;
  const neg = sec < 0;
  sec = Math.abs(sec);
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return (neg ? '-' : '') + m + ':' + s.toFixed(2).padStart(5, '0');
}
function fmtShort(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
}
function parseTime(str) {
  const t = String(str).trim().replace(',', '.');
  if (!t) return NaN;
  const parts = t.split(':');
  if (parts.length === 1) return parseFloat(parts[0]);
  return parseInt(parts[0], 10) * 60 + parseFloat(parts[1]);
}
function age(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'agora';
  if (s < 3600) return Math.floor(s / 60) + ' min';
  if (s < 86400) return Math.floor(s / 3600) + ' h';
  return Math.floor(s / 86400) + ' d';
}
function safeName(s, fb = 'Picote') {
  const t = String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 80);
  return t || fb;
}
const dbFmt = (db) => (db <= -47.9 ? '-∞' : (db > 0 ? '+' : '') + db.toFixed(1)) + ' dB';
const rateStr = (r) => (r % 1000 ? (r / 1000).toFixed(1) : r / 1000) + ' kHz';

async function send(msg) {
  if (!HAS_EXT) return { ok: false, error: 'Sem extensão' };
  try {
    return (await chrome.runtime.sendMessage(msg)) || { ok: false };
  } catch (err) {
    return { ok: false, error: err?.message };
  }
}

let toastTimer = null;
function toast(msg, err = false) {
  let el = $('.toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.toggle('err', !!err);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 4000);
}
function setStatus(text, cls = '') {
  const el = $('#status');
  if (!el) return;
  el.textContent = text;
  el.className = 'status ' + cls;
}
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

// ---------- ícones ----------
const svg = (d, extra = '') => `<svg class="i" viewBox="0 0 16 16" aria-hidden="true">${extra}<path d="${d}"/></svg>`;
const I = {
  play: svg('M4 2.5v11l9-5.5z'),
  stop: svg('M3.5 3.5h9v9h-9z'),
  rec: `<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5"/></svg>`,
  loop: svg('M3 6a3 3 0 0 1 3-3h6V1l3 3-3 3V5H6a1 1 0 0 0-1 1v1H3zm10 3v1a3 3 0 0 1-3 3H4v2l-3-3 3-3v2h6a1 1 0 0 0 1-1V9z'),
  lib: svg('M1 2.5h5l1.5 1.5H15v9.5H1zm1.5 3v6.5h11V5.5z'),
  gear: svg('M2 3.5h6V5H2zm8-1h1.5v4H10zm3 1h1V5h-1zM2 11h2v1.5H2zm3.5-1H7v4H5.5zm3 1H14v1.5H8.5z'),
  min: svg('M3 7.25h10v1.5H3z'),
  close: svg('M3.5 2.4 8 6.9l4.5-4.5 1.1 1.1L9.1 8l4.5 4.5-1.1 1.1L8 9.1l-4.5 4.5-1.1-1.1L6.9 8 2.4 3.5z'),
  save: svg('M7.25 1h1.5v7.4l2.7-2.7 1.06 1.06L8 11.3 3.5 6.76l1.06-1.06 2.7 2.7zM2 13h12v1.5H2z'),
  grip: svg('M5 3h2v2H5zm4 0h2v2H9zM5 7h2v2H5zm4 0h2v2H9zm-4 4h2v2H5zm4 0h2v2H9z'),
  undo: svg('M6 2.5 1.5 6.25 6 10V7.5h4a2.25 2.25 0 0 1 0 4.5H7v1.5h3a3.75 3.75 0 0 0 0-7.5H6z'),
  zoom: svg('M7 1.5a5 5 0 1 0 3.1 8.9l3.6 3.6 1.06-1.06-3.6-3.6A5 5 0 0 0 7 1.5zM7 3a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z'),
  trash: svg('M5.5 1.5h5V3H14v1.5H2V3h3.5zM3.5 5.5h9l-.7 9h-7.6z'),
  float: svg('M2 2h7v1.5H3.5v9h9V10H14v4H2zm8.5 0H14v3.5h-1.5V4.56L8.03 9.03 6.97 7.97 11.44 3.5H10.5z'),
  unfloat: svg('M2 2h7v1.5H3.5v9h9V10H14v4H2zm4.5 3.5h3V7H9.06l4.47 4.47-1.06 1.06L8 8.06V9.5H6.5z'),
  ear: svg('M8 1.5a5 5 0 0 0-5 5h1.5a3.5 3.5 0 1 1 7 0c0 1.4-.7 2.1-1.4 2.8-.7.7-1.6 1.5-1.6 3.2a1.5 1.5 0 0 1-3 0H4a3 3 0 0 0 6 0c0-1 .5-1.5 1.2-2.2.8-.8 1.8-1.8 1.8-3.8a5 5 0 0 0-5-5zm0 3a2 2 0 0 0-2 2h1.5a.5.5 0 0 1 1 0c0 .4-.2.6-.5.9-.4.3-.8.8-.8 1.6H8.7c0-.3.1-.4.5-.7.4-.4.8-1 .8-1.8a2 2 0 0 0-2-2z'),
};

// ---------- ajustes ----------
async function loadSettings() {
  try {
    if (HAS_EXT) {
      const { picoteSettings } = await chrome.storage.local.get('picoteSettings');
      S.settings = { ...DEFAULTS, ...(picoteSettings || {}) };
    } else {
      S.settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('picoteSettings') || '{}') };
    }
  } catch {}
}
async function saveSettings() {
  try {
    if (HAS_EXT) await chrome.storage.local.set({ picoteSettings: S.settings });
    else localStorage.setItem('picoteSettings', JSON.stringify(S.settings));
  } catch {}
}

// ---------- áudio ----------
let AC = null;
let analyser = null;
let player = null;
let rafId = 0;
const meterLevel = {};

function ac() {
  if (!AC) {
    AC = new AudioContext({ latencyHint: 'interactive' });
    analyser = AC.createAnalyser();
    analyser.fftSize = 1024;
    analyser.connect(AC.destination);
  }
  if (AC.state === 'suspended') AC.resume();
  return AC;
}
function toBuffer(chs, sr) {
  const b = ac().createBuffer(chs.length, Math.max(1, chs[0].length), sr);
  chs.forEach((c, i) => b.copyToChannel(c, i));
  return b;
}

// segs: [{outStart, outDur, inStart, inEnd, reverse}] liga o tempo tocado ao tempo da gravação
function play(chs, sr, { loop = false, segs = null, tag = '', meters = [] } = {}) {
  stop(false);
  const ctx = ac();
  const src = ctx.createBufferSource();
  src.buffer = toBuffer(chs, sr);
  src.loop = loop;
  src.connect(analyser);
  const t0 = ctx.currentTime + 0.01;
  src.start(t0);
  const dur = chs[0].length / sr;
  player = { src, t0, dur, loop, segs, tag, meters };
  src.onended = () => {
    if (player?.src !== src) return;
    player = null;
    clearMeters();
    updatePlayUi();
    drawWave();
  };
  updatePlayUi();
  tick();
}
function stop(redraw = true) {
  if (player) {
    const p = player;
    player = null;
    try {
      p.src.onended = null;
      p.src.stop();
    } catch {}
  }
  cancelAnimationFrame(rafId);
  clearMeters();
  if (redraw) {
    updatePlayUi();
    drawWave();
  }
}
function playheadTime() {
  if (!player || !player.segs) return null;
  let e = ac().currentTime - player.t0;
  if (e < 0) e = 0;
  if (player.loop) e %= player.dur;
  for (const s of player.segs) {
    if (e >= s.outStart && e < s.outStart + s.outDur) {
      const f = (e - s.outStart) / s.outDur;
      return s.reverse ? s.inEnd - f * (s.inEnd - s.inStart) : s.inStart + f * (s.inEnd - s.inStart);
    }
  }
  return null;
}
const tdBuf = new Float32Array(1024);
function tick() {
  cancelAnimationFrame(rafId);
  const loop = () => {
    if (!player) return;
    const ph = playheadTime();
    // com zoom, a tela vira a página quando a cabeça de leitura sai dela
    if (ph !== null && S.vw && (ph > S.vw[1] || ph < S.vw[0])) {
      const span = S.vw[1] - S.vw[0];
      S.vw = [D.clamp(ph - span * 0.05, 0, S.take.duration - span), 0];
      S.vw[1] = S.vw[0] + span;
      drawRuler();
    }
    drawWave();
    if (ph !== null) setLcdTime(ph);
    drawOverviewStrip();
    drawSimpleWave();
    analyser.getFloatTimeDomainData(tdBuf);
    let pk = 0;
    for (let i = 0; i < tdBuf.length; i++) {
      const a = Math.abs(tdBuf[i]);
      if (a > pk) pk = a;
    }
    const db = pk > 0 ? 20 * Math.log10(pk) : -60;
    for (const m of player.meters) {
      meterLevel[m] = Math.max(db, (meterLevel[m] ?? -60) - 1.2);
      const el = $(`.meter[data-meter="${m}"] i`);
      if (el) el.style.height = meterT(meterLevel[m]) * 100 + '%';
    }
    rafId = requestAnimationFrame(loop);
  };
  rafId = requestAnimationFrame(loop);
}
function clearMeters() {
  for (const k of Object.keys(meterLevel)) delete meterLevel[k];
  $$('.meter i').forEach((i) => (i.style.height = '0'));
}
function updatePlayUi() {
  const playing = !!player;
  $('#tPlay')?.classList.toggle('on', playing && player.tag === 'all');
  $$('.pad').forEach((p) => p.classList.toggle('playing', playing && player.tag === 'slice' + p.dataset.i));
  $$('[data-play]').forEach((b) => b.classList.toggle('on', playing && player.tag === b.dataset.play));
  const sp = $('#smpPlay');
  if (sp) sp.innerHTML = playing ? I.stop + ' Parar' : I.play + ' Tocar';
  drawSimpleWave();
}

// ---------- gravação aberta: fatias, efeitos, render ----------
function regions() {
  return D.sliceRegions(S.take.trim, S.take.cuts);
}
function fxAt(i) {
  if (!S.take.sliceFx[i]) S.take.sliceFx[i] = D.defaultFx();
  return S.take.sliceFx[i];
}
// depois de mudar cortes/trecho, cada fatia nova herda o efeito da antiga que continha o seu meio
function remapFx(oldRegs, oldFx) {
  const nr = regions();
  S.take.sliceFx = nr.map((r) => {
    const mid = (r.start + r.end) / 2;
    const j = oldRegs.findIndex((o) => mid >= o.start && mid < o.end);
    return j >= 0 && oldFx[j] ? { ...oldFx[j] } : D.defaultFx();
  });
  if (S.sel >= nr.length) S.sel = nr.length - 1;
}
function withRemap(fn) {
  const oldRegs = regions();
  const oldFx = S.take.sliceFx.slice();
  fn();
  S.take.cuts = S.take.cuts.filter((c) => c > S.take.trim.start + 1e-3 && c < S.take.trim.end - 1e-3).sort((a, b) => a - b);
  remapFx(oldRegs, oldFx);
}

const renderCache = new Map();
function cached(key, fn) {
  if (renderCache.has(key)) return renderCache.get(key);
  const v = fn();
  renderCache.set(key, v);
  if (renderCache.size > 12) renderCache.delete(renderCache.keys().next().value);
  return v;
}
function segFor(r, fx, outStart) {
  const speed = fx?.speed || 1;
  return { outStart, outDur: (r.end - r.start) / speed, inStart: r.start, inEnd: r.end, reverse: !!fx?.reverse };
}
function scaleSegs(segs, fx, total) {
  const sp = fx.speed || 1;
  let out = segs.map((s) => ({ ...s, outStart: s.outStart / sp, outDur: s.outDur / sp }));
  if (fx.reverse) out = out.map((s) => ({ ...s, outStart: total - s.outStart - s.outDur, reverse: !s.reverse }));
  return out;
}
// o BPM que o eco segue: o da gravação, com a velocidade (repitch) do efeito
function fxBpm(fx) {
  const b = S.take.bpm;
  return b ? b * (fx?.speed || 1) : null;
}
function renderSlice(i, withGlobal = true) {
  const r = regions()[i];
  if (!r) return null;
  const fx = fxAt(i);
  const key = JSON.stringify(['s', S.take.id, r, fx, withGlobal ? S.take.fx : 0, S.take.bpm]);
  return cached(key, () => {
    let chs = D.region(S.chs, S.sr, r.start, r.end);
    // a fatia sozinha leva a cauda do eco e do reverb inteira
    if (!D.isNeutral({ ...fx, mute: false })) chs = D.applyFx(chs, S.sr, fx, { bpm: fxBpm(fx), tail: 'extend' });
    let segs = [segFor(r, fx, 0)];
    if (withGlobal && !D.isNeutral(S.take.fx)) {
      const base = chs[0].length - (chs.tail || 0);
      chs = D.applyFx(chs, S.sr, S.take.fx, { bpm: fxBpm(S.take.fx), tail: 'extend' });
      const sp = S.take.fx.speed || 1;
      segs = scaleSegs(segs, S.take.fx, base / sp / S.sr);
    }
    return { chs, segs };
  });
}
// Gravação inteira: cada fatia com o seu efeito (fatia muda vira silêncio), depois o Master.
// A cauda do eco/reverb de uma fatia soa por cima das seguintes; com loop, a do fim volta no começo.
function renderWhole() {
  const t = S.take;
  const regs = regions();
  const key = JSON.stringify(['w', t.id, t.trim, t.cuts, t.sliceFx, t.fx, t.bpm, !!t.loop]);
  return cached(key, () => {
    const parts = [];
    const segs = [];
    let out = 0;
    let off = 0;
    regs.forEach((r, i) => {
      const fx = fxAt(i);
      let c = D.region(S.chs, S.sr, r.start, r.end);
      if (!D.isNeutral({ ...fx, mute: false })) c = D.applyFx(c, S.sr, fx, { bpm: fxBpm(fx), tail: 'extend' });
      if (fx.mute) c = c.map((x) => new Float32Array(x.length));
      const base = c[0].length - (c.tail || 0);
      parts.push({ c, off });
      segs.push(segFor(r, fx, out));
      off += base;
      out += base / S.sr;
    });
    const n = Math.max(1, off);
    const end = parts.reduce((a, p) => Math.max(a, p.off + p.c[0].length), n);
    const len = t.loop ? n : end;
    let chs = S.chs.map(() => new Float32Array(len));
    for (const p of parts) {
      chs.forEach((c, k) => {
        const src = p.c[k];
        if (p.off + src.length <= len) {
          c.set(src, p.off);
          return;
        }
        for (let j = 0; j < src.length; j++) c[(p.off + j) % len] += src[j];
      });
    }
    let sg = segs;
    if (!D.isNeutral(t.fx)) {
      chs = D.applyFx(chs, S.sr, t.fx, { bpm: fxBpm(t.fx), tail: t.loop ? 'wrap' : 'extend' });
      sg = scaleSegs(segs, t.fx, n / (t.fx.speed || 1) / S.sr);
    }
    return { chs, segs: sg };
  });
}

function playAll() {
  if (!S.take || S.rec.recording) return;
  if (player && player.tag === 'all') return stop();
  const { chs, segs } = renderWhole();
  play(chs, S.sr, { loop: S.take.loop, segs, tag: 'all', meters: ['m'] });
}
function playSlice(i) {
  if (!regions()[i]) return;
  S.sel = i;
  const { chs, segs } = renderSlice(i);
  play(chs, S.sr, { segs, tag: 'slice' + i, loop: S.take.loop && S.panel === 'mixer', meters: [String(i), 'm'] });
  markSel();
}
// depois de mexer num parâmetro, toca de novo o que estava tocando
function restartPlayer() {
  if (!player) return;
  const tag = player.tag;
  if (tag === 'all') {
    stop(false);
    playAll();
  } else if (tag.startsWith('slice')) playSlice(+tag.slice(5));
}

// ---------- histórico ----------
function snap() {
  const t = S.take;
  return JSON.stringify({ trim: t.trim, cuts: t.cuts, sliceFx: t.sliceFx, fx: t.fx, loop: t.loop, name: t.name, bpm: t.bpm });
}
function pushHist() {
  if (!S.take) return;
  S.hist.push(snap());
  if (S.hist.length > 100) S.hist.shift();
  S.redo = [];
}
function undo(redo = false) {
  const from = redo ? S.redo : S.hist;
  const to = redo ? S.hist : S.redo;
  if (!from.length || !S.take) return;
  to.push(snap());
  Object.assign(S.take, JSON.parse(from.pop()));
  stop(false);
  saveTakeSoon();
  renderEdit();
  toast(redo ? 'Refeito' : 'Desfeito');
}

let saveTimer = null;
function saveTakeNow(t = S.take) {
  clearTimeout(saveTimer);
  if (!t) return Promise.resolve();
  return DB.updateTake(t.id, { name: t.name, trim: t.trim, cuts: t.cuts, sliceFx: t.sliceFx, fx: t.fx, loop: t.loop, bpm: t.bpm }).catch(() => {});
}
function saveTakeSoon() {
  clearTimeout(saveTimer);
  const t = S.take;
  if (!t) return;
  saveTimer = setTimeout(() => saveTakeNow(t), 300);
}

// ---------- abrir gravação ----------
function normalizeTake(take) {
  take.cuts = Array.isArray(take.cuts) ? take.cuts : [];
  take.fx = { ...D.defaultFx(), ...(take.fx || {}) };
  const n = D.sliceRegions(take.trim, take.cuts).length;
  if (!Array.isArray(take.sliceFx) || take.sliceFx.length !== n) take.sliceFx = Array.from({ length: n }, () => D.defaultFx());
  take.sliceFx = take.sliceFx.map((f) => ({ ...D.defaultFx(), ...f }));
  return take;
}
async function openTake(id) {
  stop(false);
  const [take, audio] = await Promise.all([DB.getTake(id), DB.getAudio(id)]);
  if (!take || !audio) {
    toast('Gravação não encontrada', true);
    return;
  }
  S.take = normalizeTake(take);
  S.chs = audio.data;
  S.sr = audio.sampleRate;
  S.mono = D.mixdown(audio.data);
  S.sel = -1;
  S.cursor = take.trim.start;
  S.vw = null;
  S.ovw = null;
  S.hist = [];
  S.redo = [];
  S.stems = null;
  S.stemMix = null;
  renderCache.clear();
  peakCache = null;
  regionPeaks.clear();
  const st = await DB.getStems(id).catch(() => null);
  if (st) setStems(st);
  setView('edit');
  setStatus('');
}

// ---------- casca: barra de controle, área, rodapé ----------
function buildShell() {
  $('#app').innerHTML = `
    <header class="bar" id="hdr">
      <span class="logo" aria-hidden="true"></span><span class="brand">Picote Sampler</span>
      <div class="transport">
        <button class="tb" id="tPlay" title="Tocar (Espaço)" aria-label="Tocar">${I.play}</button>
        <button class="tb" id="tStop" title="Parar" aria-label="Parar">${I.stop}</button>
        <button class="tb rec" id="tRec" title="Gravar a aba (Alt+Shift+R)" aria-label="Gravar">${I.rec}</button>
        <button class="tb" id="tLoop" title="Loop (L)" aria-label="Loop">${I.loop}</button>
      </div>
      <span class="lcd tnum" id="lcdTime" title="Posição">0:00.00</span>
      <span class="lcd" id="lcdBpm" title="Andamento detectado">— <small>BPM</small></span>
      <span class="lcd" id="lcdKey" title="Tom detectado">— <small>Tom</small></span>
      <span class="status" id="status" role="status" aria-live="polite"></span>
      <span class="grow"></span>
      <button class="tb txt" id="btnSimple" title="Modo simples: gravar, ver o BPM e o tom, mudar o tom e salvar" aria-pressed="false">Simples</button>
      <button class="tb" id="btnOuvir" title="Ouvir o tom e o BPM (Alt+Shift+O)" aria-label="Ouvir o tom e o BPM">${I.ear}<span class="tb-lbl">Ouvir</span></button>
      <button class="tb" id="btnLib" title="Biblioteca" aria-label="Biblioteca">${I.lib}</button>
      <button class="tb" id="btnSet" title="Ajustes" aria-label="Ajustes">${I.gear}</button>
      <button class="tb dock-only" id="btnFloat" title="${FLOAT ? 'Voltar para a página' : 'Aba livre: soltar numa janela que fica por cima de tudo'}" aria-label="${FLOAT ? 'Voltar para a página' : 'Soltar em janela livre'}">${FLOAT ? I.unfloat : I.float}</button>
      <button class="tb dock-only" id="btnFold" title="Recolher" aria-label="Recolher">${I.min}</button>
      <button class="tb dock-only" id="btnClose" title="Fechar (Alt+Shift+S)" aria-label="Fechar">${I.close}</button>
    </header>
    <main id="main"></main>
    <footer class="ftr" id="ftr"></footer>`;
}

function setLcdTime(t) {
  const el = $('#lcdTime');
  if (el) el.textContent = fmtTime(t);
}
function updateBar() {
  const r = S.rec;
  const t = S.take;
  const editing = S.view === 'edit' && t && !r.recording;
  $('#tPlay').disabled = !editing;
  $('#tStop').disabled = !editing;
  $('#tLoop').disabled = !editing;
  $('#tLoop').classList.toggle('on', !!(editing && t.loop));
  $('#tRec').classList.toggle('on', r.recording);
  $('#tRec').disabled = MODE === 'tab';
  $('#btnOuvir').classList.toggle('on', S.view === 'ouvir');
  $('#btnOuvir').classList.toggle('live', !!S.listen.listening);
  $('#btnLib').classList.toggle('on', S.view === 'lib');
  $('#btnSet').classList.toggle('on', S.view === 'set');
  let bpm = null;
  let key = null;
  if (r.recording) {
    bpm = r.bpm;
    key = r.key ? r.key + (r.camelot ? ' · ' + r.camelot : '') : null;
    setLcdTime(r.elapsed);
  } else if (editing) {
    bpm = t.bpm;
    key = t.key ? t.key.short + (t.key.camelot ? ' · ' + t.key.camelot : '') : null;
    if (!player) setLcdTime(S.cursor);
  } else if (S.listen.listening && S.listen.result) {
    const lr = S.listen.result;
    bpm = listenBpm(lr);
    key = lr.key ? lr.key.short + ' · ' + lr.key.camelot : null;
  }
  $('#lcdBpm').innerHTML = `${bpm ? Math.round(bpm) : '—'} <small>BPM</small>`;
  $('#lcdKey').innerHTML = `${esc(key || '—')} <small>Tom</small>`;
  if (r.recording) setStatus('● Gravando ' + (r.site || ''), 'rec');
}

function setView(v) {
  const side = (x) => x === 'lib' || x === 'set' || x === 'ouvir';
  if (v !== S.view && side(v)) S.prevView = side(S.view) ? S.prevView : S.view;
  S.view = v;
  document.body.classList.toggle('wide', (v === 'edit' && !isSimple()) || v === 'lib');
  renderAll();
}
function back() {
  setView(S.prevView === 'edit' && S.take ? 'edit' : 'rec');
}
function renderAll() {
  if (isSimple() && (S.view === 'rec' || S.view === 'edit')) renderSimple();
  else if (S.view === 'rec') renderRec();
  else if (S.view === 'ouvir') renderOuvir();
  else if (S.view === 'edit') renderEdit();
  else if (S.view === 'lib') renderLib();
  else renderSet();
  renderFooter();
  updateBar();
  postSize();
}

// ---------- gravar ----------
function renderRec() {
  const r = S.rec;
  const canRec = MODE !== 'tab';
  $('#main').innerHTML = `
    ${S.isolated ? `<div class="banner">Esta página isola o armazenamento: as gravações abrem numa aba do Picote Sampler.</div>` : ''}
    <div class="sec" style="padding-bottom:0">
      <div class="live-clip ${r.recording ? 'on' : ''}">
        <div class="clip-head"><span class="clip-tag"></span><span>${r.recording ? 'Gravando' : 'Entrada'}</span><span class="muted">${esc(r.site || '')}</span><span class="grow"></span><span class="tnum muted" id="recElapsed">${r.recording ? fmtShort(r.elapsed) : ''}</span></div>
        <div class="wave-panel"><canvas class="live" id="live" aria-hidden="true"></canvas></div>
      </div>
    </div>
    <div class="rec-hero">
      ${
        canRec
          ? `<button class="big-rec ${r.recording ? 'on' : ''}" id="recBtn" aria-label="${r.recording ? 'Parar' : 'Gravar'}"><span></span></button>
             <div class="rec-title">${r.recording ? 'Gravando o som da aba' : 'Gravar o som desta aba'}</div>`
          : `<div class="rec-title">Biblioteca e editor</div><div class="muted">Para gravar, abra a aba com som e clique no ícone do Picote Sampler.</div>`
      }
      <div class="hint"><kbd>Alt+Shift+R</kbd> grava ou para · <kbd>Alt+Shift+S</kbd> gravador na página</div>
      ${MODE === 'popup' ? `<div class="row"><button class="btn" id="btnShowDock">Mostrar na página</button><button class="btn" id="btnOpenTab">Abrir numa aba</button></div>` : ''}
    </div>
    <div id="recent"></div>`;
  $('#recBtn')?.addEventListener('click', toggleRec);
  $('#btnShowDock')?.addEventListener('click', async () => {
    const res = await send({ type: 'dock', action: 'show', tabId: S.tabId });
    if (res.ok) window.close();
    else toast(res.error || 'Não deu para mostrar nesta página', true);
  });
  $('#btnOpenTab')?.addEventListener('click', () => openInTab());
  drawLive();
  renderRecent();
}

async function renderRecent() {
  const box = $('#recent');
  if (!box) return;
  const all = await DB.listTakes().catch(() => []);
  libCache = all;
  if (!all.length || S.view !== 'rec') {
    box.innerHTML = '';
    postSize();
    return;
  }
  box.innerHTML = `<div class="lib-group">Recentes</div><div class="lib-table narrow">${all.slice(0, 3).map(libRow).join('')}</div>`;
  bindLibRows(box);
  postSize();
}

// ---------- modo simples: grava, mostra BPM e tom, muda o tom e salva ----------
const isSimple = () => !!S.settings.simple;
function toggleSimple() {
  S.settings.simple = !S.settings.simple;
  saveSettings();
  document.body.classList.toggle('simple', isSimple());
  $('#btnSimple').classList.toggle('on', isSimple());
  $('#btnSimple').setAttribute('aria-pressed', isSimple());
  lastSize = '';
  if (isSimple() && S.view !== 'rec' && S.view !== 'edit') return setView(S.take ? 'edit' : 'rec');
  setView(S.view);
}
function renderSimple() {
  const r = S.rec;
  const t = !r.recording && S.view === 'edit' ? S.take : null;
  const canRec = MODE !== 'tab';
  const fx = t?.fx;
  $('#main').innerHTML = `
    <div class="smp">
      <div class="smp-screen">
        <div class="smp-read" id="smpRead" role="status" aria-live="polite"></div>
        ${t ? `<canvas class="smp-wave" id="smpWave" aria-label="Onda: clique para tocar dali"></canvas>` : `<canvas class="smp-wave" id="live" aria-hidden="true"></canvas>`}
      </div>
      <div class="smp-ctl">
        <div class="smp-rec">
          ${canRec ? `<button class="big-rec ${r.recording ? 'on' : ''}" id="recBtn" aria-label="${r.recording ? 'Parar' : 'Gravar'}"><span></span></button>` : ''}
          <div>
            <div class="rec-title">${r.recording ? 'Gravando…' : t ? esc(t.name) : canRec ? 'Gravar o som desta aba' : 'Abra a aba com som para gravar'}</div>
            <div class="muted tnum" id="recElapsed">${r.recording ? fmtShort(r.elapsed) : t ? fmtShort(t.trim.end - t.trim.start) + (t.site ? ' · ' + esc(t.site) : '') : ''}</div>
          </div>
        </div>
        ${
          t
            ? `<div class="params smp-params">
                <div class="param"><span>Ouvir</span><button class="btn smp-play" id="smpPlay">${player ? I.stop + ' Parar' : I.play + ' Tocar'}</button></div>
                <div class="param"><span>Tom</span><div class="row nowrap">
                  <button class="btn" data-st="-1" title="Um semitom abaixo" aria-label="Um semitom abaixo">−</button>
                  <output class="vbox sm tnum" id="smpSt"></output>
                  <button class="btn" data-st="1" title="Um semitom acima" aria-label="Um semitom acima">+</button>
                </div></div>
                <div class="param"><span>Tempo</span><div class="seg">
                  <button class="btn ${fx.keep ? '' : 'on'}" data-keep="0" title="Mais agudo fica mais rápido, como acelerar o disco">Muda junto</button>
                  <button class="btn ${fx.keep ? 'on' : ''}" data-keep="1" title="Muda só o tom; a duração e o BPM ficam iguais">Mantém</button>
                </div></div>
              </div>`
            : ''
        }
      </div>
    </div>`;
  $('#recBtn')?.addEventListener('click', toggleRec);
  if (t) {
    $('#smpPlay').addEventListener('click', () => (player ? stop() : playAll()));
    $$('[data-st]', $('#main')).forEach((b) =>
      b.addEventListener('click', () => {
        pushHist();
        pitchSet(Math.round(pitchGet()) + +b.dataset.st);
        simplePitchChanged();
      }),
    );
    $$('[data-keep]', $('#main')).forEach((b) =>
      b.addEventListener('click', () => {
        const keep = b.dataset.keep === '1';
        if (!!fx.keep === keep) return;
        pushHist();
        const v = pitchGet();
        fx.keep = keep;
        pitchSet(v);
        $$('[data-keep]', $('#main')).forEach((x) => x.classList.toggle('on', x === b));
        simplePitchChanged();
      }),
    );
    const cv = $('#smpWave');
    cv.addEventListener('pointerdown', (e) => {
      const rc = cv.getBoundingClientRect();
      S.cursor = D.clamp(((e.clientX - rc.left) / rc.width) * t.duration, t.trim.start, t.trim.end);
      stop(false);
      playAll();
    });
    requestAnimationFrame(drawSimpleWave);
  } else drawLive();
  updateSimpleRead();
  postSize();
}
function simplePitchChanged() {
  saveTakeSoon();
  renderFooter();
  updateSimpleRead();
  clearTimeout(pitchRestart);
  pitchRestart = setTimeout(restartPlayer, 180);
}
// o visor: BPM e tom grandes, já com o pitch aplicado
function updateSimpleRead() {
  const box = $('#smpRead');
  if (!box) return;
  const r = S.rec;
  let bpm = null;
  let key = null;
  let sub = '';
  let st = null;
  if (r.recording) {
    bpm = r.bpm;
    key = r.key;
    sub = r.key && r.camelot ? r.camelot : 'Ouvindo…';
  } else if (S.view === 'edit' && S.take) {
    const P = pitchInfo();
    st = Math.round(P.v);
    if (P.bpm) bpm = P.bpm[1];
    key = P.key ? P.key.to || P.key.from : null;
    const parts = [];
    if (P.key?.to && !P.key.same) parts.push(`${P.key.from} → ${P.key.to}`);
    if (P.key?.camelot) parts.push(P.key.camelot);
    if (P.bpm && Math.abs(P.ratio - 1) > 1e-6) parts.push(`${Math.round(P.bpm[0])} → ${String(Math.round(P.bpm[1] * 10) / 10).replace(".", ",")} BPM`);
    sub = parts.join(' · ') || 'Tom original';
  } else sub = MODE === 'tab' ? '' : 'Grave para ver o BPM e o tom';
  const bpmTxt = bpm ? String(Math.round(bpm * 10) / 10).replace('.', ',') : '—';
  box.innerHTML = `
    <div class="smp-big"><b>${bpmTxt}</b><span>BPM</span></div>
    <div class="smp-big"><b>${esc(key || '—')}</b><span>Tom</span></div>
    <div class="smp-sub">${esc(sub)}</div>`;
  const out = $('#smpSt');
  if (out) out.textContent = st == null ? '' : st ? stFmt(st) + ' st' : '0 st';
}
function drawSimpleWave() {
  const cv = $('#smpWave');
  if (!cv || !S.take) return;
  const t = S.take;
  if (!S.ovw) S.ovw = t.overview && t.overview.length ? t.overview : D.overview(S.chs, 600);
  drawOverview(cv, { ...t, overview: S.ovw });
  const ph = playheadTime();
  const at = ph ?? S.cursor;
  const { ctx, w, h } = fitCanvas(cv);
  const x = Math.round((at / t.duration) * w);
  ctx.fillStyle = ph !== null ? '#fff' : 'rgba(255,255,255,.45)';
  ctx.fillRect(x, 0, 1, h);
}

async function toggleRec() {
  if (MODE === 'tab') return;
  if (S.rec.recording) {
    setStatus('Salvando…');
    const res = await send({ type: 'rec-stop' });
    S.rec.recording = false;
    setStatus('');
    if (res.empty) toast('Só silêncio: nada foi salvo', true);
    if (res.takeId) {
      if (S.isolated) openInTab(res.takeId);
      else if (S.settings.openEditor || isSimple()) await openTake(res.takeId);
      else toast('Salvo na biblioteca');
    }
    updateRecUi();
    return;
  }
  let tabId = S.tabId;
  if (!tabId && HAS_EXT) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = tab?.id;
  }
  let streamId;
  if (MODE === 'popup' && HAS_EXT && chrome.tabCapture?.getMediaStreamId) {
    try {
      streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    } catch {}
  }
  stop(false);
  const res = await send({ type: 'rec-start', tabId, streamId });
  if (!res.ok) {
    toast(res.error || 'Não deu para gravar', true);
    setStatus('Erro', 'err');
    return;
  }
  S.rec = { recording: true, elapsed: 0, peaks: [], bpm: null, key: null, camelot: null, peak: 0, site: res.state?.site || '' };
  setView('rec');
}

function updateRecUi() {
  const r = S.rec;
  if (!r.recording && $('#status')?.classList.contains('rec')) setStatus('');
  if (S.view === 'rec') {
    const b = $('#recBtn');
    if (b && b.classList.contains('on') !== r.recording) return renderRec(), updateBar();
    const el = $('#recElapsed');
    if (el) el.textContent = r.recording ? fmtShort(r.elapsed) : '';
    drawLive();
    updateSimpleRead();
  }
  updateBar();
}

function drawLive() {
  const cv = $('#live');
  if (!cv) return;
  const { ctx, w, h } = fitCanvas(cv);
  ctx.fillStyle = css('--scr');
  ctx.fillRect(0, 0, w, h);
  const mid = Math.round(h / 2);
  ctx.fillStyle = '#262626';
  ctx.fillRect(0, mid, w, 1);
  const pk = S.rec.peaks;
  if (!S.rec.recording || !pk.length) {
    ctx.fillStyle = css('--wave-dim');
    ctx.font = '12px ' + css('--font');
    ctx.textAlign = 'center';
    ctx.fillText(MODE === 'tab' ? '' : 'Aguardando gravação', w / 2, mid - 10);
    return;
  }
  ctx.fillStyle = css('--wave');
  const col = 2;
  const n = Math.floor(w / col);
  for (let i = 0; i < n; i++) {
    const v = pk[pk.length - n + i];
    if (v === undefined) continue;
    const db = v > 0 ? 20 * Math.log10(v) : -90;
    const a = Math.max(0, (db + 54) / 54);
    const hh = Math.max(1, a * (h - 12));
    ctx.fillRect(i * col, mid - hh / 2, 1, hh);
  }
}

function fitCanvas(cv) {
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth;
  const h = cv.clientHeight;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

// ---------- editor ----------
function renderEdit() {
  if (!S.take) return setView('rec');
  const t = S.take;
  const tabs = [
    ['corte', 'Corte'],
    ['picote', 'Picote'],
    ['pitch', 'Pitch'],
    ['mixer', 'Mixer'],
    ['stems', 'Stems'],
  ];
  $('#main').innerHTML = `
    <div class="clip-head">
      <span class="clip-tag"></span>
      <input class="name" id="name" type="text" value="${esc(t.name)}" aria-label="Nome" spellcheck="false" />
      <nav class="dtabs" role="tablist">
        ${tabs.map(([k, l]) => `<button role="tab" data-panel="${k}" aria-selected="${S.panel === k}">${l}</button>`).join('')}
      </nav>
      <button class="rbtn" id="btnUndo" title="Desfazer (Ctrl+Z)" aria-label="Desfazer">${I.undo}</button>
    </div>
    <div class="dev-body">
      <div class="wave-row">
        <div class="wave-panel">
          <canvas class="ovw" id="ovw" aria-label="Visão geral: arraste para os lados para rolar, para cima ou para baixo para dar zoom"></canvas>
          <canvas class="ruler" id="ruler" aria-label="Régua: em cima, a barra do corte; embaixo, arraste para cima ou para baixo para dar zoom"></canvas>
          <canvas class="wave" id="wave" aria-label="Onda: arraste as bordas para cortar"></canvas>
        </div>
        <div class="wave-side">
          <button class="sq ic ${S.vw ? 'on' : ''}" id="btnZoom" title="Zoom no corte / ver tudo (Z)" aria-label="Zoom no corte ou ver tudo">${I.zoom}</button>
          <button class="sq" id="btnZin" title="Mais zoom (+)" aria-label="Mais zoom">+</button>
          <button class="sq" id="btnZout" title="Menos zoom (−)" aria-label="Menos zoom">−</button>
          <button class="sq ${t.loop ? 'on' : ''}" id="sqLoop" title="Loop (L)">L</button>
        </div>
      </div>
      <div class="infobar" id="infobar"></div>
      <div class="panel" id="panel" role="tabpanel"></div>
    </div>`;
  $('#name').addEventListener('input', (e) => {
    t.name = e.target.value;
    saveTakeSoon();
    renderFooter();
  });
  $('#name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === 'Escape') e.target.blur();
    e.stopPropagation();
  });
  $('#btnZoom').addEventListener('click', toggleZoom);
  $('#btnZin').addEventListener('click', () => zoomBy(0.5));
  $('#btnZout').addEventListener('click', () => zoomBy(2));
  $('#sqLoop').addEventListener('click', toggleLoop);
  $('#btnUndo').addEventListener('click', () => undo());
  $$('.dtabs button').forEach((b) =>
    b.addEventListener('click', () => {
      S.panel = b.dataset.panel;
      renderEdit();
    }),
  );
  bindWave();
  bindRuler();
  bindOverview();
  renderInfo();
  renderPanel();
  updatePlayUi();
  updateBar();
  requestAnimationFrame(() => {
    drawWave();
    drawRuler();
  });
  postSize();
}

function renderInfo() {
  const el = $('#infobar');
  if (!el || !S.take) return;
  const t = S.take;
  const regs = regions();
  el.innerHTML = `
    <span>Início <b>${fmtTime(t.trim.start)}</b></span>
    <span>Duração <b>${fmtTime(t.trim.end - t.trim.start)}</b></span>
    <span>Fatias <b>${regs.length > 1 ? regs.length : '—'}</b></span>
    ${S.sel >= 0 && regs.length > 1 ? `<span>Selecionada <b>${S.sel + 1}</b></span>` : ''}
    <span class="grow"></span>
    <span class="dim" title="${esc(t.url || '')}">${t.site ? esc(t.site) + ' · ' : ''}${rateStr(S.sr)} · ${S.chs.length > 1 ? 'estéreo' : 'mono'}</span>`;
}

function toggleLoop() {
  if (!S.take) return;
  pushHist();
  S.take.loop = !S.take.loop;
  if (player) player.src.loop = S.take.loop;
  saveTakeSoon();
  updateBar();
  $('#sqLoop')?.classList.toggle('on', !!S.take.loop);
  drawRuler();
}
// Zoom como no Ableton: Z alterna entre o corte e a gravação inteira; +/− e a lupa
// (régua, visão geral, Ctrl + rodinha) mudam o zoom em volta de um ponto.
function toggleZoom() {
  if (S.vw) S.vw = null;
  else {
    const t = S.take;
    const len = t.trim.end - t.trim.start;
    const pad = Math.max(0.05, len * 0.08);
    // corte quase do tamanho da gravação: a lupa aproxima 4× em vez de não fazer nada
    if (len + 2 * pad >= t.duration * 0.9) return zoomBy(0.25);
    setZoom(Math.max(0, t.trim.start - pad), Math.min(t.duration, t.trim.end + pad));
    return;
  }
  redrawView();
}
const minSpan = () => Math.max(0.01, 128 / (S.sr || 44100));
// põe o trecho visível em [a, b], sem sair da gravação; o trecho inteiro desliga o zoom
function setZoom(a, b) {
  const dur = S.take.duration;
  let span = D.clamp(b - a, minSpan(), dur);
  if (span >= dur - 1e-9) S.vw = null;
  else {
    const v0 = D.clamp(a, 0, dur - span);
    S.vw = [v0, v0 + span];
  }
  redrawView();
}
// factor < 1 aproxima; at = o instante que fica parado na tela (padrão: cursor ou meio)
function zoomBy(factor, at) {
  const [v0, v1] = viewRange();
  const span = v1 - v0;
  if (at == null) at = S.cursor >= v0 && S.cursor <= v1 ? S.cursor : (v0 + v1) / 2;
  const f = (at - v0) / span;
  const ns = D.clamp(span * factor, minSpan(), S.take.duration);
  setZoom(at - f * ns, at - f * ns + ns);
}
function scrollView(dt) {
  if (!S.vw) return;
  const [v0, v1] = S.vw;
  setZoom(v0 + dt, v1 + dt);
}
function redrawView() {
  $('#btnZoom')?.classList.toggle('on', !!S.vw);
  drawWave();
  drawRuler();
}

function renderPanel() {
  const el = $('#panel');
  if (!el) return;
  if (S.panel === 'corte') panelCorte(el);
  else if (S.panel === 'picote') panelPicote(el);
  else if (S.panel === 'pitch') panelPitch(el);
  else if (S.panel === 'mixer') panelMixer(el);
  else panelStems(el);
  postSize();
}

function afterEdit() {
  saveTakeSoon();
  regionPeaks.clear();
  if (player) stop(false);
  updatePlayUi();
  renderPanel();
  renderInfo();
  renderFooter();
  drawWave();
  drawRuler();
}

function panelCorte(el) {
  const t = S.take;
  el.innerHTML = `
    <div class="params">
      <label class="param"><span>Início</span><input class="field" id="inStart" value="${fmtTime(t.trim.start)}" /></label>
      <label class="param"><span>Duração</span><input class="field" id="inLen" value="${fmtTime(t.trim.end - t.trim.start)}" /></label>
      <label class="param"><span>Fim</span><input class="field" id="inEnd" value="${fmtTime(t.trim.end)}" /></label>
      <div class="param"><span>Ajustar</span><div class="row nowrap"><button class="btn" id="btnFit">Ao som</button><button class="btn" id="btnAll">Tudo</button></div></div>
      <div class="param"><span>Volume</span><button class="btn" id="btnNorm">Normalizar</button></div>
      ${t.bpm ? `<div class="param"><span>BPM</span><div class="row nowrap"><button class="btn" id="bpmHalf" title="Metade: use quando o BPM veio dobrado (180 em vez de 90)" aria-label="BPM pela metade">÷2</button><output class="vbox sm" id="bpmV">${Math.round(t.bpm * 10) / 10}</output><button class="btn" id="bpmDbl" title="Dobro: use quando o BPM veio pela metade" aria-label="BPM em dobro">×2</button></div></div>` : ''}
      ${t.bpm ? `<div class="param"><span>Compassos</span><div class="row nowrap"><button class="btn" id="btnBar" title="Um compasso (4 tempos) a partir do início">1</button><button class="btn" id="btnBar2">2</button></div></div>` : ''}
    </div>
    <div class="hint">Arraste as bordas da onda para cortar, ou arraste no meio para escolher um trecho. Na régua, arraste a barra entre as bandeirinhas para mover o corte inteiro. <kbd>Espaço</kbd> toca, <kbd>L</kbd> loop.</div>`;
  const commit = (which) => {
    const s = parseTime($('#inStart').value);
    const l = parseTime($('#inLen').value);
    const e = parseTime($('#inEnd').value);
    if (![s, l, e].every(isFinite)) return panelCorte(el);
    pushHist();
    withRemap(() => {
      t.trim.start = D.clamp(s, 0, t.duration - 0.005);
      const end = which === 'end' ? e : t.trim.start + l;
      t.trim.end = D.clamp(end, t.trim.start + 0.005, t.duration);
    });
    afterEdit();
  };
  for (const [id, which] of [['#inStart', 'start'], ['#inLen', 'len'], ['#inEnd', 'end']]) {
    $(id).addEventListener('change', () => commit(which));
    $(id).addEventListener('keydown', (e) => {
      if (e.key === 'Enter') e.target.blur();
      e.stopPropagation();
    });
  }
  $('#btnFit').addEventListener('click', () => {
    pushHist();
    withRemap(() => (t.trim = D.silenceTrim(S.chs, S.sr, -50)));
    afterEdit();
  });
  $('#btnAll').addEventListener('click', () => {
    pushHist();
    withRemap(() => (t.trim = { start: 0, end: t.duration }));
    afterEdit();
  });
  $('#btnNorm').addEventListener('click', () => {
    const pk = D.peakOf(D.region(S.chs, S.sr, t.trim.start, t.trim.end));
    if (pk <= 0) return;
    pushHist();
    t.fx.gain = Math.round((-0.3 - 20 * Math.log10(pk)) * 10) / 10;
    afterEdit();
    toast(`Volume do Master: ${dbFmt(t.fx.gain)}`);
  });
  const bars = (n) => {
    pushHist();
    withRemap(() => (t.trim.end = Math.min(t.duration, t.trim.start + (60 / t.bpm) * 4 * n)));
    afterEdit();
  };
  $('#btnBar')?.addEventListener('click', () => bars(1));
  $('#btnBar2')?.addEventListener('click', () => bars(2));
  const bpmMul = (f) => {
    pushHist();
    t.bpm = D.clamp(t.bpm * f, 30, 300);
    saveTakeSoon();
    updateBar();
    panelCorte(el);
    toast(`${Math.round(t.bpm)} BPM`);
  };
  $('#bpmHalf')?.addEventListener('click', () => bpmMul(0.5));
  $('#bpmDbl')?.addEventListener('click', () => bpmMul(2));
}

// ---------- picote ----------
function panelPicote(el) {
  const t = S.take;
  const regs = regions();
  const modeBtn = (m, label) => `<button class="btn ${S.chopMode === m ? 'on' : ''}" data-chop="${m}">${label}</button>`;
  let ctl = '';
  if (S.chopMode === 'mao')
    ctl = `<div class="hint"><kbd>S</kbd> corta no cursor · duplo clique na onda corta · arraste um corte para mover · <kbd>Del</kbd> apaga o corte da fatia</div>`;
  else if (S.chopMode === 'ataques')
    ctl = `<div class="row nowrap"><span class="lbl" style="width:84px">Sensibilidade</span><input type="range" id="sens" min="0" max="1" step="0.01" value="${S.sens}" /><span class="tnum muted" id="sensV" style="width:36px;text-align:right">${Math.round(S.sens * 100)}%</span><button class="btn pri" id="btnChop">Picotar</button></div>`;
  else
    ctl = `<div class="row"><span class="lbl">Partes</span><button class="btn" id="pMinus">−</button><span class="lcd tnum" id="pV" style="min-width:40px;justify-content:center">${S.parts}</span><button class="btn" id="pPlus">+</button><button class="btn pri" id="btnChop">Picotar em ${S.parts}</button>${t.bpm ? `<button class="btn" id="btnBeats">1 por tempo (${Math.round(t.bpm)} BPM)</button>` : ''}</div>`;
  el.innerHTML = `
    <div class="row"><div class="seg">${modeBtn('ataques', 'Nos ataques')}${modeBtn('iguais', 'Partes iguais')}${modeBtn('mao', 'À mão')}</div>
      <span class="grow"></span><span class="muted tnum">${regs.length} / ${MAX_SLICES}</span></div>
    ${ctl}
    <div class="pads" id="pads">${regs.map(padHtml).join('')}</div>
    <div class="row">
      <button class="btn" id="btnSaveSlices" ${regs.length < 2 ? 'disabled' : ''}>${I.save} Salvar fatias</button>
      <button class="btn" id="sliceMidi" draggable="true" ${regs.length < 2 ? 'disabled' : ''} title="Uma nota por fatia (a partir do C1), no tempo em que cada fatia começa. Com as fatias num drum rack, a sequência volta igual. Também dá para arrastar.">${I.save} MIDI das fatias</button>
      <button class="btn warn" id="btnClear" ${t.cuts.length ? '' : 'disabled'}>Limpar</button>
      <span class="grow"></span>
      <span class="hint"><kbd>1</kbd>…<kbd>9</kbd> tocam (<kbd>Shift</kbd> +10) · <kbd>←</kbd><kbd>→</kbd> escolhem · <kbd>E</kbd> mixer da fatia · arraste um pad para fora</span>
    </div>`;
  $$('[data-chop]', el).forEach((b) =>
    b.addEventListener('click', () => {
      S.chopMode = b.dataset.chop;
      panelPicote(el);
      postSize();
    }),
  );
  const sens = $('#sens', el);
  if (sens) {
    setRangeFill(sens);
    sens.addEventListener('input', () => {
      S.sens = +sens.value;
      $('#sensV').textContent = Math.round(S.sens * 100) + '%';
      setRangeFill(sens);
    });
  }
  $('#pMinus', el)?.addEventListener('click', () => {
    S.parts = Math.max(2, S.parts > 8 ? S.parts - 4 : S.parts - 1);
    panelPicote(el);
  });
  $('#pPlus', el)?.addEventListener('click', () => {
    S.parts = Math.min(MAX_SLICES, S.parts >= 8 ? S.parts + 4 : S.parts + 1);
    panelPicote(el);
  });
  $('#btnChop', el)?.addEventListener('click', () => {
    pushHist();
    let cuts;
    if (S.chopMode === 'ataques') {
      const reg = D.region(S.chs, S.sr, t.trim.start, t.trim.end);
      cuts = D.detectOnsets(reg, S.sr, { sensitivity: S.sens, max: MAX_SLICES })
        .map((x) => x + t.trim.start)
        .filter((x) => x > t.trim.start + 0.01);
    } else cuts = D.equalSlices(t.trim.start, t.trim.end, S.parts);
    setCuts(cuts);
    toast(`${regions().length} fatias`);
  });
  $('#btnBeats', el)?.addEventListener('click', () => {
    pushHist();
    const beat = 60 / t.bpm;
    const cuts = [];
    for (let x = t.trim.start + beat; x < t.trim.end - 0.01 && cuts.length < MAX_SLICES - 1; x += beat) cuts.push(x);
    setCuts(cuts);
    toast(`${regions().length} fatias`);
  });
  $('#btnClear', el).addEventListener('click', () => {
    pushHist();
    setCuts([]);
  });
  $('#btnSaveSlices', el).addEventListener('click', saveSlices);
  const sm = $('#sliceMidi', el);
  sm.addEventListener('click', saveSliceMidi);
  sm.addEventListener('pointerdown', () => {
    const m = sliceMidi();
    sm._dl = m ? `audio/midi:${m.name}:data:audio/midi;base64,${b64(m.bytes)}` : null;
  });
  sm.addEventListener('dragstart', dragStart);
  $$('.pad', el).forEach((p) => {
    const i = +p.dataset.i;
    p.addEventListener('click', () => {
      playSlice(i);
      drawWave();
    });
    p.addEventListener('pointerdown', () => prepDrag(p, () => sliceJob(i)));
    p.addEventListener('dragstart', dragStart);
  });
}

function setCuts(cuts) {
  S.take.cuts = cuts.slice(0, MAX_SLICES - 1).sort((a, b) => a - b);
  S.take.sliceFx = regions().map(() => D.defaultFx());
  S.sel = -1;
  afterEdit();
}
function addCut(t) {
  const tk = S.take;
  if (regions().length >= MAX_SLICES) return toast(`No máximo ${MAX_SLICES} fatias`, true);
  if (t <= tk.trim.start + 0.005 || t >= tk.trim.end - 0.005) return;
  if (tk.cuts.some((c) => Math.abs(c - t) < 0.01)) return;
  pushHist();
  withRemap(() => tk.cuts.push(D.snapZero(S.chs, S.sr, t)));
  S.sel = regions().findIndex((r) => t >= r.start - 1e-3 && t < r.end);
  afterEdit();
}
function removeCutForSel() {
  const tk = S.take;
  if (!tk.cuts.length) return;
  const regs = regions();
  let i = S.sel >= 0 ? S.sel : regs.findIndex((r) => S.cursor >= r.start && S.cursor < r.end);
  if (i < 0) i = regs.length - 1;
  const cut = i > 0 ? regs[i].start : regs[1]?.start;
  if (cut === undefined) return;
  pushHist();
  withRemap(() => (tk.cuts = tk.cuts.filter((c) => Math.abs(c - cut) > 1e-6)));
  S.sel = Math.max(0, i - 1);
  afterEdit();
}
function padHtml(r, i) {
  const fx = fxAt(i);
  return `<button class="pad ${S.sel === i ? 'sel' : ''} ${fx.mute ? 'muted' : ''}" data-i="${i}" draggable="true" title="Fatia ${i + 1}: clique toca, arraste para fora salva">
    <span class="n">${i + 1}</span><span class="d">${(r.end - r.start).toFixed(2)} s</span>${D.isNeutral({ ...fx, mute: false }) ? '' : '<i class="fx"></i>'}</button>`;
}
// marca a fatia escolhida em todo lugar sem redesenhar os painéis
function markSel() {
  $$('.pad').forEach((p) => p.classList.toggle('sel', +p.dataset.i === S.sel));
  $$('.strip[data-strip]').forEach((s) => s.classList.toggle('sel', s.dataset.strip === String(S.sel)));
  updatePlayUi();
  renderInfo();
}

// ---------- mixer ----------
const FADER_H = 120;
const DB_MIN = -48;
const DB_MAX = 12;
const meterT = (db) => D.clamp((db - DB_MIN) / (DB_MAX - DB_MIN), 0, 1);
const faderTop = (db) => 4 + (1 - meterT(db)) * (FADER_H - 8);

const PARAMS = {
  low: { label: 'Grave', min: -18, max: 18, step: 0.5, def: 0, get: (f) => f.low, set: (f, v) => (f.low = v), fmt: dbFmt },
  mid: { label: 'Médio', min: -18, max: 18, step: 0.5, def: 0, get: (f) => f.mid, set: (f, v) => (f.mid = v), fmt: dbFmt },
  high: { label: 'Agudo', min: -18, max: 18, step: 0.5, def: 0, get: (f) => f.high, set: (f, v) => (f.high = v), fmt: dbFmt },
  pitch: {
    label: 'Tom',
    min: -24,
    max: 24,
    step: 1,
    def: 0,
    get: (f) => Math.round(pitchGet(f)),
    set: (f, v) => pitchSet(v, f),
    fmt: (v) => (v > 0 ? '+' : '') + v + ' st',
  },
  fadeIn: { label: 'Fade in', min: 0, max: 2000, step: 5, def: 0, get: (f) => Math.round((f.fadeIn || 0) * 1000), set: (f, v) => (f.fadeIn = v / 1000), fmt: (v) => v + ' ms' },
  fadeOut: { label: 'Fade out', min: 0, max: 2000, step: 5, def: 0, get: (f) => Math.round((f.fadeOut || 0) * 1000), set: (f, v) => (f.fadeOut = v / 1000), fmt: (v) => v + ' ms' },
  // a rack (do BonBloop): filtro DJ, drive, dust, eco e reverb
  filter: {
    label: 'Filtro',
    min: -100,
    max: 100,
    step: 1,
    def: 0,
    get: (f) => f.filter || 0,
    set: (f, v) => (f.filter = v),
    fmt: (v) => (v < 0 ? 'LP ' + -v : v > 0 ? 'HP ' + v : 'off'),
    tip: 'Filtro DJ: para a esquerda fecha o agudo, para a direita tira o grave',
  },
  drive: { label: 'Drive', min: 0, max: 100, step: 1, def: 0, get: (f) => f.drive || 0, set: (f, v) => (f.drive = v), fmt: pctFmt, tip: 'Saturação' },
  dust: { label: 'Dust', min: 0, max: 100, step: 1, def: 0, get: (f) => f.dust || 0, set: (f, v) => (f.dust = v), fmt: pctFmt, tip: 'Sampler antigo e disco: menos bits, menos taxa, chiado e estalos' },
  echo: { label: 'Eco', min: 0, max: 100, step: 1, def: 0, get: (f) => f.echo || 0, set: (f, v) => (f.echo = v), fmt: pctFmt, tip: 'Delay em colcheia pontuada no BPM, de um lado para o outro' },
  verb: { label: 'Reverb', min: 0, max: 100, step: 1, def: 0, get: (f) => f.verb || 0, set: (f, v) => (f.verb = v), fmt: pctFmt, tip: 'Reverb; com loop ligado a cauda volta no começo' },
};
function pctFmt(v) {
  return v ? v + '%' : 'off';
}
const KNOBS = ['low', 'mid', 'high', 'pitch', 'fadeIn', 'fadeOut'];
const FX_KNOBS = ['filter', 'drive', 'dust', 'echo', 'verb'];

function stripFx(id) {
  return id === 'm' ? S.take.fx : fxAt(+id);
}

function knobSvg(p, v) {
  const t = (v - p.min) / (p.max - p.min);
  const a0 = -135;
  const a = a0 + 270 * t;
  const ad = p.min < 0 ? a0 + 270 * ((p.def - p.min) / (p.max - p.min)) : a0;
  const pt = (deg, r) => [14 + r * Math.sin((deg * Math.PI) / 180), 14 - r * Math.cos((deg * Math.PI) / 180)];
  const arc = (from, to, r) => {
    if (Math.abs(to - from) < 0.5) return '';
    const [x0, y0] = pt(from, r);
    const [x1, y1] = pt(to, r);
    const large = Math.abs(to - from) > 180 ? 1 : 0;
    const sweep = to > from ? 1 : 0;
    return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${large} ${sweep} ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  };
  const [lx, ly] = pt(a, 10);
  const [lx0, ly0] = pt(a, 4);
  return `<svg viewBox="0 0 28 28" aria-hidden="true">
    <path d="${arc(-135, 135, 11)}" fill="none" style="stroke:var(--line)" stroke-width="2.5" stroke-linecap="butt"/>
    <path d="${arc(Math.min(ad, a), Math.max(ad, a), 11)}" fill="none" style="stroke:var(--ink)" stroke-width="2.5" stroke-linecap="butt"/>
    
    <line x1="${lx0.toFixed(2)}" y1="${ly0.toFixed(2)}" x2="${lx.toFixed(2)}" y2="${ly.toFixed(2)}" style="stroke:var(--ink)" stroke-width="2" stroke-linecap="round"/>
  </svg>`;
}
function knobHtml(id, k, fx) {
  const p = PARAMS[k];
  const v = p.get(fx);
  return `<div class="knob" tabindex="0" role="slider" data-strip="${id}" data-k="${k}" aria-label="${p.label}" aria-valuemin="${p.min}" aria-valuemax="${p.max}" aria-valuenow="${v}" aria-valuetext="${p.fmt(v)}" title="${p.tip ? p.tip + ' — ' : ''}${p.label}: ${p.fmt(v)}">
    <span class="kn">${p.short || p.label}</span>${knobSvg(p, v)}<span class="kl">${p.fmt(v)}</span></div>`;
}
const regionPeaks = new Map();
function regionPeakDb(i) {
  const r = regions()[i];
  if (!r) return -60;
  const key = r.start + '|' + r.end;
  if (!regionPeaks.has(key)) {
    const pk = D.peakOf(D.region(S.chs, S.sr, r.start, r.end));
    regionPeaks.set(key, pk > 0 ? 20 * Math.log10(pk) : -60);
  }
  return regionPeaks.get(key);
}
function faderHtml(id, db, label) {
  return `<div class="fader-wrap">
      <div class="fader" tabindex="0" role="slider" data-fader="${id}" aria-label="Volume ${esc(label)}" aria-valuemin="${DB_MIN}" aria-valuemax="${DB_MAX}" aria-valuenow="${db}" title="Volume: ${dbFmt(db)} (duplo clique: 0 dB)">
        <div class="zero" style="top:${faderTop(0)}px"></div><div class="cap" style="top:${faderTop(db)}px"></div>
      </div>
      <div class="meter" data-meter="${id}"><i></i></div>
    </div>`;
}
function stripHtml(id, label) {
  const fx = stripFx(id);
  const isM = id === 'm';
  const sel = !isM && String(S.sel) === id;
  return `<div class="strip ${isM ? 'master' : ''} ${sel ? 'sel' : ''} ${fx.mute ? 'off' : ''}" data-strip="${id}">
    <button class="sh" ${isM ? 'tabindex="-1"' : ''} title="${isM ? 'Vale para a gravação inteira e para cada fatia salva' : 'Escolher a fatia'}">${esc(label)}</button>
    <div class="knobs">${KNOBS.map((k) => knobHtml(id, k, fx)).join('')}</div>
    <div class="knobs rack" title="Efeitos">${FX_KNOBS.map((k) => knobHtml(id, k, fx)).join('')}</div>
    <div class="tgls">
      <button class="tg rev ${fx.reverse ? 'on' : ''}" title="Reverso">R</button>
      ${isM ? '' : `<button class="tg mute ${fx.mute ? 'on' : ''}" title="Mudo na gravação inteira">M</button>`}
    </div>
    ${faderHtml(id, fx.gain, label)}
    <div class="db">${dbFmt(fx.gain)}</div>
    <button class="tg play" data-play="${isM ? 'all' : 'slice' + id}" title="Tocar">${I.play}</button>
  </div>`;
}

function panelMixer(el) {
  const regs = regions();
  const strips = regs.map((r, i) => stripHtml(String(i), regs.length === 1 ? 'Clipe' : String(i + 1))).join('');
  el.innerHTML = `
    <div class="mixer">
      <div class="strips" id="strips">${strips}</div>
      ${stripHtml('m', 'Master')}
    </div>
    <div class="row">
      <button class="btn" id="mxReset" ${S.sel < 0 && regs.length > 1 ? 'disabled' : ''}>Zerar ${regs.length > 1 ? 'fatia' : 'clipe'}</button>
      ${regs.length > 1 ? `<button class="btn" id="mxCopy" ${S.sel < 0 ? 'disabled' : ''}>Copiar para todas</button>` : ''}
      <button class="btn" id="mxResetM">Zerar Master</button>
      <span class="grow"></span>
      <span class="hint">Arraste knobs e faders · duplo clique volta ao padrão · <kbd>Shift</kbd> ajuste fino · <kbd>R</kbd> reverso · <kbd>M</kbd> mudo</span>
    </div>`;
  bindMixer(el);
  const sel = $(`.strip.sel`, el);
  sel?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  for (const s of $$('.strip', el)) updateStaticMeter(s.dataset.strip);
}
function updateStaticMeter(id) {
  const m = $(`.meter[data-meter="${id}"]`);
  if (!m) return;
  let b = $('b', m);
  if (!b) {
    b = document.createElement('b');
    m.appendChild(b);
  }
  const fx = stripFx(id);
  let peak;
  if (id === 'm') {
    const regs = regions();
    peak = Math.max(...regs.map((_, i) => (fxAt(i).mute ? -60 : regionPeakDb(i) + fxAt(i).gain)));
  } else peak = regionPeakDb(+id);
  peak += fx.gain;
  b.style.bottom = meterT(peak) * 100 + '%';
  b.title = 'Pico aproximado: ' + dbFmt(Math.round(peak * 10) / 10);
}
function refreshStrip(id) {
  const old = $(`.strip[data-strip="${id}"]`);
  if (!old) return;
  const regs = regions();
  const label = id === 'm' ? 'Master' : regs.length === 1 ? 'Clipe' : String(+id + 1);
  const tmp = document.createElement('div');
  tmp.innerHTML = stripHtml(id, label);
  const neu = tmp.firstElementChild;
  old.replaceWith(neu);
  bindStrip(neu);
  updateStaticMeter(id);
  if (id !== 'm') updateStaticMeter('m');
}

function bindMixer(el) {
  $$('.strip', el).forEach(bindStrip);
  $('#mxReset', el)?.addEventListener('click', () => {
    const i = regions().length === 1 ? 0 : S.sel;
    if (i < 0) return;
    pushHist();
    S.take.sliceFx[i] = D.defaultFx();
    commitParam(String(i));
  });
  $('#mxCopy', el)?.addEventListener('click', () => {
    if (S.sel < 0) return;
    pushHist();
    const f = fxAt(S.sel);
    S.take.sliceFx = S.take.sliceFx.map(() => ({ ...f, mute: false }));
    saveTakeSoon();
    panelMixer(el);
    toast(`Efeitos da fatia ${S.sel + 1} copiados para todas`);
  });
  $('#mxResetM', el).addEventListener('click', () => {
    pushHist();
    S.take.fx = D.defaultFx();
    commitParam('m');
  });
}

function commitParam(id) {
  saveTakeSoon();
  refreshStrip(id);
  renderFooter();
  restartPlayer();
}

function bindStrip(strip) {
  const id = strip.dataset.strip;
  $('.sh', strip).addEventListener('click', () => {
    if (id === 'm') return;
    S.sel = +id;
    markSel();
    drawWave();
  });
  $('.rev', strip).addEventListener('click', () => {
    pushHist();
    const f = stripFx(id);
    f.reverse = !f.reverse;
    commitParam(id);
  });
  $('.mute', strip)?.addEventListener('click', () => {
    pushHist();
    const f = stripFx(id);
    f.mute = !f.mute;
    commitParam(id);
  });
  $('[data-play]', strip).addEventListener('click', () => {
    if (player && player.tag === (id === 'm' ? 'all' : 'slice' + id)) return stop();
    if (id === 'm') playAll();
    else playSlice(+id);
  });
  $$('.knob', strip).forEach((kn) => bindKnob(kn, id));
  bindFader($('.fader', strip), id);
}

function bindKnob(kn, id) {
  const k = kn.dataset.k;
  const p = PARAMS[k];
  const lbl = $('.kl', kn);
  const setV = (v) => {
    v = Math.round(D.clamp(v, p.min, p.max) / p.step) * p.step;
    v = +v.toFixed(4);
    const f = stripFx(id);
    p.set(f, v);
    $('svg', kn).outerHTML = knobSvg(p, v);
    lbl.textContent = p.fmt(v);
    kn.setAttribute('aria-valuenow', v);
    kn.setAttribute('aria-valuetext', p.fmt(v));
    kn.title = `${p.label}: ${p.fmt(v)}`;
    if (player) stop(false);
  };
  let drag = null;
  kn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    kn.setPointerCapture(e.pointerId);
    pushHist();
    drag = { y: e.clientY, v: p.get(stripFx(id)), moved: false, playing: player ? player.tag : null };
    kn.classList.add('active');
    lbl.textContent = p.fmt(drag.v);
    e.preventDefault();
    kn.focus({ preventScroll: true });
  });
  kn.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const range = p.max - p.min;
    const dy = drag.y - e.clientY;
    if (Math.abs(dy) > 1) drag.moved = true;
    setV(drag.v + (dy * range) / (e.shiftKey ? 600 : 140));
  });
  const end = () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    kn.classList.remove('active');
    lbl.textContent = p.fmt(p.get(stripFx(id)));
    if (!d.moved) S.hist.pop();
    else finishParam(id, d.playing);
  };
  kn.addEventListener('pointerup', end);
  kn.addEventListener('pointercancel', end);
  kn.addEventListener('dblclick', () => {
    pushHist();
    setV(p.def);
    lbl.textContent = p.fmt(p.get(stripFx(id)));
    finishParam(id, null);
  });
  kn.addEventListener('wheel', (e) => {
    e.preventDefault();
    pushHist();
    setV(p.get(stripFx(id)) + (e.deltaY < 0 ? 1 : -1) * p.step * (e.shiftKey ? 1 : k.startsWith('fade') ? 10 : 1));
    clearTimeout(kn._wt);
    kn._wt = setTimeout(() => {
      lbl.textContent = p.fmt(p.get(stripFx(id)));
      finishParam(id, null);
    }, 500);
  }, { passive: false });
  kn.addEventListener('keydown', (e) => {
    const dir = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    pushHist();
    setV(p.get(stripFx(id)) + dir * p.step * (e.shiftKey ? 10 : k.startsWith('fade') ? 10 : 1));
    finishParam(id, null);
    lbl.textContent = p.fmt(p.get(stripFx(id)));
  });
}

function finishParam(id, wasPlaying) {
  saveTakeSoon();
  renderFooter();
  updateStaticMeter(id);
  if (id !== 'm') updateStaticMeter('m');
  const s = $(`.strip[data-strip="${id}"]`);
  if (s && id !== 'm') {
    // bolinha de efeito nos pads
    const pad = $(`.pad[data-i="${id}"]`);
    if (pad) pad.outerHTML = padHtml(regions()[+id], +id);
  }
  if (wasPlaying) {
    if (wasPlaying === 'all') playAll();
    else if (wasPlaying.startsWith('slice')) playSlice(+wasPlaying.slice(5));
  }
}

function bindFader(fd, id, opts = {}) {
  const get = opts.get || (() => stripFx(id).gain);
  const set =
    opts.set ||
    ((db) => {
      stripFx(id).gain = db;
    });
  const onDone = opts.onDone || ((wasPlaying) => finishParam(id, wasPlaying));
  const cap = $('.cap', fd);
  const dbEl = fd.closest('.strip').querySelector('.db');
  const show = (db) => {
    cap.style.top = faderTop(db) + 'px';
    dbEl.textContent = dbFmt(db);
    fd.setAttribute('aria-valuenow', db);
    fd.title = `Volume: ${dbFmt(db)} (duplo clique: 0 dB)`;
  };
  const setDb = (db) => {
    db = Math.round(D.clamp(db, DB_MIN, DB_MAX) * 10) / 10;
    set(db);
    show(db);
    if (!opts.live && player) stop(false);
    opts.onChange?.(db);
  };
  let drag = null;
  fd.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    fd.setPointerCapture(e.pointerId);
    if (!opts.noHist) pushHist();
    const r = fd.getBoundingClientRect();
    const capY = r.top + faderTop(get());
    const grab = Math.abs(e.clientY - capY) <= 8;
    drag = { y: e.clientY, v: get(), playing: player ? player.tag : null };
    if (!grab) {
      const t = 1 - (e.clientY - r.top - 4) / (FADER_H - 8);
      setDb(DB_MIN + D.clamp(t, 0, 1) * (DB_MAX - DB_MIN));
      drag.v = get();
    }
    e.preventDefault();
    fd.focus({ preventScroll: true });
  });
  fd.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dy = drag.y - e.clientY;
    setDb(drag.v + (dy * (DB_MAX - DB_MIN)) / ((FADER_H - 8) * (e.shiftKey ? 4 : 1)));
  });
  const end = () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    onDone(d.playing);
  };
  fd.addEventListener('pointerup', end);
  fd.addEventListener('pointercancel', end);
  fd.addEventListener('dblclick', () => {
    if (!opts.noHist) pushHist();
    setDb(0);
    onDone(null);
  });
  fd.addEventListener('wheel', (e) => {
    e.preventDefault();
    setDb(get() + (e.deltaY < 0 ? 0.5 : -0.5));
    clearTimeout(fd._wt);
    fd._wt = setTimeout(() => onDone(null), 500);
  }, { passive: false });
  fd.addEventListener('keydown', (e) => {
    const dir = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    if (!opts.noHist) pushHist();
    setDb(get() + dir * (e.shiftKey ? 0.1 : 1));
    onDone(null);
  });
}

// ---------- stems ----------
function setStems(st) {
  S.stems = st;
  const mix = st.mix || {};
  S.stemMix = Object.fromEntries(D.STEMS.map((k) => [k, { gain: 1, solo: false, mute: false, ...(mix[k] || {}) }]));
}
const toDb = (g) => (g > 0 ? Math.max(DB_MIN, 20 * Math.log10(g)) : DB_MIN);
const toGain = (db) => (db <= DB_MIN + 0.05 ? 0 : Math.pow(10, db / 20));

function panelStems(el) {
  const t = S.take;
  const len = t.trim.end - t.trim.start;
  if (S.sep) {
    el.innerHTML = `
      <div class="card">
        <div class="row"><b>Separando ${fmtTime(Math.min(len, MAX_STEM_SEC))}</b><span class="grow"></span><span class="muted tnum" id="sepPct">${Math.round(S.sep.progress * 100)}%</span></div>
        <div class="prog" style="margin:8px 0"><i id="sepBar" style="width:${(S.sep.progress * 100).toFixed(1)}%"></i></div>
        <div class="row"><span class="hint">Pode continuar editando: a separação roda em segundo plano.</span><span class="grow"></span><button class="btn warn" id="sepCancel">Cancelar</button></div>
      </div>`;
    $('#sepCancel', el).addEventListener('click', cancelSep);
    return;
  }
  if (!S.stems) {
    el.innerHTML = `
      <div class="card">
        <div style="margin-bottom:6px">Separa o trecho cortado em <span class="acc">vozes</span>, <span class="acc">bateria</span>, <span class="acc">baixo</span> e <span class="acc">outros</span>.</div>
        <div class="hint" style="margin-bottom:10px">Até 5 min por vez. Separação por processamento de sinal, no seu computador, sem IA e sem download: rápida, mas com algum vazamento entre as partes. Funciona melhor em gravação estéreo.</div>
        <div class="row"><button class="btn pri" id="sepGo">Separar stems</button>${len > MAX_STEM_SEC ? `<span class="muted">Só os primeiros 5 min</span>` : ''}</div>
      </div>`;
    $('#sepGo', el).addEventListener('click', startSep);
    return;
  }
  const st = S.stems;
  const stale = Math.abs(st.start - t.trim.start) > 1e-3 || Math.abs(st.end - Math.min(t.trim.end, t.trim.start + MAX_STEM_SEC)) > 1e-3;
  const strip = (k) => {
    const m = S.stemMix[k];
    const db = toDb(m.gain);
    return `<div class="strip" data-stem="${k}">
      <button class="sh" tabindex="-1">${STEM_NAMES[k]}</button>
      <div class="tgls"><button class="tg solo ${m.solo ? 'on' : ''}" title="Solo">S</button><button class="tg mute ${m.mute ? 'on' : ''}" title="Mudo">M</button></div>
      ${faderHtml('st-' + k, db, STEM_NAMES[k])}
      <div class="db">${dbFmt(db)}</div>
      <button class="tg play" data-play="stem-${k}" title="Tocar">${I.play}</button>
      <div class="tgls">
        <span class="drag" draggable="true" data-stemdrag="${k}" title="Arraste para fora" style="height:20px;padding:0 5px">${I.grip}</span>
        <button class="tg" data-stemsave="${k}" title="Salvar">${I.save}</button>
      </div>
    </div>`;
  };
  el.innerHTML = `
    ${stale ? `<div class="row"><span class="muted">Stems de ${fmtTime(st.start)} a ${fmtTime(st.end)} · o corte mudou depois</span><button class="btn" id="sepRedo">Separar de novo</button></div>` : ''}
    <div class="mixer">
      <div class="strips">${D.STEMS.map(strip).join('')}</div>
      <div class="mix-side">
        <div class="caption">Mix dos stems</div>
        <div class="row nowrap"><div class="meter" data-meter="mix" style="height:60px;width:8px"><i></i></div><button class="btn pri" id="stemMix" data-play="mix">${I.play} Tocar mix</button></div>
        <button class="btn" id="stemSaveAll">${I.save} Salvar todos</button>
        <button class="btn" id="stemUse" title="Abre o mix atual como uma gravação nova">Abrir mix como nova</button>
        <span class="grow"></span>
        <button class="btn warn" id="stemDel">${I.trash} Apagar stems</button>
      </div>
    </div>`;
  $('#sepRedo', el)?.addEventListener('click', startSep);
  const segs = [{ outStart: 0, outDur: st.end - st.start, inStart: st.start, inEnd: st.end }];
  $$('.strip[data-stem]', el).forEach((row) => {
    const k = row.dataset.stem;
    const m = S.stemMix[k];
    bindFader($('.fader', row), 'st-' + k, {
      noHist: true,
      live: true,
      get: () => toDb(m.gain),
      set: (db) => (m.gain = toGain(db)),
      onChange: () => liveStemGain(),
      onDone: () => saveStemMixSoon(),
    });
    $('.solo', row).addEventListener('click', (e) => {
      m.solo = !m.solo;
      e.currentTarget.classList.toggle('on', m.solo);
      liveStemGain();
      saveStemMixSoon();
    });
    $('.mute', row).addEventListener('click', (e) => {
      m.mute = !m.mute;
      e.currentTarget.classList.toggle('on', m.mute);
      liveStemGain();
      saveStemMixSoon();
    });
    $('[data-play]', row).addEventListener('click', () => {
      if (player && player.tag === 'stem-' + k) return stop();
      play(st.parts[k], st.sampleRate, { tag: 'stem-' + k, loop: S.take.loop, segs, meters: ['st-' + k] });
    });
    const dr = $('[data-stemdrag]', row);
    dr.addEventListener('pointerdown', () => prepDrag(dr, () => stemJob(k)));
    dr.addEventListener('dragstart', dragStart);
    $('[data-stemsave]', row).addEventListener('click', async () => {
      const job = stemJob(k);
      try {
        await saveJob(job);
        toast('Salvo em Downloads/' + job.path);
      } catch (err) {
        toast('Não deu para salvar: ' + (err?.message || ''), true);
      }
    });
  });
  $('#stemMix', el).addEventListener('click', () => {
    if (player && player.tag === 'mix') return stop();
    playStemMix();
  });
  $('#stemSaveAll', el).addEventListener('click', async () => {
    let dir = '';
    setStatus(isMp3() ? 'Codificando MP3…' : 'Salvando…');
    try {
      for (const k of D.STEMS) {
        const job = stemJob(k);
        dir = job.dir;
        await saveJob(job);
      }
      setStatus('');
      toast(`${D.STEMS.length} arquivos salvos em Downloads/${dir}/`);
    } catch (err) {
      setStatus('Erro', 'err');
      toast('Não deu para salvar: ' + (err?.message || ''), true);
    }
  });
  $('#stemUse', el).addEventListener('click', async () => {
    const chs = stemMixChs();
    const id = DB.newId();
    const dur = chs[0].length / st.sampleRate;
    const take = {
      ...S.take,
      id,
      name: S.take.name + ' (mix)',
      createdAt: Date.now(),
      length: chs[0].length,
      duration: dur,
      trim: { start: 0, end: dur },
      cuts: [],
      sliceFx: [D.defaultFx()],
      fx: D.defaultFx(),
      overview: D.overview(chs, 600),
    };
    await DB.putAudio(id, st.sampleRate, chs);
    await DB.putTake(take);
    await openTake(id);
    toast('Mix aberto como gravação nova');
  });
  $('#stemDel', el).addEventListener('click', async () => {
    stop(false);
    await DB.deleteStems(S.take.id);
    S.stems = null;
    panelStems(el);
    postSize();
  });
}

// O mix toca cada stem num ganho próprio, para os faders mexerem ao vivo.
let stemGains = null;
function playStemMix() {
  const st = S.stems;
  stop(false);
  const ctx = ac();
  const t0 = ctx.currentTime + 0.02;
  const srcs = [];
  stemGains = {};
  for (const k of D.STEMS) {
    const src = ctx.createBufferSource();
    src.buffer = toBuffer(st.parts[k], st.sampleRate);
    src.loop = S.take.loop;
    const g = ctx.createGain();
    src.connect(g).connect(analyser);
    stemGains[k] = g;
    src.start(t0);
    srcs.push(src);
  }
  liveStemGain();
  const dur = st.end - st.start;
  const main = srcs[0];
  // um objeto que se comporta como uma fonte só
  const group = {
    loop: S.take.loop,
    stop: () => srcs.forEach((s) => s.stop()),
    set onended(fn) {
      main.onended = fn;
    },
  };
  Object.defineProperty(group, 'loop', { set: (v) => srcs.forEach((s) => (s.loop = v)), get: () => main.loop });
  player = { src: group, t0, dur, loop: S.take.loop, segs: [{ outStart: 0, outDur: dur, inStart: st.start, inEnd: st.end }], tag: 'mix', meters: ['mix'] };
  main.onended = () => {
    if (player?.tag !== 'mix') return;
    player = null;
    clearMeters();
    updatePlayUi();
    drawWave();
  };
  updatePlayUi();
  tick();
}
function liveStemGain() {
  if (!stemGains) return;
  const anySolo = D.STEMS.some((k) => S.stemMix[k].solo);
  for (const k of D.STEMS) {
    const m = S.stemMix[k];
    const g = m.mute || (anySolo && !m.solo) ? 0 : m.gain;
    stemGains[k].gain.setTargetAtTime(g, ac().currentTime, 0.01);
  }
}
function stemMixChs() {
  const st = S.stems;
  const anySolo = D.STEMS.some((k) => S.stemMix[k].solo);
  const first = st.parts[D.STEMS[0]];
  const out = first.map((c) => new Float32Array(c.length));
  for (const k of D.STEMS) {
    const m = S.stemMix[k];
    if (m.mute || (anySolo && !m.solo)) continue;
    st.parts[k].forEach((c, ci) => {
      const o = out[ci];
      for (let i = 0; i < c.length; i++) o[i] += c[i] * m.gain;
    });
  }
  return out;
}
let stemMixTimer = null;
function saveStemMixSoon() {
  const st = S.stems;
  if (!st) return;
  st.mix = S.stemMix;
  clearTimeout(stemMixTimer);
  stemMixTimer = setTimeout(() => DB.putStems(st).catch(() => {}), 400);
}

function startSep() {
  const t = S.take;
  const start = t.trim.start;
  const end = Math.min(t.trim.end, start + MAX_STEM_SEC);
  const chs = D.region(S.chs, S.sr, start, end);
  const w = new Worker((window.PICOTE_BASE || '') + 'lib/stems-worker.js');
  const takeId = t.id;
  S.sep = { progress: 0, worker: w };
  renderPanel();
  setStatus('Separando stems…');
  w.onmessage = async (e) => {
    const d = e.data;
    if (d.progress !== undefined) {
      if (!S.sep) return;
      S.sep.progress = d.progress;
      const b = $('#sepBar');
      if (b) b.style.width = (d.progress * 100).toFixed(1) + '%';
      const p = $('#sepPct');
      if (p) p.textContent = Math.round(d.progress * 100) + '%';
      return;
    }
    w.terminate();
    S.sep = null;
    setStatus('');
    if (d.error) {
      toast('Erro na separação: ' + d.error, true);
      if (S.take?.id === takeId) renderPanel();
      return;
    }
    const rec = { id: takeId, sampleRate: S.sr, start, end, parts: d.stems, mix: Object.fromEntries(D.STEMS.map((k) => [k, { gain: 1, solo: false, mute: false }])) };
    await DB.putStems(rec);
    if (S.take?.id === takeId) {
      setStems(rec);
      if (S.panel === 'stems') renderPanel();
      toast('Stems prontos');
    }
  };
  w.postMessage({ chs, sr: S.sr }, chs.map((c) => c.buffer));
}
function cancelSep() {
  S.sep?.worker.terminate();
  S.sep = null;
  setStatus('');
  renderPanel();
}

// ---------- arquivos ----------
function folder() {
  return safeName(S.settings.folder, 'Picote');
}
function baseName() {
  return safeName(S.take?.name, 'Picote');
}
const isMp3 = () => S.settings.format === 'mp3';
const ext = () => (isMp3() ? 'mp3' : 'wav');
const mime = (path) => (/\.mp3$/i.test(path) ? 'audio/mpeg' : /\.mid$/i.test(path) ? 'audio/midi' : 'audio/wav');
// MP3 vai no máximo a 48 kHz
const outRate = () => (isMp3() ? Math.min(48000, +S.settings.rate || 44100) : +S.settings.rate || 44100);

// Um "job" é o áudio já pronto (efeitos aplicados) + onde salvar. A codificação vem depois.
function prepChs(chs, sr) {
  let x = chs;
  if (S.settings.channels === 'mono' && x.length > 1) x = [D.mixdown(x)];
  return D.resample(x, sr, outRate());
}
function encodeSync(job) {
  const x = prepChs(job.chs, job.sr);
  return isMp3() ? D.encodeMp3(x, outRate(), +S.settings.kbps || 320) : D.encodeWav(x, outRate(), +S.settings.bits || 16);
}
// MP3 longo é codificado num worker, para a interface não travar.
function encodeAsync(job) {
  if (!isMp3() || job.chs[0].length / job.sr < 15) return Promise.resolve(encodeSync(job));
  const x = prepChs(job.chs, job.sr).map((c) => c.slice());
  return new Promise((resolve, reject) => {
    const w = new Worker((window.PICOTE_BASE || '') + 'lib/encode-worker.js');
    w.onmessage = (e) => {
      w.terminate();
      if (e.data.error) reject(new Error(e.data.error));
      else resolve(e.data.bytes);
    };
    w.onerror = (e) => {
      w.terminate();
      reject(new Error(e.message || 'erro no MP3'));
    };
    w.postMessage({ chs: x, sr: outRate(), kbps: +S.settings.kbps || 320 }, x.map((c) => c.buffer));
  });
}
function wholeJob() {
  const { chs } = renderWhole();
  const name = `${baseName()}.${ext()}`;
  return { chs, sr: S.sr, path: `${folder()}/${name}`, name, dir: folder() };
}
function sliceJob(i) {
  const { chs } = renderSlice(i);
  const dir = `${folder()}/${baseName()}`;
  const name = `${baseName()} ${String(i + 1).padStart(2, '0')}.${ext()}`;
  return { chs, sr: S.sr, path: `${dir}/${name}`, name, dir };
}
function stemJob(k) {
  const st = S.stems;
  const m = S.stemMix[k];
  const chs = m.gain !== 1 ? st.parts[k].map((c) => c.map((v) => v * m.gain)) : st.parts[k];
  const dir = `${folder()}/${baseName()}`;
  const name = `${baseName()} - ${STEM_NAMES[k]}.${ext()}`;
  return { chs, sr: st.sampleRate, path: `${dir}/${name}`, name, dir };
}
async function saveJob(job) {
  const bytes = await encodeAsync(job);
  await download(bytes, job.path);
}
async function download(bytes, path) {
  const blob = new Blob([bytes], { type: mime(path) });
  const url = URL.createObjectURL(blob);
  try {
    if (HAS_EXT && chrome.downloads?.download) {
      await chrome.downloads.download({ url, filename: path, conflictAction: 'uniquify', saveAs: false });
    } else {
      const a = document.createElement('a');
      a.href = url;
      a.download = path.split('/').pop();
      a.click();
    }
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}
async function saveWhole() {
  if (!S.take) return;
  setStatus(isMp3() ? 'Codificando MP3…' : 'Salvando…');
  await new Promise((r) => setTimeout(r, 10));
  try {
    const job = wholeJob();
    await saveJob(job);
    setStatus('');
    toast('Salvo em Downloads/' + job.path);
  } catch (err) {
    setStatus('Erro', 'err');
    toast('Não deu para salvar: ' + (err?.message || ''), true);
  }
}
async function saveSlices() {
  const regs = regions();
  setStatus(isMp3() ? 'Codificando MP3…' : 'Salvando…');
  await new Promise((r) => setTimeout(r, 10));
  let dir = '';
  try {
    for (let i = 0; i < regs.length; i++) {
      const job = sliceJob(i);
      dir = job.dir;
      await saveJob(job);
    }
    setStatus('');
    toast(`${regs.length} fatias salvas em Downloads/${dir}/`);
  } catch (err) {
    setStatus('Erro', 'err');
    toast('Não deu para salvar: ' + (err?.message || ''), true);
  }
}

// Arrastar para fora do navegador (área de trabalho ou DAW).
// O arquivo tem de estar pronto antes do dragstart, então é montado no pointerdown.
function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function prepDrag(el, make) {
  try {
    const job = make();
    if (isMp3() && job.chs[0].length / job.sr > 30) {
      el._dl = null;
      return;
    }
    const bytes = encodeSync(job);
    if (bytes.length > 40 * 1048576) {
      el._dl = null;
      return;
    }
    const m = mime(job.name);
    el._dl = `${m}:${job.name}:data:${m};base64,${b64(bytes)}`;
  } catch {
    el._dl = null;
  }
}
function dragStart(e) {
  const dl = e.currentTarget._dl;
  if (!dl) {
    e.preventDefault();
    toast('Grande demais para arrastar: use Salvar', true);
    return;
  }
  e.dataTransfer.effectAllowed = 'copy';
  e.dataTransfer.setData('DownloadURL', dl);
}

// ---------- onda e régua ----------
let peakCache = null;
function viewRange() {
  const t = S.take;
  if (!S.vw) return [0, t.duration];
  return [Math.max(0, S.vw[0]), Math.min(t.duration, S.vw[1])];
}
function drawWave() {
  const cv = $('#wave');
  if (!cv || !S.take) return;
  const { ctx, w, h } = fitCanvas(cv);
  const t = S.take;
  const [v0, v1] = viewRange();
  const X = (sec) => ((sec - v0) / (v1 - v0)) * w;
  const cols = Math.max(1, Math.floor(w));
  const key = `${v0}|${v1}|${cols}`;
  if (!peakCache || peakCache.key !== key) peakCache = { key, ...D.peaks(S.mono, v0 * S.sr, v1 * S.sr, cols) };
  const WAVE = css('--wave');
  const DIM = css('--wave-dim');
  const FLAG = css('--flag');
  ctx.fillStyle = css('--scr');
  ctx.fillRect(0, 0, w, h);
  const xs = X(t.trim.start);
  const xe = X(t.trim.end);
  // o trecho cortado ganha fundo azul-petróleo, como a região do sampler
  ctx.fillStyle = css('--sel');
  ctx.fillRect(xs, 0, xe - xs, h);
  const regs = regions();
  if (S.sel >= 0 && regs[S.sel] && regs.length > 1) {
    ctx.fillStyle = css('--sel-hi');
    ctx.fillRect(X(regs[S.sel].start), 0, X(regs[S.sel].end) - X(regs[S.sel].start), h);
  }
  const top = 16;
  const mid = Math.round(top + (h - top) / 2);
  const amp = (h - top) / 2 - 3;
  ctx.fillStyle = 'rgba(255,255,255,.08)';
  ctx.fillRect(0, mid, w, 1);
  for (let x = 0; x < cols; x++) {
    const a = peakCache.maxs[x] * amp;
    const b = -peakCache.mins[x] * amp;
    ctx.fillStyle = x >= xs && x <= xe ? WAVE : DIM;
    ctx.fillRect(x, mid - a, 1, Math.max(1, a + b));
  }
  // fatias
  ctx.font = '11px ' + css('--font');
  ctx.textBaseline = 'middle';
  regs.forEach((r, i) => {
    const x = Math.round(X(r.start)) + 0.5;
    if (i > 0) {
      ctx.strokeStyle = 'rgba(0,0,0,.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    if (regs.length > 1) {
      const label = String(i + 1);
      const wl = ctx.measureText(label).width + 8;
      const rw = X(r.end) - X(r.start);
      if (rw >= wl + 2 || i === S.sel) {
        ctx.fillStyle = i === S.sel ? WAVE : '#b9b9b9';
        ctx.fillRect(x, 0, wl, 13);
        ctx.fillStyle = '#111';
        ctx.fillText(label, x + 4, 7);
      }
      if (fxAt(i).mute) {
        ctx.fillStyle = 'rgba(0,0,0,.6)';
        ctx.fillRect(X(r.start), top, X(r.end) - X(r.start), h - top);
      }
    }
  });
  // bordas do corte: linha clara com bandeirinha
  ctx.fillStyle = FLAG;
  ctx.fillRect(Math.round(xs), 0, 1, h);
  ctx.fillRect(Math.round(xe) - 1, 0, 1, h);
  ctx.beginPath();
  ctx.moveTo(xs, h - 12);
  ctx.lineTo(xs + 9, h - 6);
  ctx.lineTo(xs, h);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(xe, h - 12);
  ctx.lineTo(xe - 9, h - 6);
  ctx.lineTo(xe, h);
  ctx.fill();
  // cabeça de leitura ou cursor
  const ph = playheadTime();
  if (ph !== null) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(Math.round(X(ph)), 0, 1, h);
  } else {
    ctx.fillStyle = 'rgba(255,255,255,.5)';
    const xc = Math.round(X(S.cursor));
    for (let y = 0; y < h; y += 4) ctx.fillRect(xc, y, 1, 2);
  }
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Régua no topo, com a barra do corte (como a chave de loop do Ableton).
function drawRuler() {
  const cv = $('#ruler');
  if (!cv || !S.take) return;
  const { ctx, w, h } = fitCanvas(cv);
  const t = S.take;
  const [v0, v1] = viewRange();
  const span = v1 - v0;
  const X = (sec) => ((sec - v0) / span) * w;
  ctx.fillStyle = css('--scr');
  ctx.fillRect(0, 0, w, h);
  const xs = X(t.trim.start);
  const xe = X(t.trim.end);
  // barra do corte com bandeirinhas nas pontas
  ctx.fillStyle = t.loop ? css('--wave') : css('--flag');
  ctx.fillRect(xs, 5, xe - xs, t.loop ? 3 : 1);
  ctx.beginPath();
  ctx.moveTo(xs, 0);
  ctx.lineTo(xs + 10, 6);
  ctx.lineTo(xs, 12);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(xe, 0);
  ctx.lineTo(xe - 10, 6);
  ctx.lineTo(xe, 12);
  ctx.fill();
  const steps = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  const major = steps.find((s) => (w / span) * s >= 80) || 600;
  const minor = major / 4;
  ctx.font = '11px ' + css('--font');
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  for (let s = Math.ceil(v0 / minor) * minor; s <= v1 + 1e-9; s += minor) {
    const x = Math.round(X(s)) + 0.5;
    const big = Math.abs(s / major - Math.round(s / major)) < 1e-6;
    ctx.fillStyle = big ? '#5a5a5a' : '#333';
    ctx.fillRect(x, big ? h - 14 : h - 5, 1, big ? 14 : 5);
    if (big) {
      ctx.fillStyle = '#8a8a8a';
      const label = major < 1 ? s.toFixed(major < 0.1 ? 2 : 1) : fmtShort(s);
      ctx.fillText(label, x + 3, h - 5);
    }
  }
  drawOverviewStrip();
}

// Visão geral: a gravação inteira em miniatura, com a janela do zoom (como no Ableton).
function drawOverviewStrip() {
  const cv = $('#ovw');
  if (!cv || !S.take) return;
  const { ctx, w, h } = fitCanvas(cv);
  const t = S.take;
  if (!S.ovw) S.ovw = t.overview && t.overview.length ? t.overview : D.overview(S.chs, 600);
  const ov = S.ovw;
  const X = (sec) => (sec / t.duration) * w;
  ctx.fillStyle = '#161616';
  ctx.fillRect(0, 0, w, h);
  const xs = X(t.trim.start);
  const xe = X(t.trim.end);
  ctx.fillStyle = 'rgba(11,111,122,.55)';
  ctx.fillRect(xs, 0, xe - xs, h);
  const mid = h / 2;
  const WAVE = css('--wave');
  const DIM = css('--wave-dim');
  for (let x = 0; x < w; x++) {
    const v = ov[Math.floor((x / w) * ov.length)] || 0;
    const hh = Math.max(1, v * (h - 4));
    ctx.fillStyle = x >= xs && x <= xe ? WAVE : DIM;
    ctx.globalAlpha = 0.75;
    ctx.fillRect(x, mid - hh / 2, 1, hh);
  }
  ctx.globalAlpha = 1;
  if (S.vw) {
    const [v0, v1] = viewRange();
    const a = X(v0);
    const b = Math.max(a + 3, X(v1));
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.fillRect(0, 0, a, h);
    ctx.fillRect(b, 0, w - b, h);
    ctx.strokeStyle = '#e6e6e6';
    ctx.lineWidth = 1;
    ctx.strokeRect(Math.round(a) + 0.5, 0.5, Math.round(b - a) - 1, h - 1);
  }
  const ph = playheadTime();
  ctx.fillStyle = '#fff';
  ctx.fillRect(Math.round(X(ph ?? S.cursor)), 0, 1, h);
}

// Arrastar para cima ou para baixo dá zoom; para os lados, rola. O ponto agarrado fica
// embaixo do mouse (régua) ou a janela segue o mouse (visão geral).
function zoomDrag(e, el, mode) {
  const r = el.getBoundingClientRect();
  const fx = (cx) => D.clamp((cx - r.left) / r.width, 0, 1);
  const [v0, v1] = viewRange();
  const span0 = v1 - v0;
  const dur = S.take.duration;
  const grab = mode === 'ruler' ? v0 + fx(e.clientX) * span0 : fx(e.clientX) * dur;
  const off = mode === 'ovw' && grab >= v0 && grab <= v1 ? grab - (v0 + v1) / 2 : 0;
  return {
    x0: e.clientX,
    y0: e.clientY,
    moved: false,
    move(ev) {
      if (!this.moved && Math.hypot(ev.clientX - this.x0, ev.clientY - this.y0) < 3) return false;
      this.moved = true;
      const span = D.clamp(span0 * Math.pow(2, -(ev.clientY - this.y0) / 60), minSpan(), dur);
      if (mode === 'ruler') {
        const a = grab - fx(ev.clientX) * span;
        setZoom(a, a + span);
      } else {
        const c = fx(ev.clientX) * dur - off;
        setZoom(c - span / 2, c + span / 2);
      }
      return true;
    },
  };
}
function bindOverview() {
  const cv = $('#ovw');
  if (!cv) return;
  let drag = null;
  cv.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    cv.setPointerCapture(e.pointerId);
    drag = zoomDrag(e, cv, 'ovw');
    if (S.vw) drag.move({ clientX: e.clientX + 3, clientY: e.clientY }) && drag.move({ clientX: e.clientX, clientY: e.clientY });
  });
  cv.addEventListener('pointermove', (e) => drag && drag.move(e));
  const end = () => (drag = null);
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('dblclick', toggleZoom);
  bindWheel(cv, true);
}
// Ctrl + rodinha (ou pinça no trackpad) dá zoom no ponto do mouse; rodinha para os lados rola.
// Na régua e na visão geral, a rodinha sozinha já dá zoom.
function bindWheel(el, plainZooms) {
  el.addEventListener(
    'wheel',
    (e) => {
      if (!S.take) return;
      const r = el.getBoundingClientRect();
      const [v0, v1] = viewRange();
      const span = v1 - v0;
      const horiz = Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey;
      if (horiz) {
        if (!S.vw) return;
        e.preventDefault();
        scrollView(((e.shiftKey ? e.deltaY : e.deltaX) / r.width) * span);
        return;
      }
      if (!plainZooms && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const at = el.id === 'ovw' ? ((e.clientX - r.left) / r.width) * S.take.duration : v0 + ((e.clientX - r.left) / r.width) * span;
      zoomBy(Math.pow(2, e.deltaY / (e.deltaMode === 1 ? 6 : 240)), at);
    },
    { passive: false },
  );
}

function bindRuler() {
  const cv = $('#ruler');
  let drag = null;
  const tAt = (e) => {
    const r = cv.getBoundingClientRect();
    const [v0, v1] = viewRange();
    return D.clamp(v0 + ((e.clientX - r.left) / r.width) * (v1 - v0), 0, S.take.duration);
  };
  const pps = () => {
    const [v0, v1] = viewRange();
    return cv.clientWidth / (v1 - v0);
  };
  const inBar = (e) => e.clientY - cv.getBoundingClientRect().top <= 13;
  cv.addEventListener('pointerdown', (e) => {
    const t = tAt(e);
    const tk = S.take;
    cv.setPointerCapture(e.pointerId);
    if (!inBar(e)) {
      // embaixo da barra do corte: lupa (clique só põe o cursor)
      drag = { kind: 'zoom', z: zoomDrag(e, cv, 'ruler'), t };
      return;
    }
    pushHist();
    const near = (x) => Math.abs(x - t) * pps() <= 7;
    if (near(tk.trim.start)) drag = { kind: 'start' };
    else if (near(tk.trim.end)) drag = { kind: 'end' };
    else if (t > tk.trim.start && t < tk.trim.end) drag = { kind: 'move', off: t - tk.trim.start, len: tk.trim.end - tk.trim.start };
    else drag = { kind: 'cursor' };
    drag.oldRegs = regions();
    drag.oldFx = tk.sliceFx.slice();
    drag.oldCuts = tk.cuts.slice();
    drag.oldStart = tk.trim.start;
    if (drag.kind === 'cursor') {
      S.hist.pop();
      S.cursor = t;
      updateBar();
      drawWave();
      drag = null;
    }
  });
  cv.addEventListener('pointermove', (e) => {
    const tk = S.take;
    const t = tAt(e);
    if (!drag) {
      const near = (x) => Math.abs(x - t) * pps() <= 7;
      cv.style.cursor = !inBar(e) ? 'zoom-in' : near(tk.trim.start) || near(tk.trim.end) ? 'ew-resize' : t > tk.trim.start && t < tk.trim.end ? 'grab' : 'pointer';
      return;
    }
    if (drag.kind === 'zoom') {
      drag.z.move(e);
      return;
    }
    if (drag.kind === 'start') tk.trim.start = Math.min(t, tk.trim.end - 0.005);
    else if (drag.kind === 'end') tk.trim.end = Math.max(t, tk.trim.start + 0.005);
    else if (drag.kind === 'move') {
      const s = D.clamp(t - drag.off, 0, tk.duration - drag.len);
      tk.trim.start = s;
      tk.trim.end = s + drag.len;
      // os cortes andam junto
      tk.cuts = drag.oldCuts.map((c) => c + (s - drag.oldStart));
    }
    drawWave();
    drawRuler();
    renderInfo();
  });
  const end = () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.kind === 'zoom') {
      if (!d.z.moved) {
        S.cursor = d.t;
        updateBar();
        drawWave();
        drawRuler();
      }
      return;
    }
    const tk = S.take;
    if (d.kind === 'move') {
      // mesmo conteúdo deslocado: os efeitos das fatias ficam
      tk.cuts = tk.cuts.filter((c) => c > tk.trim.start + 1e-3 && c < tk.trim.end - 1e-3);
      if (tk.cuts.length !== d.oldCuts.length) remapFx(d.oldRegs, d.oldFx);
    } else {
      tk.cuts = tk.cuts.filter((c) => c > tk.trim.start + 1e-3 && c < tk.trim.end - 1e-3).sort((a, b) => a - b);
      remapFx(d.oldRegs, d.oldFx);
    }
    afterEdit();
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('dblclick', (e) => !inBar(e) && toggleZoom());
  bindWheel(cv, true);
}

function bindWave() {
  const cv = $('#wave');
  bindWheel(cv, false);
  let drag = null;
  const tAt = (e) => {
    const r = cv.getBoundingClientRect();
    const [v0, v1] = viewRange();
    return D.clamp(v0 + ((e.clientX - r.left) / r.width) * (v1 - v0), 0, S.take.duration);
  };
  const pps = () => {
    const [v0, v1] = viewRange();
    return cv.clientWidth / (v1 - v0);
  };
  cv.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const t = tAt(e);
    const tk = S.take;
    const near = (x) => Math.abs(x - t) * pps() <= 7;
    cv.setPointerCapture(e.pointerId);
    S.cursor = t;
    if (near(tk.trim.start)) drag = { kind: 'start' };
    else if (near(tk.trim.end)) drag = { kind: 'end' };
    else {
      const ci = tk.cuts.findIndex((c) => near(c));
      if (ci >= 0) drag = { kind: 'cut', ci };
      else if (S.panel !== 'corte' && regions().length > 1) {
        const i = regions().findIndex((r) => t >= r.start && t < r.end);
        drag = { kind: 'none' };
        if (i >= 0) {
          playSlice(i);
          if (S.panel === 'mixer') $(`.strip[data-strip="${i}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      } else drag = { kind: 'sel', anchor: t, x0: e.clientX };
    }
    if (drag.kind === 'start' || drag.kind === 'end' || drag.kind === 'cut') {
      pushHist();
      drag.oldRegs = regions();
      drag.oldFx = S.take.sliceFx.slice();
    }
    if (player && player.tag === 'all') stop(false);
    updateBar();
    drawWave();
  });
  cv.addEventListener('pointermove', (e) => {
    const t = tAt(e);
    const tk = S.take;
    if (!drag) {
      const near = (x) => Math.abs(x - t) * pps() <= 7;
      cv.style.cursor = near(tk.trim.start) || near(tk.trim.end) || tk.cuts.some(near) ? 'ew-resize' : S.panel !== 'corte' && regions().length > 1 ? 'pointer' : 'crosshair';
      return;
    }
    if (drag.kind === 'start') tk.trim.start = Math.min(t, tk.trim.end - 0.005);
    else if (drag.kind === 'end') tk.trim.end = Math.max(t, tk.trim.start + 0.005);
    else if (drag.kind === 'cut') tk.cuts[drag.ci] = D.clamp(t, tk.trim.start + 0.005, tk.trim.end - 0.005);
    else if (drag.kind === 'sel') {
      if (Math.abs(e.clientX - drag.x0) < 4) return;
      if (!drag.pushed) {
        pushHist();
        drag.pushed = true;
        drag.oldRegs = regions();
        drag.oldFx = tk.sliceFx.slice();
      }
      tk.trim.start = Math.min(drag.anchor, t);
      tk.trim.end = Math.max(drag.anchor + 0.005, t);
    } else return;
    drawWave();
    drawRuler();
    renderInfo();
  });
  const end = () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.oldRegs) {
      const tk = S.take;
      tk.cuts = tk.cuts.filter((c) => c > tk.trim.start + 1e-3 && c < tk.trim.end - 1e-3).sort((a, b) => a - b);
      remapFx(d.oldRegs, d.oldFx);
      afterEdit();
    }
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('dblclick', (e) => addCut(tAt(e)));
}

// ---------- biblioteca ----------
let libCache = null;
let libUsage = null;
async function renderLib() {
  $('#main').innerHTML = `
    <div class="sec row nowrap">
      <input type="search" id="libQ" placeholder="Buscar por nome ou site" value="${esc(S.libQuery)}" style="flex:1" aria-label="Buscar" />
      <select id="libSort" aria-label="Ordenar">
        <option value="new">Mais novos</option><option value="old">Mais antigos</option><option value="name">Nome</option><option value="dur">Duração</option>
      </select>
      ${MODE !== 'tab' ? `<button class="btn" id="libTab" title="Abrir numa aba">Abrir numa aba</button>` : ''}
      <button class="btn" id="libBack">Voltar</button>
    </div>
    <div class="lib-scroll"><div class="lib-table" id="libList"><div class="sec hint">Carregando…</div></div></div>
    <div class="sec hint" id="libUsage"></div>`;
  $('#libSort').value = S.libSort;
  $('#libQ').addEventListener('input', (e) => {
    S.libQuery = e.target.value;
    fillLib();
  });
  $('#libQ').addEventListener('keydown', (e) => e.stopPropagation());
  $('#libSort').addEventListener('change', (e) => {
    S.libSort = e.target.value;
    fillLib();
  });
  $('#libBack').addEventListener('click', back);
  $('#libTab')?.addEventListener('click', () => openInTab(null, 'lib'));
  libCache = await DB.listTakes().catch(() => []);
  libUsage = await DB.usage().catch(() => null);
  fillLib();
}
function fillLib() {
  const box = $('#libList');
  if (!box) return;
  box.classList.toggle('narrow', document.body.clientWidth < 600);
  const q = fold(S.libQuery).trim();
  const all = (libCache || []).filter((x) => !q || fold(x.name).includes(q) || fold(x.site).includes(q));
  const sorters = {
    new: (a, b) => b.createdAt - a.createdAt,
    old: (a, b) => a.createdAt - b.createdAt,
    name: (a, b) => fold(a.name).localeCompare(fold(b.name)),
    dur: (a, b) => b.duration - a.duration,
  };
  all.sort(sorters[S.libSort] || sorters.new);
  const u = $('#libUsage');
  if (u) {
    const tot = (libCache || []).reduce((a, x) => a + (x.duration || 0), 0);
    const mb = libUsage ? libUsage.usage / 1048576 : 0;
    u.textContent = `${(libCache || []).length} gravações · ${fmtShort(tot)} no total${mb ? ` · ${mb < 1024 ? mb.toFixed(0) + ' MB' : (mb / 1024).toFixed(1) + ' GB'} usados` : ''}`;
  }
  if (!all.length) {
    box.innerHTML = `<div class="sec hint">${libCache?.length ? 'Nada encontrado.' : 'Nenhuma gravação ainda. Abra uma aba com som e aperte gravar.'}</div>`;
    postSize();
    return;
  }
  let html = `<div class="lib-head"><span></span><span>Nome</span><span class="col-site">Site</span><span class="col-bpm">BPM</span><span class="col-key">Tom</span><span>Duração</span><span class="col-age">Quando</span><span></span></div>`;
  if (S.libSort === 'new' || S.libSort === 'old') {
    const now = new Date();
    const day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const group = (ts) => (ts >= day0 ? 'Hoje' : ts >= day0 - 86400000 ? 'Ontem' : ts >= day0 - 6 * 86400000 ? 'Esta semana' : 'Antes');
    let last = '';
    for (const x of all) {
      const g = group(x.createdAt);
      if (g !== last) {
        html += `<div class="lib-group">${g}</div>`;
        last = g;
      }
      html += libRow(x);
    }
  } else html += all.map(libRow).join('');
  box.innerHTML = html;
  bindLibRows(box);
  postSize();
}
function libRow(x) {
  const confirm = S.libConfirm === x.id;
  return `<div class="lib-row ${S.take?.id === x.id ? 'cur' : ''}" tabindex="0" data-id="${x.id}" role="button" aria-label="${esc(x.name)}">
    <canvas data-ov="${x.id}"></canvas>
    <span class="t">${esc(x.name)}</span>
    <span class="c col-site">${esc(x.site || '')}</span>
    <span class="c col-bpm">${x.bpm ? Math.round(x.bpm) : '—'}</span>
    <span class="c col-key">${esc(x.key?.short || '—')}</span>
    <span class="c">${fmtShort(x.trim ? x.trim.end - x.trim.start : x.duration)}</span>
    <span class="c col-age">${age(x.createdAt)}</span>
    <span class="acts"><button class="btn ghost" data-save="${x.id}" title="Salvar">${I.save}</button><button class="btn ghost ${confirm ? 'on' : ''}" data-del="${x.id}" title="Apagar">${confirm ? 'Apagar?' : I.trash}</button></span>
  </div>`;
}
function bindLibRows(box) {
  $$('.lib-row', box).forEach((row) => {
    const id = row.dataset.id;
    const x = (libCache || []).find((y) => y.id === id);
    if (x?.overview) drawOverview($('canvas', row), x);
    const open = () => (S.isolated ? openInTab(id) : openTake(id));
    row.addEventListener('click', (e) => {
      if (!e.target.closest('button')) open();
    });
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target === row) open();
    });
  });
  $$('[data-del]', box).forEach((b) =>
    b.addEventListener('click', async () => {
      const id = b.dataset.del;
      if (S.libConfirm !== id) {
        S.libConfirm = id;
        b.textContent = 'Apagar?';
        b.classList.add('on');
        setTimeout(() => {
          if (S.libConfirm === id) {
            S.libConfirm = null;
            b.innerHTML = I.trash;
            b.classList.remove('on');
          }
        }, 3000);
        return;
      }
      S.libConfirm = null;
      await DB.deleteTake(id);
      if (S.take?.id === id) {
        stop(false);
        S.take = null;
      }
      libCache = (libCache || []).filter((y) => y.id !== id);
      libUsage = await DB.usage().catch(() => null);
      if (S.view === 'lib') fillLib();
      else renderRecent();
      toast('Apagado');
    }),
  );
  $$('[data-save]', box).forEach((b) =>
    b.addEventListener('click', async () => {
      const id = b.dataset.save;
      const prev = { take: S.take, chs: S.chs, sr: S.sr, mono: S.mono };
      const [take, audio] = await Promise.all([DB.getTake(id), DB.getAudio(id)]);
      if (!take || !audio) return;
      S.take = normalizeTake(take);
      S.chs = audio.data;
      S.sr = audio.sampleRate;
      const job = wholeJob();
      Object.assign(S, prev);
      try {
        await saveJob(job);
        toast('Salvo em Downloads/' + job.path);
      } catch (err) {
        toast('Não deu para salvar: ' + (err?.message || ''), true);
      }
    }),
  );
}
function drawOverview(cv, x) {
  const { ctx, w, h } = fitCanvas(cv);
  ctx.clearRect(0, 0, w, h);
  const ov = x.overview;
  const mid = h / 2;
  const s = x.trim ? x.trim.start / x.duration : 0;
  const e = x.trim ? x.trim.end / x.duration : 1;
  const WAVE = css('--wave');
  const DIM = css('--wave-dim');
  for (let i = 0; i < w; i++) {
    const f = i / w;
    const v = ov[Math.floor(f * ov.length)] || 0;
    const hh = Math.max(1, v * (h - 2));
    ctx.fillStyle = f >= s && f <= e ? WAVE : DIM;
    ctx.fillRect(i, mid - hh / 2, 1, hh);
  }
}

// ---------- ajustes ----------
function renderSet() {
  const s = S.settings;
  const seg = (key, opts) =>
    `<div class="seg">${opts.map(([v, l]) => `<button class="btn ${String(s[key]) === String(v) ? 'on' : ''}" data-set="${key}" data-v="${v}">${l}</button>`).join('')}</div>`;
  $('#main').innerHTML = `
    <div class="form">
      <span class="lbl">Formato</span>${seg('format', [['wav', 'WAV'], ['mp3', 'MP3']])}
      <span class="lbl">Taxa</span><div class="row">${seg('rate', [[44100, '44,1 kHz'], [48000, '48 kHz'], [96000, '96 kHz']])}${s.format === 'mp3' && +s.rate > 48000 ? '<span class="muted">MP3 vai até 48 kHz</span>' : ''}</div>
      ${
        s.format === 'mp3'
          ? `<span class="lbl">Qualidade</span>${seg('kbps', [[128, '128k'], [192, '192k'], [256, '256k'], [320, '320k']])}`
          : `<span class="lbl">Bits</span>${seg('bits', [[16, '16'], [24, '24'], [32, '32 float']])}`
      }
      <span class="lbl">Canais</span>${seg('channels', [['stereo', 'Estéreo'], ['mono', 'Mono']])}
      <span class="lbl">Pasta</span><div class="row nowrap"><span class="muted">Downloads/</span><input type="text" id="setFolder" value="${esc(s.folder)}" style="flex:1" aria-label="Pasta" /></div>
      <span class="lbl">Silêncio</span>${seg('autoTrim', [[true, 'Cortar começo e fim'], [false, 'Manter']])}
      <span class="lbl">Ao parar</span>${seg('openEditor', [[true, 'Abrir o editor'], [false, 'Só salvar']])}
    </div>
    <div class="sec">
      <div class="card">
        <div class="caption" style="margin-bottom:6px">Atalhos</div>
        <div class="hint" style="line-height:1.9">
          <kbd>Alt+Shift+S</kbd> gravador na página · <kbd>Alt+Shift+R</kbd> grava/para<br>
          <kbd>Espaço</kbd> toca · <kbd>L</kbd> loop · <kbd>Z</kbd> <kbd>+</kbd> <kbd>−</kbd> zoom · <kbd>S</kbd> corta · <kbd>1</kbd>…<kbd>9</kbd> fatias · <kbd>E</kbd> mixer · <kbd>Ctrl+Z</kbd> desfaz · <kbd>Ctrl+S</kbd> salva
        </div>
        ${HAS_EXT ? `<div class="row" style="margin-top:8px"><button class="btn" id="setKeys">Trocar atalhos</button></div>` : ''}
      </div>
    </div>
    <div class="sec hint">Para a DAW: adicione a pasta Downloads/${esc(s.folder)} ao navegador de arquivos da DAW uma vez (Ableton: Places; FL Studio: Options › File settings). Cada salvar aparece lá.<br>MP3 feito pelo LAME (lamejs, licença LGPL) · lame.sourceforge.io</div>
    <div class="sec row"><button class="btn" id="setBack">Voltar</button></div>`;
  $$('[data-set]').forEach((b) =>
    b.addEventListener('click', async () => {
      const k = b.dataset.set;
      let v = b.dataset.v;
      if (v === 'true' || v === 'false') v = v === 'true';
      else if (/^\d+$/.test(v)) v = +v;
      S.settings[k] = v;
      await saveSettings();
      renderSet();
      renderFooter();
    }),
  );
  $('#setFolder').addEventListener('change', async (e) => {
    S.settings.folder = safeName(e.target.value, 'Picote');
    await saveSettings();
    renderSet();
    renderFooter();
  });
  $('#setFolder').addEventListener('keydown', (e) => e.stopPropagation());
  $('#setKeys')?.addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
  $('#setBack').addEventListener('click', back);
  postSize();
}

function setRangeFill(inp) {
  const p = ((inp.value - inp.min) / (inp.max - inp.min)) * 100;
  inp.style.setProperty('--p', p + '%');
}

// ---------- rodapé ----------
function renderFooter() {
  const s = S.settings;
  const chips = isMp3()
    ? [`MP3 ${+s.kbps || 320}k`, rateStr(outRate()), s.channels === 'mono' ? 'mono' : 'estéreo']
    : ['WAV', rateStr(+s.rate), s.bits === 32 ? '32 float' : s.bits + ' bits', s.channels === 'mono' ? 'mono' : 'estéreo'];
  const chipHtml = chips.map((c) => `<span class="chip">${c}</span>`).join('');
  const el = $('#ftr');
  if (S.view === 'edit' && S.take) {
    el.innerHTML = `
      <span class="file" title="Downloads/${esc(folder())}/${esc(baseName())}.${ext()}">${esc(baseName())}.${ext()}</span>
      ${chipHtml}
      <span class="drag" id="dragAll" draggable="true" title="Arraste para a área de trabalho ou para a DAW">${I.grip} Arraste</span>
      <button class="btn pri" id="btnSave" title="Ctrl+S">${I.save} Salvar</button>`;
    const d = $('#dragAll');
    d.addEventListener('pointerdown', () => prepDrag(d, wholeJob));
    d.addEventListener('dragstart', dragStart);
    $('#btnSave').addEventListener('click', saveWhole);
  } else {
    el.innerHTML = `<span class="file muted">Downloads/${esc(folder())}</span>${chipHtml}`;
  }
}

// ---------- tamanho do iframe na página ----------
let lastSize = '';
function postSize() {
  if (MODE !== 'dock' || FLOAT) return;
  requestAnimationFrame(() => {
    const folded = document.body.classList.contains('folded');
    const w = folded ? 420 : S.view === 'edit' && !isSimple() ? 840 : S.view === 'lib' ? 760 : 440;
    const h = Math.min(document.getElementById('app').scrollHeight, 920);
    const k = w + 'x' + h;
    if (k === lastSize) return;
    lastSize = k;
    parent.postMessage({ picote: 'size', w, h }, '*');
  });
}
function openInTab(takeId, view) {
  if (!HAS_EXT) return;
  const q = new URLSearchParams({ mode: 'tab' });
  if (takeId) q.set('take', takeId);
  if (view) q.set('view', view);
  chrome.tabs.create({ url: chrome.runtime.getURL('app.html') + '?' + q });
  if (MODE === 'popup') window.close();
}

// ---------- teclado ----------
document.addEventListener('keydown', (e) => {
  const tag = e.target.tagName;
  if (tag === 'INPUT' && e.target.type !== 'range') return;
  if (tag === 'SELECT') return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && k === 'z') {
    e.preventDefault();
    undo(e.shiftKey);
    return;
  }
  if (mod && k === 'y') {
    e.preventDefault();
    undo(true);
    return;
  }
  if (mod && k === 's') {
    e.preventDefault();
    saveWhole();
    return;
  }
  if (mod || e.altKey) return;
  if (e.key === 'Escape') {
    if (S.view === 'lib' || S.view === 'set' || S.view === 'ouvir') back();
    else if (player) stop();
    else if (MODE === 'dock') toggleFold();
    return;
  }
  if (S.view !== 'edit' || !S.take) {
    if (k === 'r' && MODE !== 'tab') toggleRec();
    return;
  }
  if (isSimple()) {
    if (e.key === ' ' && tag !== 'BUTTON') {
      e.preventDefault();
      player ? stop() : playAll();
    } else if (k === 'r' && MODE !== 'tab') toggleRec();
    return;
  }
  const regs = regions();
  if (e.key === ' ') {
    if (tag === 'BUTTON') return;
    e.preventDefault();
    playAll();
  } else if (k === 'l') toggleLoop();
  else if (k === 'z') toggleZoom();
  else if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') zoomBy(0.5);
  else if (e.key === '-' || e.code === 'NumpadSubtract') zoomBy(2);
  else if (k === 's') {
    const t = playheadTime() ?? S.cursor;
    addCut(t);
  } else if (/^Digit\d$/.test(e.code)) {
    const d = +e.code.slice(5);
    const i = (d === 0 ? 9 : d - 1) + (e.shiftKey ? 10 : 0);
    if (regs[i]) {
      e.preventDefault();
      playSlice(i);
      drawWave();
    }
  } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    if (regs.length < 2 || e.target.closest('.knob, .fader')) return;
    e.preventDefault();
    S.sel = (S.sel + (e.key === 'ArrowRight' ? 1 : -1) + regs.length) % regs.length;
    markSel();
    drawWave();
    $(`.strip[data-strip="${S.sel}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  } else if (e.key === 'Enter' && tag !== 'BUTTON') {
    if (S.sel >= 0) playSlice(S.sel);
  } else if (k === 'e') {
    S.panel = 'mixer';
    if (S.sel < 0 && regs.length > 1) S.sel = 0;
    renderEdit();
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    removeCutForSel();
  } else if (k === 'r' && MODE !== 'tab') toggleRec();
});

function toggleFold() {
  document.body.classList.toggle('folded');
  lastSize = '';
  postSize();
}

// ---------- mensagens ----------
function bindMessages() {
  if (!HAS_EXT) return;
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.target === 'offscreen') return;
    if (msg.type === 'rec-level') {
      if (MODE === 'dock' && msg.tabId !== S.tabId) return;
      const r = S.rec;
      const wasRec = r.recording;
      r.recording = true;
      r.elapsed = msg.elapsed;
      r.peaks = msg.peaks;
      r.peak = msg.peak;
      r.bpm = msg.bpm;
      r.key = msg.key;
      r.camelot = msg.camelot;
      r.site = msg.site || '';
      if (!wasRec && S.view !== 'rec') {
        stop(false);
        setView('rec');
      } else updateRecUi();
    } else if (msg.type === 'state') {
      const wasListening = S.listen.listening;
      applyState(msg.state);
      if (S.view === 'ouvir' || wasListening !== S.listen.listening) {
        updateOuvir();
        updateBar();
      }
      if (!msg.state.recording && S.rec.recording) {
        S.rec.recording = false;
        updateRecUi();
      }
    } else if (msg.type === 'analysis') {
      if (!S.listen.listening) return;
      S.listen.result = msg.data;
      updateOuvir();
      if (!S.rec.recording && S.view !== 'edit') updateBar();
    } else if (msg.type === 'rec-saved') {
      if (MODE === 'dock' && msg.tabId !== S.tabId) return;
      if (MODE === 'tab') {
        if (S.view === 'lib') renderLib();
        return;
      }
      // quem parou pelo botão já abriu; aqui cobre o atalho Alt+Shift+R
      setTimeout(() => {
        if (S.take?.id === msg.takeId || S.isolated) return;
        if (S.settings.openEditor || isSimple()) openTake(msg.takeId);
        else renderRec();
      }, 150);
    } else if (msg.type === 'rec-empty') {
      if (MODE !== 'tab') toast('Só silêncio: nada foi salvo', true);
    }
  });
  window.addEventListener('message', (e) => {
    if (MODE !== 'dock') return;
    // na aba livre quem manda é a página por trás da janela, não a janela (parent)
    if (e.data?.picote === 'open-take' && typeof e.data.takeId === 'string' && (e.source === parent || FLOAT)) openTake(e.data.takeId);
    if (e.source !== parent) return;
    if (e.data?.picote === 'float-fail') toast('Este navegador não abre a janela livre (precisa do Chrome 116 ou mais novo)', true);
  });
}

// ---------- barra ----------
function bindBar() {
  $('#tPlay').addEventListener('click', playAll);
  $('#tStop').addEventListener('click', () => {
    if (player) stop();
    else if (S.take) {
      S.cursor = S.take.trim.start;
      updateBar();
      drawWave();
    }
  });
  $('#tRec').addEventListener('click', () => {
    if (document.body.classList.contains('folded')) toggleFold();
    toggleRec();
  });
  $('#tLoop').addEventListener('click', toggleLoop);
  $('#btnSimple').addEventListener('click', toggleSimple);
  $('#btnOuvir').addEventListener('click', () => (S.view === 'ouvir' ? back() : setView('ouvir')));
  $('#btnLib').addEventListener('click', () => (S.view === 'lib' ? back() : setView('lib')));
  $('#btnSet').addEventListener('click', () => (S.view === 'set' ? back() : setView('set')));
  $('#btnFold').addEventListener('click', toggleFold);
  $('#btnFloat').addEventListener('click', async () => {
    stop(false);
    await saveTakeNow();
    const takeId = S.view === 'edit' && S.take ? S.take.id : null;
    parent.postMessage({ picote: FLOAT ? 'unfloat' : 'float', takeId, wide: S.view === 'edit' && !isSimple() }, '*');
  });
  $('#btnClose').addEventListener('click', () => {
    stop(false);
    parent.postMessage({ picote: 'close' }, '*');
  });
  if (MODE === 'dock' && !FLOAT) {
    const hdr = $('#hdr');
    let last = null;
    hdr.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      last = { x: e.screenX, y: e.screenY };
      hdr.setPointerCapture(e.pointerId);
    });
    hdr.addEventListener('pointermove', (e) => {
      if (!last) return;
      const dx = e.screenX - last.x;
      const dy = e.screenY - last.y;
      if (!dx && !dy) return;
      last = { x: e.screenX, y: e.screenY };
      parent.postMessage({ picote: 'move', dx, dy }, '*');
    });
    const up = () => {
      if (!last) return;
      last = null;
      parent.postMessage({ picote: 'move-end' }, '*');
    };
    hdr.addEventListener('pointerup', up);
    hdr.addEventListener('pointercancel', up);
    hdr.addEventListener('dblclick', (e) => {
      if (!e.target.closest('button')) toggleFold();
    });
  }
}

// Numa página que isola o armazenamento do iframe, a biblioteca aqui seria outra.
async function checkIsolation() {
  if (MODE !== 'dock' || !HAS_EXT) return;
  try {
    const { picoteOriginCheck } = await chrome.storage.local.get('picoteOriginCheck');
    if (!picoteOriginCheck) return;
    const here = await DB.getMeta('origin-check');
    S.isolated = here !== picoteOriginCheck;
  } catch {
    S.isolated = true;
  }
}

// ---------- início ----------
async function init() {
  document.body.classList.add('mode-' + MODE);
  buildShell();
  await loadSettings();
  document.body.classList.toggle('floating', FLOAT);
  document.body.classList.toggle('simple', isSimple());
  $('#btnSimple')?.classList.toggle('on', isSimple());
  $('#btnSimple')?.setAttribute('aria-pressed', isSimple());
  bindBar();
  bindMessages();
  if (MODE === 'popup' && HAS_EXT && !S.tabId) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    S.tabId = tab?.id || null;
  }
  await checkIsolation();
  const st = await send({ type: 'get-state' });
  if (st?.state) {
    applyState(st.state);
    S.listen.result = st.result || null;
  }
  if (st?.state?.recording && (MODE !== 'dock' || st.state.tabId === S.tabId)) {
    S.rec.recording = true;
    S.rec.site = st.state.site;
    S.rec.elapsed = (Date.now() - st.state.startedAt) / 1000;
  }
  const takeId = P.get('take');
  if (takeId && !S.isolated && !S.rec.recording) await openTake(takeId);
  else if (P.get('view') === 'lib' || (MODE === 'tab' && !takeId)) setView('lib');
  else if (P.get('view') === 'ouvir' || (MODE === 'popup' && listenHere() && !S.rec.recording)) setView('ouvir');
  else setView('rec');
  if (MODE === 'dock') new ResizeObserver(postSize).observe($('#app'));
  window.addEventListener('resize', () => {
    peakCache = null;
    drawWave();
    drawRuler();
    drawLive();
    if (S.view === 'lib') fillLib();
  });
}

init();
