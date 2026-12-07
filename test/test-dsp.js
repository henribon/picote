// node test/test-dsp.js
const D = require('../lib/dsp.js');
let fails = 0;
const ok = (cond, msg) => {
  console.log((cond ? 'ok   ' : 'FALHA') + ' ' + msg);
  if (!cond) fails++;
};

const sr = 48000;
function tone(sec, f, amp = 0.3) {
  const n = Math.round(sec * sr);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = amp * Math.sin((2 * Math.PI * f * i) / sr);
  return x;
}

// WAV ida e volta
{
  const x = tone(0.2, 440);
  for (const bits of [16, 24, 32]) {
    const bytes = D.encodeWav([x, x], sr, bits);
    const back = D.decodeWav(bytes);
    let err = 0;
    for (let i = 0; i < x.length; i++) err = Math.max(err, Math.abs(back.channels[1][i] - x[i]));
    ok(back.sampleRate === sr && back.channels.length === 2 && err < (bits === 16 ? 1e-4 : 1e-6), `WAV ${bits} bits (erro ${err.toExponential(1)})`);
  }
}

// silêncio nas bordas
{
  const x = new Float32Array(sr);
  x.set(tone(0.5, 220), sr * 0.25);
  const t = D.silenceTrim([x], sr, -50);
  ok(Math.abs(t.start - 0.24) < 0.01 && Math.abs(t.end - 0.76) < 0.01, `corte de silêncio ${t.start.toFixed(3)}–${t.end.toFixed(3)}`);
}

// reamostragem
{
  const x = tone(1, 1000);
  const y = D.resample([x], 48000, 44100)[0];
  ok(Math.abs(y.length - 44100) <= 1, `48k → 44.1k: ${y.length} amostras`);
  let pk = 0;
  for (let i = 1000; i < y.length - 1000; i++) pk = Math.max(pk, Math.abs(y[i]));
  ok(Math.abs(pk - 0.3) < 0.01, `amplitude preservada (${pk.toFixed(3)})`);
}

// efeitos
{
  const x = tone(1, 440);
  const r = D.applyFx([x], sr, { speed: 2, reverse: true, gain: -6, fadeIn: 0.1, fadeOut: 0.1 })[0];
  ok(Math.abs(r.length - sr / 2) <= 1, `velocidade 2× dura metade (${r.length})`);
  ok(Math.abs(r[0]) < 1e-6 && Math.abs(r[r.length - 1]) < 1e-3, 'fades começam e terminam em zero');
  const eq = D.applyFx([tone(1, 100)], sr, { low: 12 })[0];
  let pk = 0;
  for (let i = sr / 2; i < sr; i++) pk = Math.max(pk, Math.abs(eq[i]));
  ok(pk > 0.3 * 3, `grave +12 dB sobe um tom de 100 Hz (${pk.toFixed(2)})`);
  ok(D.isNeutral(D.defaultFx()) && !D.isNeutral({ gain: 1 }), 'efeito neutro reconhecido');
}

// ataques
{
  const x = new Float32Array(sr * 2);
  const hits = [0.1, 0.5, 0.75, 1.2, 1.6];
  for (const h of hits) {
    const o = Math.round(h * sr);
    for (let i = 0; i < 4000; i++) x[o + i] += Math.exp(-i / 600) * (Math.random() * 2 - 1) * 0.8;
  }
  const on = D.detectOnsets([x], sr, { sensitivity: 0.5 });
  const matched = hits.filter((h) => on.some((t) => Math.abs(t - h) < 0.02));
  ok(matched.length === hits.length && on.length <= hits.length + 1, `ataques: achou ${on.map((t) => t.toFixed(3)).join(', ')}`);
  const eq = D.equalSlices(0, 2, 4);
  ok(eq.length === 3 && Math.abs(eq[1] - 1) < 1e-9, 'fatias iguais');
  const regs = D.sliceRegions({ start: 0, end: 2 }, [1, 0.5]);
  ok(regs.length === 3 && regs[1].start === 0.5 && regs[2].end === 2, 'regiões das fatias');
}

