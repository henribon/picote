// Separa os stems fora da interface, para não travar a página.
importScripts('dsp.js');

self.onmessage = (e) => {
  const { chs, sr } = e.data;
  try {
    const stems = PicoteDSP.separateStems(chs, sr, (p) => self.postMessage({ progress: p }));
    const transfer = [];
    for (const k of Object.keys(stems)) for (const c of stems[k]) transfer.push(c.buffer);
    self.postMessage({ done: true, stems }, transfer);
  } catch (err) {
    self.postMessage({ error: err?.message || String(err) });
  }
};
