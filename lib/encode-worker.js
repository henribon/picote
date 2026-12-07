// Codifica arquivos longos (MP3) fora da interface, para a página não travar.
importScripts('vendor/lame.min.js', 'dsp.js');

self.onmessage = (e) => {
  const { chs, sr, kbps } = e.data;
  try {
    const bytes = PicoteDSP.encodeMp3(chs, sr, kbps, self.lamejs);
    self.postMessage({ bytes }, [bytes.buffer]);
  } catch (err) {
    self.postMessage({ error: err?.message || String(err) });
  }
};
