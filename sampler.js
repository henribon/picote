'use strict';
// Picote Sampler: a tela Ouvir (tom, BPM e escala, o motor do Ouvidinho), o painel
// Pitch e o MIDI das fatias. Usa o estado e as funções de app.js, carregado logo depois.

// ====================================================================================
// Ouvir
// ====================================================================================
const spoken = (s) => String(s || '').replace(/♯/g, ' sustenido').replace(/♭/g, ' bemol');
const spokenChord = (key) => `${spoken(key.short.replace(/m$/, ''))} ${key.mode === 'minor' ? 'menor' : 'maior'}`;
let ouvPrev = null;
let sim = null; // escuta simulada na prévia, sem extensão

function listenHere() {
  const L = S.listen;
  return L.capturing && L.listening && (!S.tabId || L.tabId === S.tabId);
}

function renderOuvir() {
  const canListen = MODE !== 'tab' || !HAS_EXT;
  $('#main').innerHTML = `
    <div class="clip-head">
      <span class="clip-tag" id="ouvTag"></span>
      <span class="dev-name">Ouvir</span>
      <span class="muted ellip" id="ouvSite"></span>
      <span class="grow"></span>
      <span class="ouv-status" id="ouvStatus"></span>
    </div>
    <div class="dev-body">
      <div class="ouv-screen">
        <div class="ouv-top">
          <div class="ouv-main">
            <div class="ouv-key" id="ouvKey">—</div>
            <div class="ouv-detail" id="ouvDetail"></div>
          </div>
          <div class="ouv-piano" id="ouvPiano" role="img" aria-label="Teclado: nenhuma escala definida"></div>
        </div>
        <div class="ouv-prog" aria-hidden="true"><i id="ouvBar"></i></div>
      </div>
      <div class="params ouv-params">
        <div class="param"><span>BPM</span><div class="row nowrap"><button class="btn" id="ouvHalf" title="Metade: use quando o BPM vier dobrado (180 em vez de 90)" aria-label="BPM pela metade">÷2</button><output class="vbox sm" id="ouvBpm">—</output><button class="btn" id="ouvDbl" title="Dobro: use quando o BPM vier pela metade" aria-label="BPM em dobro">×2</button></div></div>
        <div class="param"><span>Camelot</span><output class="vbox" id="ouvCam">—</output></div>
        <div class="param"><span>Relativa</span><output class="vbox" id="ouvRel">—</output></div>
        <div class="param"><span>Afinação</span><output class="vbox" id="ouvTune">—</output></div>
      </div>
      <div class="row ouv-actions">
        ${canListen ? `<button class="btn pri" id="ouvStart">${I.ear} Ouvir esta aba</button><button class="btn" id="ouvAgain" hidden>Ouvir de novo</button>` : ''}
        <button class="btn" id="ouvStop" hidden>Parar</button>
        <span class="grow"></span>
        <button class="btn" id="ouvCopy" title="Copia o tom e o BPM, como Am (8A) · 128 BPM">Copiar</button>
        <button class="btn" id="ouvMidi" draggable="true" title="Baixa a escala em MIDI, no BPM detectado. Também dá para arrastar para a DAW.">${I.save} MIDI da escala</button>
      </div>
      <div class="hint" id="ouvNote">${canListen ? '' : 'Para ouvir, abra a aba com a música e clique no ícone do Picote Sampler.'}</div>
      <div class="error" id="ouvErr" role="alert" hidden></div>
      <div class="hint ouv-tip">Ouve 8 compassos (16 a 32 s) e define o tom, que fica parado. Dá para gravar ao mesmo tempo: o tom e o BPM vão junto com a gravação. <kbd>Alt+Shift+O</kbd> ouve ou para sem abrir nada.</div>
    </div>
    <p class="sr" id="ouvLive" role="status" aria-live="polite"></p>`;
  buildPiano($('#ouvPiano'));
  $('#ouvStart')?.addEventListener('click', listenStart);
  $('#ouvAgain')?.addEventListener('click', listenAgain);
  $('#ouvStop').addEventListener('click', listenStop);
  $('#ouvCopy').addEventListener('click', listenCopy);
  $('#ouvHalf').addEventListener('click', () => listenBpmMul(0.5));
  $('#ouvDbl').addEventListener('click', () => listenBpmMul(2));
  $('#ouvMidi').addEventListener('click', listenMidi);
  $('#ouvMidi').addEventListener('dragstart', (e) => {
    const m = scaleMidi();
    if (!m) return e.preventDefault();
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('DownloadURL', `audio/midi:${m.name}:data:audio/midi;base64,${b64(m.bytes)}`);
  });
  ouvPrev = null;
  updateOuvir();
}

