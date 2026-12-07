// Arquivos MIDI do Picote Sampler (sem dependências; funciona no navegador e no Node):
// - a escala do tom detectado (vinda do Ouvidinho), da tônica à tônica;
// - as fatias como notas (uma nota por fatia, a partir do Dó 1 = nota 36, como num drum rack),
//   no tempo em que cada fatia começa, para tocar a sequência de volta num sampler da DAW.
(function (global) {
  'use strict';

  const PPQ = 480;

  function vlq(n) {
    const out = [n & 0x7f];
    while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
    return out;
  }

  const plain = (s) => s.replace(/♯/g, '#').replace(/♭/g, 'b');
  const bytesOf = (s) => Array.from(plain(s), (c) => c.charCodeAt(0) & 0x7f);
  const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

  function header(trackBytes) {
    return Uint8Array.from([
      ...bytesOf('MThd'), ...u32(6), 0, 0, 0, 1, PPQ >> 8, PPQ & 255,
      ...bytesOf('MTrk'), ...u32(trackBytes.length), ...trackBytes,
    ]);
  }

  function tempoEvents(name, bpm) {
    const usPerBeat = Math.round(60e6 / (bpm || 120));
    const n = bytesOf(name);
    return [
      0, 0xff, 0x03, ...vlq(n.length), ...n,
      0, 0xff, 0x51, 3, (usPerBeat >> 16) & 255, (usPerBeat >> 8) & 255, usPerBeat & 255,
      0, 0xff, 0x58, 4, 4, 2, 24, 8,
    ];
  }

  function scaleFile(key, bpm) {
    const spelled = key.scaleNames.join('');
    const accidentals = (spelled.match(/♯/g) || []).length - (spelled.match(/♭/g) || []).length;
    const track = [
      ...tempoEvents(`Escala de ${key.short}`, bpm),
      0, 0xff, 0x59, 2, accidentals & 0xff, key.mode === 'minor' ? 1 : 0,
    ];
    const tonicNote = 60 + key.tonic;
    const steps = key.scale.map((pc) => (pc - key.tonic + 12) % 12).concat(12);
    for (const step of steps) {
      track.push(0, 0x90, tonicNote + step, 96);
      track.push(...vlq(PPQ), 0x80, tonicNote + step, 0);
    }
    track.push(0, 0xff, 0x2f, 0);
    return header(track);
  }

  function scaleFileName(key, bpm) {
    return `Escala de ${plain(key.short)} (${key.camelot})${bpm ? ` - ${bpm} BPM` : ''}.mid`;
  }

  // regions: [{start, end}] em segundos; origin: o começo do trecho (a primeira fatia cai no tempo 0)
  function slicesFile(regions, bpm, { origin = 0, baseNote = 36, name = 'Fatias' } = {}) {
    const tempo = bpm || 120;
    const tick = (sec) => Math.max(0, Math.round(((sec - origin) * tempo * PPQ) / 60));
    const events = [];
    regions.forEach((r, i) => {
      const note = Math.min(127, baseNote + i);
      const on = tick(r.start);
      const off = Math.max(on + 1, tick(r.end));
      events.push({ t: on, order: 1, bytes: [0x90, note, 100] });
      events.push({ t: off, order: 0, bytes: [0x80, note, 0] });
    });
    events.sort((a, b) => a.t - b.t || a.order - b.order);
    const track = tempoEvents(name, tempo);
    let last = 0;
    for (const e of events) {
      track.push(...vlq(e.t - last), ...e.bytes);
      last = e.t;
    }
    track.push(0, 0xff, 0x2f, 0);
    return header(track);
  }

  const api = { scaleFile, scaleFileName, slicesFile, PPQ };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.PicoteMidi = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
