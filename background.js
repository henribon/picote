// Service worker do Picote Sampler: guarda o estado da escuta e da gravação,
// cria o documento offscreen que ouve a aba, mostra/esconde o sampler na página
// e cuida do selo do ícone (tempo de gravação ou tom da música).
importScripts('lib/db.js');

const OFFSCREEN_URL = 'offscreen.html';
const NAME = 'Picote Sampler';
// capturing: a aba está sendo ouvida; listening: o usuário pediu o tom/BPM;
// recording: a escuta está sendo gravada.
const IDLE = { capturing: false, listening: false, recording: false, tabId: null, site: '', title: '', url: '', startedAt: 0 };

let state = { ...IDLE };
let lastResult = null;
let lastBadge = null;
let creatingOffscreen = null;
let lastBadgeSec = -1;

const ready = (async () => {
  const { picoteState } = await chrome.storage.session.get('picoteState');
  if (picoteState) state = { ...IDLE, ...picoteState };
  if (state.capturing && !(await hasOffscreen())) state = { ...IDLE };
  updateBadge();
})();

chrome.runtime.onInstalled.addListener(async () => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'picote-dock',
      title: 'Picote Sampler: mostrar nesta página',
      contexts: ['page', 'audio', 'video', 'frame'],
    });
  });
  // marca usada pelo sampler na página para saber se enxerga a mesma biblioteca
  const token = Math.random().toString(36).slice(2);
  try {
    await PicoteDB.setMeta('origin-check', token);
    await chrome.storage.local.set({ picoteOriginCheck: token });
  } catch {}
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'picote-dock' && tab?.id) dock(tab.id, 'show');
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  await ready;
  if (!tab?.id) [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  if (command === 'toggle-dock') dock(tab.id, 'toggle');
  if (command === 'toggle-rec') {
    if (state.recording) await stopRec();
    else {
      await dock(tab.id, 'show');
      await startRec(tab.id);
    }
  }
  if (command === 'toggle-listen') {
    if (state.listening && state.tabId === tab.id) await stopListen();
    else await startListen(tab.id);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (state.capturing && state.tabId === tabId) closeAll();
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target === 'offscreen') return false;
  const reply = (p) => {
    ready
      .then(() => p())
      .then(sendResponse, (err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  };
  switch (msg.type) {
    case 'get-state':
      return reply(async () => ({ ok: true, state, result: state.listening ? lastResult : null }));
    case 'rec-start':
      return reply(() => startRec(msg.tabId ?? sender.tab?.id, msg.streamId));
    case 'rec-stop':
      return reply(() => stopRec());
    case 'listen-start':
      return reply(() => startListen(msg.tabId ?? sender.tab?.id, msg.streamId));
    case 'listen-stop':
      return reply(() => stopListen());
    case 'listen-reset':
      return reply(async () => {
        lastResult = null;
        await sendToOffscreen({ type: 'reset' });
        updateBadge();
        return { ok: true };
      });
    case 'dock':
      return reply(async () => {
        const tabId = msg.tabId ?? sender.tab?.id;
        if (!tabId) return { ok: false, error: 'Nenhuma aba.' };
        return dock(tabId, msg.action || 'toggle', msg.takeId);
      });
    case 'rec-level':
      tickBadge();
      return false;
    case 'analysis':
      lastResult = msg.data;
      updateBadge();
      return false;
    case 'capture-ended':
      // a aba parou de mandar som (fechou, navegou para página proibida…)
      ready.then(() => closeAll());
      return false;
    default:
      return false;
  }
});

// ---------- escuta da aba (compartilhada por Ouvir e Gravar) ----------
async function openCapture(tabId, streamId) {
  if (!tabId) return { ok: false, error: 'Nenhuma aba ativa.' };
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) return { ok: false, error: 'Não achei a aba.' };
  if (/^(chrome|edge|about|chrome-extension|devtools):/i.test(tab.url || '') || /chromewebstore\.google\.com|chrome\.google\.com\/webstore/.test(tab.url || '')) {
    return { ok: false, error: 'O navegador não deixa ouvir esta página. Abra a música num site comum.' };
  }
  if (!streamId) {
    try {
      streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    } catch (err) {
      return { ok: false, error: friendly(err?.message) };
    }
  }
  await ensureOffscreen();
  const meta = { tabId, site: siteOf(tab.url), title: tab.title || '', url: tab.url || '' };
  const res = await sendToOffscreen({ type: 'open', streamId, meta, settings: await getSettings() });
  if (!res?.ok) {
    await closeOffscreen();
    return { ok: false, error: friendly(res?.error) };
  }
  lastResult = null;
  return { ok: true, meta };
}

function friendly(text = '') {
  if (/active stream/i.test(text)) return 'Esta aba já está sendo ouvida por outra extensão (o Ouvidinho, por exemplo). Pare a outra e tente de novo.';
  if (/not been invoked|activeTab/i.test(text)) return 'Clique no ícone do Picote Sampler (ou use Alt+Shift+S) nesta aba e tente de novo.';
  if (/chrome pages cannot be captured|cannot capture/i.test(text)) return 'O navegador não deixa ouvir esta página. Abra a música num site comum.';
  if (/NotAllowed|Permission/i.test(text)) return 'O navegador não permitiu ouvir esta aba.';
  return text ? `Não deu para ouvir a aba: ${text}` : 'Não deu para ouvir a aba.';
}

async function closeAll() {
  if (state.recording) await stopRec();
  await sendToOffscreen({ type: 'close' });
  await closeOffscreen();
  lastResult = null;
  await setState({ ...IDLE });
}