function buildPiano(box) {
  if (!box) return;
  box.innerHTML = '';
  [0, 2, 4, 5, 7, 9, 11].forEach((pc) => {
    const el = document.createElement('i');
    el.className = 'w';
    el.dataset.pc = pc;
    box.appendChild(el);
  });
  [[1, 1], [3, 2], [6, 4], [8, 5], [10, 6]].forEach(([pc, edge]) => {
    const el = document.createElement('i');
    el.className = 'b';
    el.dataset.pc = pc;
    el.style.left = `calc(${(edge / 7) * 100}% - 6px)`;
    box.appendChild(el);
  });
}

function put(el, shown, said = shown) {
  if (!el) return;
  const sig = `${shown}\n${said}`;
  if (el.dataset.text === sig) return;
  el.dataset.text = sig;
  if (said === shown) {
    el.textContent = shown;
    return;
  }
  const v = document.createElement('span');
  v.setAttribute('aria-hidden', 'true');
  v.textContent = shown;
  const t = document.createElement('span');
  t.className = 'sr';
  t.textContent = said;
  el.replaceChildren(v, t);
}

function updateOuvir() {
  if (S.view !== 'ouvir' || !$('#ouvKey')) return;
  const L = S.listen;
  const capturing = !!L.listening;
  const here = listenHere();
  const r = capturing ? L.result : null;
  const key = r?.key || null;
  const silent = !!r?.silent;
  const listening = capturing && (!r || r.state !== 'locked');

  $('#ouvTag').classList.toggle('off', !capturing);
  put($('#ouvSite'), capturing ? L.site || L.title || '' : '');
  if ($('#ouvStart')) $('#ouvStart').hidden = here;
  if ($('#ouvAgain')) $('#ouvAgain').hidden = !here;
  $('#ouvStop').hidden = !capturing;
  $('#ouvCopy').disabled = !key;
  $('#ouvMidi').disabled = !key;
  $('#ouvMidi').draggable = !!key;

  let status = '';
  if (capturing) status = silent ? 'Sem som' : !key ? 'Ouvindo' : r.state === 'checking' ? 'Conferindo' : 'Tom definido';
  put($('#ouvStatus'), status, status ? `Situação: ${status.toLowerCase()}` : '');
  $('#ouvStatus').className = 'ouv-status' + (key && r.state === 'locked' ? ' ok' : status ? ' busy' : '');

  const keyEl = $('#ouvKey');
  keyEl.classList.toggle('wait', !key);
  if (key) put(keyEl, key.name, `Tom: ${spoken(key.name)}`);
  else if (!capturing) put(keyEl, '—', 'Tom ainda não definido');
  else if (silent) put(keyEl, 'Sem som');
  else put(keyEl, r?.candidate ? `${r.candidate}?` : 'Ouvindo…', 'Ouvindo');

  if (key) put($('#ouvDetail'), `${key.short} · escala de ${key.scaleNames.join(' ')}`, `Cifra: ${spokenChord(key)}. Notas: ${key.scaleNames.map(spoken).join(', ')}.`);
  else if (!capturing) put($('#ouvDetail'), 'Dê play na música e use Ouvir esta aba.');
  else if (silent) put($('#ouvDetail'), 'Dê play na música.');
  else {
    const left = r ? Math.ceil(r.listenLeftSec) : 0;
    put($('#ouvDetail'), left > 0 ? `Definindo o tom, faltam ${left} s` : 'Definindo o tom…', left > 0 ? `Definindo o tom, faltam ${left} segundos` : 'Definindo o tom');
  }

  const scale = new Set(key ? key.scale : []);
  $$('#ouvPiano i').forEach((el) => {
    const pc = +el.dataset.pc;
    el.classList.toggle('on', scale.has(pc));
    el.classList.toggle('tonic', !!key && key.tonic === pc);
  });
  const pl = key ? `Notas da escala: ${key.scaleNames.map(spoken).join(', ')}. Tônica: ${spoken(key.scaleNames[0])}.` : 'Teclado: nenhuma escala definida';
  if ($('#ouvPiano').getAttribute('aria-label') !== pl) $('#ouvPiano').setAttribute('aria-label', pl);

  const bpm = listenBpm(r);
  const mul = S.listen.bpmMul || 1;
  put($('#ouvBpm'), bpm ? String(bpm) : r?.bpmLive ? `${Math.round(r.bpmLive * mul)}?` : '—', bpm ? `${bpm} BPM` : 'BPM ainda não definido');
  $('#ouvHalf').disabled = !(bpm || r?.bpmLive) || mul <= 0.5;
  $('#ouvDbl').disabled = !(bpm || r?.bpmLive) || mul >= 2;
  put($('#ouvCam'), key ? key.camelot : '—');
  put($('#ouvRel'), key ? key.relative : '—', key ? `Relativa: ${spoken(key.relative)}` : 'Relativa: —');
  const cents = key ? r.tuningCents : 0;
  if (key && Math.abs(cents) >= 8) {
    const hz = Math.round(440 * Math.pow(2, cents / 1200));
    put($('#ouvTune'), `Lá ${hz}`, `Afinação de referência: Lá em ${hz} hertz`);
  } else put($('#ouvTune'), key ? 'Lá 440' : '—');

  const bar = $('#ouvBar');
  bar.parentElement.classList.toggle('on', listening && !silent);
  bar.style.width = `${Math.round((r ? r.progress : 0) * 100)}%`;

  const note = $('#ouvNote');
  if (capturing && !here) put(note, `Ouvindo outra aba: ${L.title || L.site || 'sem título'}`);
  else if (MODE !== 'tab' || !HAS_EXT) put(note, '');
  const err = $('#ouvErr');
  err.hidden = !L.error;
  err.textContent = L.error || '';

  announceOuvir(capturing, r);
}

