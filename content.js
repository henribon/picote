// Coloca o gravador/editor do Picote por cima da página, num iframe da extensão.
(() => {
  if (window.__picoteDock) return;
  const ORIGIN = new URL(chrome.runtime.getURL('')).origin;
  const MARGIN = 16;
  let host = null;
  let frame = null;
  let pos = null; // {right, bottom}
  let size = { w: 380, h: 220 };

  function create(tabId, takeId) {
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
    const q = new URLSearchParams({ mode: 'dock', tabId: String(tabId || '') });
    if (takeId) q.set('take', takeId);
    frame.src = chrome.runtime.getURL('app.html') + '?' + q;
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

  window.addEventListener('message', (e) => {
    if (!frame || e.source !== frame.contentWindow || e.origin !== ORIGIN) return;
    const d = e.data;
    if (!d || typeof d !== 'object' || !d.picote) return;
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
    }
  });

  window.addEventListener('resize', place);

  chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
    if (msg?.type !== 'picote-dock') return false;
    const want = msg.action === 'toggle' ? !frame : msg.action !== 'hide';
    if (want && !frame) create(msg.tabId || '', msg.takeId);
    else if (want && frame && msg.takeId) frame.contentWindow.postMessage({ picote: 'open-take', takeId: msg.takeId }, ORIGIN);
    else if (!want) remove();
    sendResponse({ visible: !!frame });
    return false;
  });

  window.__picoteDock = true;
})();