// stems: somados, voltam ao original
{
  const n = sr * 3;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const voc = tone(3, 440, 0.2);
  const bass = tone(3, 55, 0.3);
  const gtr = tone(3, 660, 0.15);
  for (let i = 0; i < n; i++) {
    L[i] = voc[i] + bass[i] + gtr[i];
    R[i] = voc[i] + bass[i] - 0.6 * gtr[i];
  }
  const drums = new Float32Array(n);
  for (const h of [0.25, 0.75, 1.25, 1.75, 2.25, 2.75]) {
    const o = Math.round(h * sr);
    for (let i = 0; i < 3000; i++) {
      const v = Math.exp(-i / 400) * (Math.random() * 2 - 1) * 0.5;
      drums[o + i] += v;
      L[o + i] += v;
      R[o + i] += v;
    }
  }
  const t0 = Date.now();
  const st = D.separateStems([L, R], sr);
  const ms = Date.now() - t0;
  let err = 0;
  for (let i = 0; i < n; i++) {
    const s = st.vocals[0][i] + st.drums[0][i] + st.bass[0][i] + st.other[0][i];
    err = Math.max(err, Math.abs(s - L[i]));
  }
  ok(err < 1e-3, `stems somam o original (erro ${err.toExponential(1)}, ${ms} ms para 3 s)`);
  const energy = (x) => x.reduce((a, v) => a + v * v, 0);
  const eb = energy(st.bass[0]);
  const ev = energy(st.vocals[0]);
  ok(eb > energy(bass) * 0.5, `baixo ficou com o grave (${(eb / energy(bass)).toFixed(2)})`);
  ok(ev > energy(voc) * 0.3, `vozes ficaram com o centro (${(ev / energy(voc)).toFixed(2)})`);
  let c = 0;
  for (let i = 0; i < n; i++) c += st.drums[0][i] * drums[i];
  const corr = c / Math.sqrt(energy(drums) * energy(st.drums[0]));
  ok(corr > 0.8, `bateria ficou com as batidas (correlação ${corr.toFixed(2)})`);
  ok(energy(st.other[0]) > energy(gtr) * 0.3, `guitarra aberta foi para outros (${(energy(st.other[0]) / energy(gtr)).toFixed(2)})`);
}

// MP3 (lamejs carregado como no navegador: script solto que cria a global `lamejs`)
{
  const vm = require('vm');
  const fs = require('fs');
  const path = require('path');
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../lib/vendor/lame.min.js'), 'utf8'), ctx);
  const x = tone(2, 440);
  const t0 = Date.now();
  const mp3 = D.encodeMp3([x, x], sr, 320, ctx.lamejs);
  const ms = Date.now() - t0;
  const sync = mp3[0] === 0xff && (mp3[1] & 0xe0) === 0xe0;
  const kbps = (mp3.length * 8) / 2 / 1000;
  ok(sync && kbps > 280 && kbps < 340, `MP3 estéreo 320k: ${mp3.length} bytes, ${kbps.toFixed(0)} kbps, ${ms} ms para 2 s`);
  const mono = D.encodeMp3([x], 44100, 128, ctx.lamejs);
  ok(mono[0] === 0xff && mono.length > 20000, `MP3 mono 128k: ${mono.length} bytes`);
}

// pitch sem mudar o tempo
{
  const freqOf = (x) => {
    // conta cruzamentos por zero no meio do sinal
    const a = Math.floor(x.length * 0.25);
    const b = Math.floor(x.length * 0.75);
    let z = 0;
    for (let i = a + 1; i < b; i++) if (x[i - 1] < 0 && x[i] >= 0) z++;
    return z / ((b - a) / sr);
  };
  const rms = (x, a, b) => {
    let e = 0;
    for (let i = a; i < b; i++) e += x[i] * x[i];
    return Math.sqrt(e / (b - a));
  };
  const x = tone(2, 220);
  for (const st of [7, -5, 12]) {
    const t0 = Date.now();
    const [y, y2] = D.pitchShift([x, x], sr, st);
    const ms = Date.now() - t0;
    const want = 220 * Math.pow(2, st / 12);
    const got = freqOf(y);
    const q = x.length / 4;
    const flat = [0, 1, 2].map((k) => rms(y, q + k * (q / 2), q + (k + 1) * (q / 2)));
    const steady = Math.max(...flat) / Math.min(...flat);
    ok(y.length === x.length && y2.length === x.length && Math.abs(got - want) < 2 && steady < 1.15,
      `pitch ${st > 0 ? '+' : ''}${st} st mantém a duração: ${got.toFixed(1)} Hz (queria ${want.toFixed(1)}), volume estável ×${steady.toFixed(2)}, ${ms} ms para 2 s estéreo`);
  }
  // batidas a 120 BPM continuam no mesmo lugar
  const n = 4 * sr;
  const beats = new Float32Array(n);
  for (let b = 0; b < 8; b++) {
    const s0 = Math.round(b * 0.5 * sr);
    for (let i = 0; i < 2400; i++) beats[s0 + i] += Math.exp(-i / 300) * Math.sin((2 * Math.PI * 180 * i) / sr) * 0.8;
  }
  const on = (c) => D.detectOnsets([c], sr).map((t) => Math.round(t * 100) / 100);
  const before = on(beats);
  const after = on(D.pitchShift([beats], sr, 5)[0]);
  const near = before.length === after.length && before.every((t, i) => Math.abs(t - after[i]) < 0.03);
  ok(near && before.length >= 7, `pitch +5 st mantém as batidas no tempo (${after.join(', ')})`);
  const fx = D.applyFx([x], sr, { shift: 3, keep: true });
  ok(fx[0].length === x.length && Math.abs(freqOf(fx[0]) - 220 * Math.pow(2, 3 / 12)) < 2, 'applyFx com shift muda o tom e não a duração');
  ok(D.isNeutral({ keep: true }) && !D.isNeutral({ shift: 1 }), 'só escolher "mantém o tempo" não conta como efeito');
}