function announce(text) {
  const el = $('#ouvLive');
  if (!el) return;
  el.textContent = '';
  setTimeout(() => (el.textContent = text), 60);
}

function announceOuvir(capturing, r) {
  const now = { capturing, connected: !!r, key: r?.key?.short || null, checking: r?.state === 'checking', silent: !!r?.silent, bpm: listenBpm(r) };
  const was = ouvPrev;
  ouvPrev = now;
  const keyText = () => `${spoken(r.key.name)}${now.bpm ? `, ${now.bpm} BPM` : ''}.`;
  if (!was) {
    if (now.key) announce(`Tom: ${keyText()}`);
    else if (capturing) announce(now.silent ? 'Sem som.' : 'Ouvindo. Aviso quando o tom estiver definido.');
    return;
  }
  if (!capturing) {
    if (was.capturing) announce('Parado.');
    return;
  }
  if (!now.connected) return;
  if (now.key && now.key !== was.key) announce(`Tom definido: ${keyText()}`);
  else if (now.checking && !was.checking) announce('Conferindo se a música mudou.');
  else if (now.key && was.checking && !now.checking) announce(`Tom mantido: ${keyText()}`);
  else if (now.silent && !was.silent) announce('Sem som.');
  else if (now.key && now.bpm && now.bpm !== was.bpm) announce(`${now.bpm} BPM.`);
}

// ÷2 e ×2: o detector às vezes ouve o dobro ou a metade. Vale até ouvir de novo.
function listenBpm(r = S.listen.result) {
  return r?.bpm ? Math.round(r.bpm * (S.listen.bpmMul || 1)) : null;
}
function listenBpmMul(f) {
  S.listen.bpmMul = D.clamp((S.listen.bpmMul || 1) * f, 0.5, 2);
  updateOuvir();
  updateBar();
  const b = listenBpm();
  if (b) announce(`${b} BPM.`);
}

