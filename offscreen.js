// Documento offscreen: abre o som de uma aba, devolve para os alto-falantes e
// alimenta o analisador de tom e BPM (o motor do Ouvidinho). Em cima dessa
// mesma escuta, grava em memória quando pedido e salva na biblioteca ao parar.
let ctx = null;
let stream = null;
let analyzer = null;
let timer = null;
let tickN = 0;
let meta = null;
let settings = {};
let lastLevel = 0;
// gravação
let recording = false;
let chunksL = [];
let chunksR = [];
let frames = 0;
let livePeaks = [];
let pendingPeak = 0;
let pendingRms = 0;
let pendingN = 0;
let maxAbs = 0;

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen') return false;
  const reply = (p) => {
    Promise.resolve()
      .then(p)
      .then(sendResponse, (err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  };
  switch (msg.type) {
    case 'open':
      return reply(async () => {
        try {
          await open(msg);
          return { ok: true };
        } catch (err) {
          teardown();
          throw err;
        }
      });
    case 'rec-begin':
      return reply(() => {
        if (!ctx) return { ok: false, error: 'Sem som da aba.' };
        meta = msg.meta || meta;
        settings = msg.settings || settings;
        beginRec();
        return { ok: true };
      });
    case 'rec-end':
      return reply(() => endRec());
    case 'reset':
      analyzer?.reset();
      sendResponse({ ok: true });
      return false;
    case 'close':
      teardown();
      sendResponse({ ok: true });
      return false;
    default:
      return false;
  }
});

async function open({ streamId, meta: m, settings: s }) {
  teardown();
  meta = m;
  settings = s || {};
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
    video: false,
  });
  ctx = new AudioContext({ latencyHint: 'playback' });
  await ctx.audioWorklet.addModule('rec-worklet.js');
  const source = ctx.createMediaStreamSource(stream);
  source.connect(ctx.destination); // a aba continua tocando
  const tap = new AudioWorkletNode(ctx, 'picote-rec', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
    channelCount: 2,
    channelCountMode: 'explicit',
  });
  const mute = ctx.createGain();
  mute.gain.value = 0;
  source.connect(tap);
  tap.connect(mute).connect(ctx.destination);

  analyzer = new Ouvidinho.Analyzer(ctx.sampleRate);
  tap.port.onmessage = (e) => onChunk(e.data.l, e.data.r);

  const [track] = stream.getAudioTracks();
  track?.addEventListener('ended', () => {
    chrome.runtime.sendMessage({ type: 'capture-ended' }).catch(() => {});
  });
  if (ctx.state === 'suspended') await ctx.resume();

  tickN = 0;
  timer = setInterval(report, 100);
}

function onChunk(l, r) {
  const mono = new Float32Array(l.length);
  let pk = 0;
  let sq = 0;
  for (let i = 0; i < l.length; i++) {
    const v = 0.5 * (l[i] + r[i]);
    mono[i] = v;
    const a = Math.max(Math.abs(l[i]), Math.abs(r[i]));
    if (a > pk) pk = a;
    sq += v * v;
  }
  lastLevel = Math.max(pk, lastLevel * 0.7);
  analyzer?.process(mono);
  if (!recording) return;
  chunksL.push(l);
  chunksR.push(r);
  frames += l.length;
  if (pk > maxAbs) maxAbs = pk;
  pendingPeak = Math.max(pendingPeak, pk);
  pendingRms += sq;
  pendingN += l.length;
  livePeaks.push(pk);
}

function report() {
  if (!ctx) return;
  tickN++;
  const r = analyzer?.getResult();
  // a cada 250 ms, o resultado completo da escuta (tom, BPM, afinação…)
  if (tickN % 3 === 0 && r) {
    chrome.runtime.sendMessage({ type: 'analysis', data: { ...r, level: lastLevel }, tabId: meta?.tabId }).catch(() => {});
  }
  if (!recording) return;
  const rms = pendingN ? Math.sqrt(pendingRms / pendingN) : 0;
  chrome.runtime
    .sendMessage({
      type: 'rec-level',
      elapsed: frames / ctx.sampleRate,
      peak: pendingPeak,
      rms,
      peaks: livePeaks.slice(-400),
      total: livePeaks.length,
      bpm: r?.bpm || r?.bpmLive || null,
      key: r?.key ? r.key.short : r?.candidate || null,
      camelot: r?.key ? r.key.camelot : null,
      site: meta?.site,
      tabId: meta?.tabId,
    })
    .catch(() => {});
  pendingPeak = 0;
  pendingRms = 0;
  pendingN = 0;
}

function beginRec() {
  recording = true;
  chunksL = [];
  chunksR = [];
  frames = 0;
  livePeaks = [];
  maxAbs = 0;
  pendingPeak = 0;
  pendingRms = 0;
  pendingN = 0;
}

function concat(chunks, n) {
  const out = new Float32Array(n);
  let o = 0;
  for (const c of chunks) {
    out.set(c.subarray(0, Math.min(c.length, n - o)), o);
    o += c.length;
    if (o >= n) break;
  }
  return out;
}

async function endRec() {
  if (!ctx || !recording) return { ok: true, takeId: null };
  recording = false;
  const sr = ctx.sampleRate;
  const result = analyzer?.getResult();
  const n = frames;
  const L = concat(chunksL, n);
  const R = concat(chunksR, n);
  const peak = maxAbs;
  const m = meta;
  chunksL = [];
  chunksR = [];
  frames = 0;

  // silêncio do começo ao fim: nada é salvo
  if (n < sr * 0.05 || peak < 1e-4) {
    chrome.runtime.sendMessage({ type: 'rec-empty' }).catch(() => {});
    return { ok: true, takeId: null, empty: true };
  }

  const mono = settings.channels === 'mono';
  const data = mono ? [PicoteDSP.mixdown([L, R])] : [L, R];
  const id = PicoteDB.newId();
  const duration = n / sr;
  let trim = { start: 0, end: duration };
  if (settings.autoTrim !== false) trim = PicoteDSP.silenceTrim(data, sr, -50);

  const key = result?.key || null;
  const take = {
    id,
    name: cleanTitle(m?.title, m?.site) || 'Gravação',
    site: m?.site || '',
    url: m?.url || '',
    createdAt: Date.now(),
    sampleRate: sr,
    channels: data.length,
    length: n,
    duration,
    trim,
    loop: false,
    slices: [],
    sliceFx: {},
    fx: PicoteDSP.defaultFx(),
    bpm: result?.bpm || result?.bpmLive || null,
    key: key
      ? { short: key.short, name: key.name, camelot: key.camelot, tonic: key.tonic, mode: key.mode }
      : result?.candidate
        ? { short: result.candidate }
        : null,
    overview: PicoteDSP.overview(data, 600),
  };
  await PicoteDB.putAudio(id, sr, data);
  await PicoteDB.putTake(take);
  chrome.runtime.sendMessage({ type: 'rec-saved', takeId: id, tabId: m?.tabId }).catch(() => {});
  return { ok: true, takeId: id };
}

function cleanTitle(title, site) {
  let t = (title || '').replace(/^\(\d+\)\s*/, '');
  t = t.replace(/\s*[-|–—·]\s*(YouTube|SoundCloud|Spotify|Bandcamp|Instagram|TikTok|Vimeo|Twitch)\s*$/i, '');
  t = t.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) t = site || '';
  return t.slice(0, 60);
}

function teardown() {
  clearInterval(timer);
  timer = null;
  recording = false;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  ctx?.close().catch(() => {});
  ctx = null;
  analyzer = null;
  chunksL = [];
  chunksR = [];
  frames = 0;
  lastLevel = 0;
}