// rack de efeitos: filtro, drive, dust, eco, reverb
{
  const rmsAll = (x, a = 0, b = x.length) => {
    let s = 0;
    for (let i = a; i < b; i++) s += x[i] * x[i];
    return Math.sqrt(s / Math.max(1, b - a));
  };
  const mixTone = () => {
    const a = tone(1, 100), b = tone(1, 6000);
    return a.map((v, i) => v + b[i]);
  };
  const lp = D.applyFx([mixTone()], sr, { filter: -70 })[0];
  const hp = D.applyFx([mixTone()], sr, { filter: 70 })[0];
  const band = (x, f) => {
    // energia perto de f por correlação com seno e cosseno
    let s = 0, c = 0;
    for (let i = sr / 4; i < x.length; i++) {
      s += x[i] * Math.sin((2 * Math.PI * f * i) / sr);
      c += x[i] * Math.cos((2 * Math.PI * f * i) / sr);
    }
    return Math.hypot(s, c) / (x.length - sr / 4);
  };
  ok(band(lp, 6000) < band(lp, 100) * 0.05, 'filtro para a esquerda tira o agudo');
  ok(band(hp, 100) < band(hp, 6000) * 0.05, 'filtro para a direita tira o grave');

  const quiet = tone(1, 220, 0.1);
  const dr = D.applyFx([quiet], sr, { drive: 80 })[0];
  ok(rmsAll(dr) > rmsAll(quiet) * 2 && Math.max(...dr.map(Math.abs)) <= 1.0, `drive esquenta e não passa de 0 dB (${(rmsAll(dr) / rmsAll(quiet)).toFixed(1)}×)`);

  const ds1 = D.applyFx([tone(0.5, 440)], sr, { dust: 60 })[0];
  const ds2 = D.applyFx([tone(0.5, 440)], sr, { dust: 60 })[0];
  ok(ds1.every((v, i) => v === ds2[i]), 'dust sai igual toda vez (ruído com semente)');
  const sil = D.applyFx([new Float32Array(sr)], sr, { dust: 100 })[0];
  ok(rmsAll(sil) > 1e-4 && rmsAll(sil) < 0.02, `dust põe chiado e estalos no silêncio (${(20 * Math.log10(rmsAll(sil))).toFixed(0)} dB)`);

  // eco: um clique a 120 BPM volta 0,375 s depois
  const click = new Float32Array(sr);
  click[100] = 1;
  const ec = D.applyFx([click, click], sr, { echo: 50 }, { bpm: 120, tail: 'extend' });
  const at = Math.round(100 + 0.375 * sr);
  ok(Math.abs(ec[0][at]) + Math.abs(ec[1][at]) > 0.1 && ec.tail > 0, `eco no tempo: colcheia pontuada a 120 BPM, cauda de ${(ec.tail / sr).toFixed(2)} s`);
  const ecCut = D.applyFx([click], sr, { echo: 50 }, { bpm: 120 });
  ok(ecCut[0].length === click.length && ecCut.tail === 0, 'eco sem cauda: mesma duração');

  // reverb: cauda; com wrap a cauda volta no começo e a duração não muda
  const burst = new Float32Array(sr);
  for (let i = sr - 2000; i < sr; i++) burst[i] = Math.sin(i * 0.3) * 0.5;
  const rvE = D.applyFx([burst], sr, { verb: 70 }, { tail: 'extend' });
  const rvW = D.applyFx([burst], sr, { verb: 70 }, { tail: 'wrap' });
  ok(rvE.tail > sr * 0.5 && rmsAll(rvE[0], sr, sr + sr / 2) > 1e-3, `reverb deixa cauda (${(rvE.tail / sr).toFixed(2)} s)`);
  ok(rvW[0].length === sr && rmsAll(rvW[0], 0, sr / 4) > 1e-3, 'reverb com loop: a cauda volta no começo e a duração não muda');
  ok(D.isNeutral(D.defaultFx()) && !D.isNeutral({ verb: 10 }) && !D.isNeutral({ filter: -5 }), 'efeitos da rack contam como efeito');
}

console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo');
process.exit(fails ? 1 : 0);