async function listenStart() {
  S.listen.error = '';
  S.listen.bpmMul = 1;
  if (!HAS_EXT) return simStart();
  let tabId = S.tabId;
  if (!tabId) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = tab?.id;
  }
  let streamId;
  const same = S.listen.capturing && S.listen.tabId === tabId;
  if (!same && MODE === 'popup' && chrome.tabCapture?.getMediaStreamId) {
    try {
      streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    } catch {}
  }
  const res = await send({ type: 'listen-start', tabId, streamId });
  if (!res.ok) {
    S.listen.error = res.error || 'Não deu para ouvir esta aba.';
    updateOuvir();
    return;
  }
  applyState(res.state);
  S.listen.result = null;
  updateOuvir();
  updateBar();
}

async function listenAgain() {
  S.listen.result = null;
  S.listen.bpmMul = 1;
  if (!HAS_EXT) {
    sim?.an.reset();
  } else await send({ type: 'listen-reset' });
  ouvPrev = null;
  updateOuvir();
}

async function listenStop() {
  if (!HAS_EXT) return simStop();
  await send({ type: 'listen-stop' });
  S.listen.listening = false;
  S.listen.result = null;
  updateOuvir();
  updateBar();
}

function applyState(st) {
  if (!st) return;
  const L = S.listen;
  L.capturing = !!st.capturing;
  L.listening = !!st.listening;
  L.recording = !!st.recording;
  L.tabId = st.tabId;
  L.site = st.site || '';
  L.title = st.title || '';
  if (!L.listening) L.result = null;
}

function scaleMidi() {
  const r = S.listen.listening ? S.listen.result : null;
  if (!r?.key) return null;
  const bpm = listenBpm(r);
  return { name: PicoteMidi.scaleFileName(r.key, bpm), bytes: PicoteMidi.scaleFile(r.key, bpm), key: r.key };
}

async function listenMidi() {
  const m = scaleMidi();
  if (!m) return;
  await download(m.bytes, `${folder()}/${m.name}`);
  toast(`Salvo em Downloads/${folder()}/${m.name}`);
  announce(`MIDI baixado: escala de ${spoken(m.key.name)}.`);
}

async function listenCopy() {
  const r = S.listen.result;
  if (!r?.key) return;
  const bpm = listenBpm(r);
  const text = `${r.key.short} (${r.key.camelot})${bpm ? ` · ${bpm} BPM` : ''}`;
  const b = $('#ouvCopy');
  try {
    await navigator.clipboard.writeText(text);
    b.textContent = 'Copiado';
    announce(`Copiado: ${spokenChord(r.key)}${bpm ? `, ${bpm} BPM` : ''}.`);
  } catch {
    b.textContent = 'Não copiou';
  }
  setTimeout(() => (b.textContent = 'Copiar'), 1500);
}

// Na prévia (sem extensão) a escuta é feita aqui mesmo, sobre a primeira gravação
// da biblioteca, em velocidade acelerada.
async function simStart() {
  simStop();
  const all = await DB.listTakes().catch(() => []);
  const t = all[0];
  const audio = t && (await DB.getAudio(t.id).catch(() => null));
  if (!audio) {
    S.listen.error = 'Nada para ouvir na prévia.';
    return updateOuvir();
  }
  const mono = D.mixdown(audio.data);
  const an = new Ouvidinho.Analyzer(audio.sampleRate);
  sim = { an, pos: 0, timer: 0 };
  Object.assign(S.listen, { capturing: true, listening: true, tabId: S.tabId, site: t.site, title: t.name, result: null });
  sim.timer = setInterval(() => {
    for (let k = 0; k < 8; k++) {
      if (sim.pos + 4096 > mono.length) sim.pos = 0;
      an.process(mono.subarray(sim.pos, sim.pos + 4096));
      sim.pos += 4096;
    }
    S.listen.result = an.getResult();
    updateOuvir();
    updateBar();
  }, 120);
  updateOuvir();
  updateBar();
}
function simStop() {
  if (sim) clearInterval(sim.timer);
  sim = null;
  Object.assign(S.listen, { capturing: false, listening: false, result: null });
  updateOuvir();
  updateBar();
}

// ====================================================================================
// Pitch: transpõe a gravação inteira (o Master). "Muda o tempo" é como acelerar o disco;
// "Mantém o tempo" muda só o tom. Vale para tocar, Salvar, Arraste e as fatias.
// ====================================================================================
const SLICE_BASE = 36; // C1: a primeira fatia no MIDI das fatias, como no drum rack