async function capture(tabId, streamId) {
  // a mesma aba já está sendo ouvida: aproveita
  if (state.capturing && state.tabId === tabId) return { ok: true };
  if (state.capturing) await closeAll();
  const res = await openCapture(tabId, streamId);
  if (!res.ok) return res;
  await setState({ ...IDLE, capturing: true, ...res.meta });
  return { ok: true };
}

// ---------- gravar ----------
async function startRec(tabId, streamId) {
  if (state.recording) await stopRec();
  const res = await capture(tabId, streamId);
  if (!res.ok) return res;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const meta = { tabId, site: siteOf(tab?.url), title: tab?.title || state.title, url: tab?.url || state.url };
  const r = await sendToOffscreen({ type: 'rec-begin', meta, settings: await getSettings() });
  if (!r?.ok) {
    if (!state.listening) await closeAll();
    return { ok: false, error: r?.error || 'Não deu para gravar.' };
  }
  await setState({ ...state, ...meta, recording: true, startedAt: Date.now() });
  lastBadgeSec = -1;
  updateBadge();
  return { ok: true, state };
}

async function stopRec() {
  if (!state.recording) return { ok: true, takeId: null };
  const res = await sendToOffscreen({ type: 'rec-end' });
  await setState({ ...state, recording: false, startedAt: 0 });
  if (!state.listening) await closeAll();
  updateBadge();
  return { ok: true, takeId: res?.takeId || null, empty: !!res?.empty };
}

// ---------- ouvir (tom e BPM) ----------
async function startListen(tabId, streamId) {
  if (state.recording && state.tabId !== tabId) {
    return { ok: false, error: 'Há uma gravação em andamento em outra aba. Pare a gravação antes.' };
  }
  const already = state.capturing && state.tabId === tabId;
  const res = await capture(tabId, streamId);
  if (!res.ok) return res;
  if (already && !state.listening) {
    lastResult = null;
    await sendToOffscreen({ type: 'reset' });
  }
  await setState({ ...state, listening: true });
  updateBadge();
  return { ok: true, state };
}

async function stopListen() {
  if (!state.listening) return { ok: true };
  lastResult = null;
  await setState({ ...state, listening: false });
  if (!state.recording) await closeAll();
  updateBadge();
  return { ok: true };
}

// ---------- selo do ícone ----------
function tickBadge() {
  if (!state.recording) return;
  const sec = Math.floor((Date.now() - state.startedAt) / 1000);
  if (sec === lastBadgeSec) return;
  lastBadgeSec = sec;
  updateBadge();
}

const spoken = (s) => s.replace(/♯/g, ' sustenido').replace(/♭/g, ' bemol');

function updateBadge() {
  let text = '';
  let title = NAME;
  let mode = 'idle';
  if (state.recording) {
    mode = 'rec';
    const sec = Math.max(0, Math.floor((Date.now() - state.startedAt) / 1000));
    const m = Math.floor(sec / 60);
    text = m < 10 ? `${m}:${String(sec % 60).padStart(2, '0')}` : `${m}m`;
    title = `${NAME} — gravando ${state.site} (${text})`;
  } else if (state.listening) {
    mode = 'listen';
    const r = lastResult;
    text = r?.key ? r.key.short : '…';
    const parts = [];
    if (r?.key) parts.push(`${spoken(r.key.name)} (${r.key.short}, ${r.key.camelot})`);
    if (r?.bpm) parts.push(`${r.bpm} BPM`);
    title = parts.length ? `${NAME} — ${parts.join(' · ')}` : `${NAME} — ouvindo…`;
  }
  const sig = `${mode}|${text}|${title}`;
  if (sig === lastBadge) return;
  lastBadge = sig;
  chrome.action.setBadgeBackgroundColor({ color: mode === 'listen' ? '#2b2b2b' : '#FFAD1F' });
  if (chrome.action.setBadgeTextColor) chrome.action.setBadgeTextColor({ color: mode === 'listen' ? '#ffffff' : '#000000' });
  chrome.action.setBadgeText({ text });
  chrome.action.setTitle({ title });
}

// ---------- sampler na página ----------
async function dock(tabId, action, takeId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    const res = await chrome.tabs.sendMessage(tabId, { type: 'picote-dock', action, takeId, tabId });
    return { ok: true, ...(res || {}) };
  } catch (err) {
    return { ok: false, error: 'O Picote Sampler não pode aparecer nesta página.', detail: err?.message };
  }
}

async function setState(next) {
  state = next;
  await chrome.storage.session.set({ picoteState: state });
  chrome.runtime.sendMessage({ type: 'state', state }).catch(() => {});
}

function siteOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

async function getSettings() {
  const { picoteSettings } = await chrome.storage.local.get('picoteSettings');
  return picoteSettings || {};
}

async function hasOffscreen() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  return contexts.length > 0;
}

async function ensureOffscreen() {
  if (await hasOffscreen()) return;
  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen
      .createDocument({
        url: OFFSCREEN_URL,
        reasons: ['USER_MEDIA'],
        justification: 'Ouvir e gravar o áudio da aba.',
      })
      .finally(() => {
        creatingOffscreen = null;
      });
  }
  await creatingOffscreen;
}

async function closeOffscreen() {
  if (await hasOffscreen()) await chrome.offscreen.closeDocument().catch(() => {});
}

async function sendToOffscreen(message) {
  if (!(await hasOffscreen())) return null;
  try {
    return await chrome.runtime.sendMessage({ ...message, target: 'offscreen' });
  } catch {
    return null;
  }
}
