// node test/test-background.js — roda o service worker com um chrome.* falso e confere
// a escuta compartilhada: ouvir e gravar a mesma aba, trocar de aba, parar cada um.
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');

function makeEnv() {
  const log = [];
  let offscreen = false;
  let listener = null;
  const tabs = {
    1: { id: 1, url: 'https://www.youtube.com/watch?v=x', title: 'Música A - YouTube' },
    2: { id: 2, url: 'https://soundcloud.com/y', title: 'Música B' },
    3: { id: 3, url: 'chrome://settings', title: 'Configurações' },
  };
  const ev = () => ({ addListener() {} });
  const chrome = {
    storage: { session: { get: async () => ({}), set: async () => {} }, local: { get: async () => ({}), set: async () => {} } },
    runtime: {
      onInstalled: ev(),
      onMessage: { addListener: (fn) => (listener = fn) },
      getContexts: async () => (offscreen ? [{}] : []),
      sendMessage: async (msg) => {
        if (msg.target !== 'offscreen') return;
        log.push(msg.type);
        if (msg.type === 'rec-end') return { ok: true, takeId: 'take1' };
        return { ok: true };
      },
    },
    offscreen: {
      createDocument: async () => {
        offscreen = true;
        log.push('create');
      },
      closeDocument: async () => {
        offscreen = false;
        log.push('destroy');
      },
    },
    tabCapture: { getMediaStreamId: async ({ targetTabId }) => 'stream-' + targetTabId },
    tabs: { get: async (id) => tabs[id], query: async () => [tabs[1]], onRemoved: ev(), sendMessage: async () => ({}) },
    action: { setBadgeBackgroundColor() {}, setBadgeTextColor() {}, setBadgeText() {}, setTitle() {} },
    contextMenus: { onClicked: ev(), removeAll() {}, create() {} },
    commands: { onCommand: ev() },
    scripting: { executeScript: async () => {} },
  };
  const ctx = { chrome, console, setTimeout, clearTimeout, URL, importScripts() {}, PicoteDB: {} };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8'), ctx);
  const send = (msg) => new Promise((resolve) => listener(msg, {}, resolve));
  return { send, log, isOpen: () => offscreen };
}

(async () => {
  let n = 0;
  const ok = (name) => console.log('ok   ', name, ++n && '');

  {
    const { send, log, isOpen } = makeEnv();
    let r = await send({ type: 'listen-start', tabId: 1 });
    assert.ok(r.ok, r.error);
    assert.deepStrictEqual(log, ['create', 'open']);
    r = await send({ type: 'rec-start', tabId: 1 });
    assert.ok(r.ok);
    assert.deepStrictEqual(log.slice(2), ['rec-begin'], 'gravar a aba que já está sendo ouvida não abre outra escuta');
    assert.ok(r.state.listening && r.state.recording);
    r = await send({ type: 'rec-stop' });
    assert.strictEqual(r.takeId, 'take1');
    assert.ok(isOpen(), 'parar a gravação mantém a escuta');
    r = await send({ type: 'get-state' });
    assert.ok(r.state.listening && !r.state.recording);
    await send({ type: 'listen-stop' });
    assert.ok(!isOpen(), 'parar de ouvir fecha a escuta');
    ok('ouvir, gravar a mesma aba, parar a gravação, parar de ouvir');
  }

  {
    const { send, log, isOpen } = makeEnv();
    await send({ type: 'rec-start', tabId: 1 });
    let r = await send({ type: 'listen-start', tabId: 1 });
    assert.ok(r.ok);
    assert.deepStrictEqual(log, ['create', 'open', 'rec-begin', 'reset']);
    await send({ type: 'listen-stop' });
    assert.ok(isOpen(), 'parar de ouvir durante a gravação não para a gravação');
    r = await send({ type: 'rec-stop' });
    assert.ok(r.ok && !isOpen());
    ok('gravar e começar a ouvir no meio; parar de ouvir não corta a gravação');
  }

  {
    const { send } = makeEnv();
    await send({ type: 'rec-start', tabId: 1 });
    const r = await send({ type: 'listen-start', tabId: 2 });
    assert.ok(!r.ok && /gravação/.test(r.error));
    ok('não ouve outra aba enquanto grava');
  }

  {
    const { send, log } = makeEnv();
    await send({ type: 'listen-start', tabId: 1 });
    const r = await send({ type: 'listen-start', tabId: 2 });
    assert.ok(r.ok);
    assert.deepStrictEqual(log, ['create', 'open', 'close', 'destroy', 'create', 'open']);
    const st = await send({ type: 'get-state' });
    assert.strictEqual(st.state.tabId, 2);
    assert.strictEqual(st.state.site, 'soundcloud.com');
    ok('ouvir outra aba troca a escuta');
  }

  {
    const { send } = makeEnv();
    const r = await send({ type: 'rec-start', tabId: 3 });
    assert.ok(!r.ok && /não deixa/.test(r.error));
    ok('página interna do navegador é recusada');
  }

  console.log(`\n${n} testes do service worker, tudo certo`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