// semitons (com fração = cents) do Master, no modo que estiver escolhido
function pitchGet(fx = S.take.fx) {
  return fx.keep ? fx.shift || 0 : 12 * Math.log2(fx.speed || 1);
}
function pitchSet(v, fx = S.take.fx) {
  v = Math.round(D.clamp(v, -24, 24) * 100) / 100;
  if (fx.keep) {
    fx.shift = v;
    fx.speed = 1;
  } else {
    fx.speed = Math.abs(v) < 1e-6 ? 1 : Math.pow(2, v / 12);
    fx.shift = 0;
  }
}
const stFmt = (st) => (st > 0 ? '+' : st < 0 ? '−' : '') + Math.abs(st);
function pitchParts(v) {
  const st = Math.round(v);
  return { st, ct: Math.round((v - st) * 100) };
}
// tônica e modo da gravação; gravações antigas só têm o nome curto (Am, F♯, B♭m)
function keyParts(k) {
  if (!k) return null;
  if (Number.isInteger(k.tonic) && k.mode) return { tonic: k.tonic, mode: k.mode, short: k.short };
  const m = /^([A-G])([#♯b♭]?)(m?)$/.exec(String(k.short || '').trim());
  if (!m) return null;
  const pc = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]] + (/[#♯]/.test(m[2]) ? 1 : m[2] ? -1 : 0);
  return { tonic: (pc + 12) % 12, mode: m[3] ? 'minor' : 'major', short: k.short };
}
// o que muda com o pitch: tom, BPM e duração
function pitchInfo() {
  const t = S.take;
  const fx = t.fx;
  const v = pitchGet();
  const ratio = fx.keep ? 1 : Math.pow(2, v / 12);
  const k = keyParts(t.key);
  let key = null;
  if (k && globalThis.Ouvidinho) {
    const to = Ouvidinho.describeKey((((k.tonic + Math.round(v)) % 12) + 12) % 12, k.mode);
    key = { from: k.short, to: to.short, name: to.name, camelot: to.camelot, same: Math.round(v) % 12 === 0 };
  } else if (k?.short) key = { from: k.short, to: null };
  const regs = regions();
  const dur = regs.length ? regs[regs.length - 1].end - regs[0].start : 0;
  return { v, ratio, key, bpm: t.bpm ? [t.bpm, t.bpm * ratio] : null, dur: [dur, dur / ratio] };
}

let pitchRestart = 0;
function pitchChanged(el, full) {
  saveTakeSoon();
  renderFooter();
  if (full) panelPitch(el);
  else updatePitchOut(el);
  // refazer o som com tom mantido pode levar um instante: espera parar de mexer
  clearTimeout(pitchRestart);
  pitchRestart = setTimeout(restartPlayer, 180);
}

function updatePitchOut(el) {
  const P = pitchInfo();
  const { st, ct } = pitchParts(P.v);
  const box = $('#pitchOut', el);
  if (!box) return;
  const secs = (s) => s.toFixed(2).replace('.', ',') + ' s';
  const lines = [];
  if (P.key?.to) lines.push(P.key.same ? `Tom: ${P.key.from}${Math.round(P.v) ? ' (uma oitava ' + (P.v > 0 ? 'acima' : 'abaixo') + ')' : ''}` : `Tom: ${P.key.from} → <b>${P.key.to}</b> <span class="muted">${P.key.name} · ${P.key.camelot}</span>`);
  else if (P.key) lines.push(`Tom original: ${P.key.from}`);
  if (P.bpm) lines.push(Math.abs(P.ratio - 1) < 1e-6 ? `BPM: ${Math.round(P.bpm[0])} (não muda)` : `BPM: ${Math.round(P.bpm[0])} → <b>${Math.round(P.bpm[1] * 10) / 10}</b>`);
  lines.push(Math.abs(P.ratio - 1) < 1e-6 ? `Duração: ${secs(P.dur[0])} (não muda)` : `Duração: ${secs(P.dur[0])} → <b>${secs(P.dur[1])}</b>`);
  box.innerHTML = `
    <div class="pitch-big"><b>${stFmt(st)}</b><span>st</span>${ct ? `<em>${ct > 0 ? '+' : '−'}${Math.abs(ct)} ct</em>` : ''}</div>
    <div class="pitch-lines">${lines.map((l) => `<div>${l}</div>`).join('')}</div>`;
  const said = `${st === 0 && !ct ? 'Tom original' : `${st} semitons${ct ? ` e ${ct} cents` : ''}`}${P.key?.to && !P.key.same ? `, ${P.key.name}` : ''}`;
  box.setAttribute('aria-label', said);
  const cv = $('#pCtV', el);
  if (cv) cv.textContent = `${ct > 0 ? '+' : ct < 0 ? '−' : ''}${Math.abs(ct)} ct`;
  $('#pZero', el)?.toggleAttribute('disabled', Math.abs(P.v) < 1e-6);
}

function panelPitch(el) {
  if (!el) return;
  const fx = S.take.fx;
  const { ct } = pitchParts(pitchGet());
  el.innerHTML = `
    <div class="pitch">
      <div class="pitch-out" id="pitchOut" role="status" aria-live="polite"></div>
      <div class="params">
        <div class="param"><span>Transpor</span><div class="row nowrap">
          <button class="btn" data-st="-12" title="Uma oitava abaixo">−12</button>
          <button class="btn" data-st="-1" title="Um semitom abaixo">−1</button>
          <button class="btn" data-st="1" title="Um semitom acima">+1</button>
          <button class="btn" data-st="12" title="Uma oitava acima">+12</button>
        </div></div>
        <div class="param"><span>Fino</span><div class="row nowrap">
          <input type="range" id="pCt" min="-50" max="50" step="1" value="${ct}" aria-label="Fino, em cents" />
          <output class="vbox sm" id="pCtV"></output>
        </div></div>
        <div class="param"><span>Tempo</span><div class="seg">
          <button class="btn ${fx.keep ? '' : 'on'}" data-keep="0" title="Mais agudo fica mais rápido, como acelerar o disco">Muda junto</button>
          <button class="btn ${fx.keep ? 'on' : ''}" data-keep="1" title="Muda só o tom; a duração e o BPM ficam iguais">Mantém</button>
        </div></div>
        <div class="param"><span>&nbsp;</span><button class="btn" id="pZero">Zerar</button></div>
      </div>
    </div>
    <div class="hint">Vale para tocar (<kbd>Espaço</kbd>), Salvar, Arraste e as fatias. É o mesmo Tom do Master, no Mixer.</div>`;
  $$('[data-st]', el).forEach((b) =>
    b.addEventListener('click', () => {
      pushHist();
      pitchSet(pitchGet() + +b.dataset.st);
      pitchChanged(el);
    }),
  );
  const rng = $('#pCt', el);
  let dragging = false;
  rng.addEventListener('input', () => {
    if (!dragging) pushHist();
    dragging = true;
    pitchSet(Math.round(pitchGet()) + +rng.value / 100);
    pitchChanged(el);
  });
  rng.addEventListener('change', () => (dragging = false));
  rng.addEventListener('dblclick', () => {
    pushHist();
    pitchSet(Math.round(pitchGet()));
    pitchChanged(el, true);
  });
  $$('[data-keep]', el).forEach((b) =>
    b.addEventListener('click', () => {
      const keep = b.dataset.keep === '1';
      if (!!fx.keep === keep) return;
      pushHist();
      const v = pitchGet();
      fx.keep = keep;
      pitchSet(v);
      pitchChanged(el, true);
    }),
  );
  $('#pZero', el).addEventListener('click', () => {
    pushHist();
    pitchSet(0);
    pitchChanged(el, true);
  });
  updatePitchOut(el);
  postSize();
}

function sliceMidi() {
  const regs = regions();
  if (regs.length < 2) return null;
  const name = `${baseName()} - fatias.mid`;
  const bytes = PicoteMidi.slicesFile(regs, S.take.bpm ? Math.round(S.take.bpm) : 120, { origin: S.take.trim.start, baseNote: SLICE_BASE, name: baseName() });
  return { name, bytes };
}
async function saveSliceMidi() {
  const m = sliceMidi();
  if (!m) return;
  const path = `${folder()}/${baseName()}/${m.name}`;
  await download(m.bytes, path);
  toast('Salvo em Downloads/' + path);
}
