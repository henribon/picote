// node test/test-midi.js — confere os arquivos MIDI da escala e das fatias.
const assert = require('assert');
const M = require('../lib/midi.js');
const { describeKey } = require('../lib/analyzer.js');

function readEvents(bytes) {
  const b = Buffer.from(bytes);
  assert.strictEqual(b.toString('ascii', 0, 4), 'MThd');
  assert.strictEqual(b.readUInt16BE(12), M.PPQ);
  assert.strictEqual(b.toString('ascii', 14, 18), 'MTrk');
  const len = b.readUInt32BE(18);
  assert.strictEqual(22 + len, b.length, 'tamanho da faixa');
  let p = 22;
  let t = 0;
  let status = 0;
  const out = [];
  const vlq = () => {
    let v = 0;
    let c;
    do {
      c = b[p++];
      v = (v << 7) | (c & 0x7f);
    } while (c & 0x80);
    return v;
  };
  while (p < b.length) {
    t += vlq();
    if (b[p] === 0xff) {
      const type = b[p + 1];
      p += 2;
      const l = vlq();
      out.push({ t, meta: type, data: b.subarray(p, p + l) });
      p += l;
      continue;
    }
    status = b[p++];
    out.push({ t, cmd: status & 0xf0, note: b[p], vel: b[p + 1] });
    p += 2;
  }
  return out;
}

let ok = 0;
const check = (name, fn) => {
  fn();
  ok++;
  console.log('ok   ', name);
};

check('escala de Lá menor: 8 notas, da tônica à tônica', () => {
  const key = describeKey(9, 'minor');
  const ev = readEvents(M.scaleFile(key, 128));
  const ons = ev.filter((e) => e.cmd === 0x90);
  assert.strictEqual(ons.length, 8);
  assert.strictEqual(ons[0].note, 69);
  assert.strictEqual(ons[7].note, 81);
  assert.match(M.scaleFileName(key, 128), /^Escala de Am \(8A\) - 128 BPM\.mid$/);
});

check('fatias: uma nota por fatia, a partir do C1, no tempo certo', () => {
  // 120 BPM: 1 tempo = 0,5 s = 480 ticks
  const regs = [
    { start: 1.0, end: 1.5 },
    { start: 1.5, end: 2.25 },
    { start: 2.25, end: 3.0 },
  ];
  const ev = readEvents(M.slicesFile(regs, 120, { origin: 1.0 }));
  const ons = ev.filter((e) => e.cmd === 0x90);
  const offs = ev.filter((e) => e.cmd === 0x80);
  assert.deepStrictEqual(ons.map((e) => e.note), [36, 37, 38]);
  assert.deepStrictEqual(ons.map((e) => e.t), [0, 480, 1200]);
  assert.deepStrictEqual(offs.map((e) => e.t), [480, 1200, 1920]);
  // a nota que acaba e a seguinte que começa no mesmo tick: o fim vem antes
  const i = ev.findIndex((e) => e.cmd === 0x80 && e.note === 36);
  const j = ev.findIndex((e) => e.cmd === 0x90 && e.note === 37);
  assert.ok(i < j);
  const tempo = ev.find((e) => e.meta === 0x51).data;
  assert.strictEqual((tempo[0] << 16) | (tempo[1] << 8) | tempo[2], 500000);
});

check('64 fatias cabem (notas 36 a 99)', () => {
  const regs = Array.from({ length: 64 }, (_, i) => ({ start: i * 0.1, end: (i + 1) * 0.1 }));
  const ons = readEvents(M.slicesFile(regs, 100)).filter((e) => e.cmd === 0x90);
  assert.strictEqual(ons.length, 64);
  assert.strictEqual(ons[63].note, 99);
});

console.log(`\n${ok} testes de MIDI, tudo certo`);
