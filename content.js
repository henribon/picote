// Coloca o gravador/editor do Picote por cima da página, num iframe da extensão.
// "Aba livre": o mesmo iframe pode ir para uma janela flutuante (Document Picture-in-Picture),
// que fica por cima de tudo, anda livre pela tela e muda de tamanho.
(() => {
  if (window.__picoteDock) return;
  const ORIGIN = new URL(chrome.runtime.getURL('')).origin;
  const MARGIN = 16;
  let host = null;
  let frame = null;
  let pos = null; // {right, bottom}
  let size = { w: 380, h: 220 };
  let tabIdNow = '';
  let pip = null; // janela livre aberta
  let pipFrame = null;

  function appUrl(params) {
    const q = new URLSearchParams({ mode: 'dock', tabId: String(tabIdNow || ''), ...params });
    for (const [k, v] of [...q]) if (!v) q.delete(k);
    return chrome.runtime.getURL('app.html') + '?' + q;
  }

  function create(tabId, takeId) {
    if (tabId) tabIdNow = tabId;
    host = document.createElement('picote-dock');
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      :host { all: initial; }
      iframe {
        position: fixed; z-index: 2147483647; border: 0; margin: 0; padding: 0;
        background: #c3c3c3; color-scheme: light; border-radius: 8px;
        box-shadow: 0 0 0 3px #1c1c1c, 0 16px 48px rgba(0,0,0,.45);
        transition: width .14s ease, height .14s ease;
      }`;
    frame = document.createElement('iframe');
    frame.src = appUrl({ take: takeId || '' });
    frame.allow = 'clipboard-write';
    frame.title = 'Picote Sampler';
    root.append(style, frame);
    (document.body || document.documentElement).appendChild(host);
    pos = pos || { right: MARGIN, bottom: MARGIN };
    place();
  }

  function place() {
    if (!frame) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = Math.min(size.w, vw - 8);
    const h = Math.min(size.h, vh - 8);
    pos.right = Math.max(4, Math.min(pos.right, vw - w - 4));
    pos.bottom = Math.max(4, Math.min(pos.bottom, vh - h - 4));
    Object.assign(frame.style, {
      width: w + 'px',
      height: h + 'px',
      right: pos.right + 'px',
      bottom: pos.bottom + 'px',
    });
  }

  function remove() {
    host?.remove();
    host = null;
    frame = null;
  }

  // ---------- aba livre ----------
  async function openFloat(takeId, wide) {
    const dpip = window.documentPictureInPicture;
    if (!dpip) return false;
    let win;
    try {
      win = await dpip.requestWindow({ width: wide ? 860 : Math.max(size.w, 440), height: wide ? 560 : Math.max(size.h, 320) });
    } catch {
      return false;
    }
    const doc = win.document;
    doc.title = 'Picote Sampler';
    const style = doc.createElement('style');
    style.textContent = `html, body { margin: 0; height: 100%; background: #c3c3c3; overflow: hidden; }
      iframe { display: block; width: 100%; height: 100%; border: 0; }`;
    const f = doc.createElement('iframe');
    f.src = appUrl({ take: takeId || '', float: '1' });
    f.allow = 'clipboard-write';
    f.title = 'Picote Sampler';
    doc.head.append(style);
    doc.body.append(f);
    pip = win;
    pipFrame = f;
    remove();
    win.addEventListener('message', onMessage);
    // fechou a janela (pelo X dela, ou a página mudou): o Picote volta para a página
    win.addEventListener('pagehide', () => {
      if (pip !== win) return;
      const back = win.__picoteBack;
      pip = null;
      pipFrame = null;
      if (back !== false) create(tabIdNow, back || '');
    });
    return true;
  }
  function closeFloat(backTo) {
    if (!pip) return;
    pip.__picoteBack = backTo; // false = não volta para a página
    pip.close();
  }

  function onMessage(e) {
    const src = pipFrame && e.source === pipFrame.contentWindow ? 'pip' : frame && e.source === frame.contentWindow ? 'dock' : null;
    if (!src || e.origin !== ORIGIN) return;
    const d = e.data;
    if (!d || typeof d !== 'object' || !d.picote) return;
    if (src === 'pip') {
      if (d.picote === 'unfloat') closeFloat(d.takeId || '');
      else if (d.picote === 'close') closeFloat(false);
      return;
    }
    if (d.picote === 'size') {
      size = { w: Math.round(d.w), h: Math.round(d.h) };
      place();
    } else if (d.picote === 'move') {
      pos.right -= d.dx;
      pos.bottom -= d.dy;
      frame.style.transition = 'none';
      place();
    } else if (d.picote === 'move-end') {
      frame.style.transition = '';
    } else if (d.picote === 'close') {
      remove();
    } else if (d.picote === 'float') {
      const f = frame;
      openFloat(d.takeId, d.wide).then((ok) => {
        if (!ok && f) f.contentWindow.postMessage({ picote: 'float-fail' }, ORIGIN);
      });
    }
  }

  window.addEventListener('message', onMessage);
  window.addEventListener('resize', place);

  chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
    if (msg?.type !== 'picote-dock') return false;
    if (msg.tabId) tabIdNow = msg.tabId;
    const shown = !!frame || !!pip;
    const want = msg.action === 'toggle' ? !shown : msg.action !== 'hide';
    const target = pipFrame || frame;
    if (want && !shown) create(msg.tabId || '', msg.takeId);
    else if (want && target && msg.takeId) target.contentWindow.postMessage({ picote: 'open-take', takeId: msg.takeId }, ORIGIN);
    else if (!want) {
      closeFloat(false);
      remove();
    }
    sendResponse({ visible: !!frame || !!pip });
    return false;
  });

  window.__picoteDock = true;
})();
