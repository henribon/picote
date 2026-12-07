// Motor de áudio do Picote, sem dependências (roda no navegador, em worker e no Node).
// Corte, efeitos por fatia, reamostragem, WAV, detecção de ataques e separação em stems.
(function (global) {
  'use strict';

  const TWO_PI = Math.PI * 2;
  const dbToGain = (db) => Math.pow(10, db / 20);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // ---------- básico ----------
  function mixdown(chs) {
    if (chs.length === 1) return chs[0];
    const n = chs[0].length;
    const out = new Float32Array(n);
    const k = 1 / chs.length;
    for (const c of chs) for (let i = 0; i < n; i++) out[i] += c[i] * k;
    return out;
  }

  function region(chs, sr, start, end) {
    const a = clamp(Math.round(start * sr), 0, chs[0].length);
    const b = clamp(Math.round(end * sr), a, chs[0].length);
    return chs.map((c) => c.slice(a, b));
  }

  function peakOf(chs) {
    let p = 0;
    for (const c of chs) for (let i = 0; i < c.length; i++) {
      const a = c[i] < 0 ? -c[i] : c[i];
      if (a > p) p = a;
    }
    return p;
  }

  // Onde o som começa e termina (acima de `db` dBFS), com folga de 10 ms.
  function silenceTrim(chs, sr, db = -50) {
    const thr = dbToGain(db);
    const n = chs[0].length;
    let a = 0;
    let b = n;
    outerA: for (; a < n; a++) for (const c of chs) if (Math.abs(c[a]) > thr) break outerA;
    outerB: for (; b > a; b--) for (const c of chs) if (Math.abs(c[b - 1]) > thr) break outerB;
    const pad = Math.round(sr * 0.01);
    a = Math.max(0, a - pad);
    b = Math.min(n, b + pad);
    if (b <= a) return { start: 0, end: n / sr };
    return { start: a / sr, end: b / sr };
  }

  // Pico absoluto em `cols` colunas, para miniaturas.
  function overview(chs, cols) {
    const n = chs[0].length;
    const out = new Array(cols).fill(0);
    for (let x = 0; x < cols; x++) {
      const a = Math.floor((x * n) / cols);
      const b = Math.max(a + 1, Math.floor(((x + 1) * n) / cols));
      let p = 0;
      for (const c of chs) for (let i = a; i < b && i < n; i++) {
        const v = c[i] < 0 ? -c[i] : c[i];
        if (v > p) p = v;
      }
      out[x] = Math.round(p * 1000) / 1000;
    }
    return out;
  }

  // Mínimo e máximo por coluna, entre as amostras a..b.
  function peaks(ch, a, b, cols) {
    const mins = new Float32Array(cols);
    const maxs = new Float32Array(cols);
    const span = (b - a) / cols;
    for (let x = 0; x < cols; x++) {
      const s = Math.floor(a + x * span);
      const e = Math.max(s + 1, Math.floor(a + (x + 1) * span));
      let lo = 1;
      let hi = -1;
      for (let i = s; i < e; i++) {
        const v = i >= 0 && i < ch.length ? ch[i] : 0;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (lo > hi) lo = hi = 0;
      mins[x] = lo;
      maxs[x] = hi;
    }
    return { mins, maxs };
  }

  // Leva o ponto de corte para o cruzamento por zero mais perto (até 5 ms), para não estalar.
  function snapZero(chs, sr, t) {
    const c = chs[0];
    const i0 = Math.round(t * sr);
    const lim = Math.round(sr * 0.005);
    for (let d = 0; d <= lim; d++) {
      for (const i of [i0 - d, i0 + d]) {
        if (i > 0 && i < c.length && (c[i - 1] <= 0) !== (c[i] <= 0)) return i / sr;
      }
    }
    return t;
  }

  // ---------- efeitos ----------
  function defaultFx() {
    // mute só vale para a gravação inteira (a fatia vira silêncio); applyFx ignora.
    // Tom: speed muda tom e tempo juntos (como vinil); shift muda só o tom, em semitons.
    // keep diz qual dos dois o controle de tom mexe.
    // filter (−100..100), drive, dust, echo e verb (0..100): a rack de efeitos.
    return { gain: 0, speed: 1, shift: 0, keep: false, fadeIn: 0, fadeOut: 0, low: 0, mid: 0, high: 0, filter: 0, drive: 0, dust: 0, echo: 0, verb: 0, reverse: false, mute: false };
  }

  function isNeutral(fx) {
    if (!fx) return true;
    const d = defaultFx();
    return Object.keys(d).every((k) => k === 'keep' || (fx[k] ?? d[k]) === d[k]);
  }

  // Biquad no formato RBJ (Audio EQ Cookbook).
  function biquad(type, f0, sr, db, q) {
    const A = Math.pow(10, db / 40);
    const w = (TWO_PI * Math.min(f0, sr * 0.45)) / sr;
    const cw = Math.cos(w);
    const sw = Math.sin(w);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'peak') {
      const alpha = sw / (2 * q);
      b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A;
      a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A;
    } else {
      const alpha = (sw / 2) * Math.sqrt(2); // S = 1
      const sq = 2 * Math.sqrt(A) * alpha;
      if (type === 'lowshelf') {
        b0 = A * (A + 1 - (A - 1) * cw + sq); b1 = 2 * A * (A - 1 - (A + 1) * cw); b2 = A * (A + 1 - (A - 1) * cw - sq);
        a0 = A + 1 + (A - 1) * cw + sq; a1 = -2 * (A - 1 + (A + 1) * cw); a2 = A + 1 + (A - 1) * cw - sq;
      } else {
        b0 = A * (A + 1 + (A - 1) * cw + sq); b1 = -2 * A * (A - 1 + (A + 1) * cw); b2 = A * (A + 1 + (A - 1) * cw - sq);
        a0 = A + 1 - (A - 1) * cw + sq; a1 = 2 * (A - 1 - (A + 1) * cw); a2 = A + 1 - (A - 1) * cw - sq;
      }
    }
    return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
  }

  function runBiquad(x, c) {
    const [b0, b1, b2, a1, a2] = c;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const xi = x[i];
      const y = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = xi; y2 = y1; y1 = y;
      x[i] = y;
    }
  }

  // Reamostragem por sinc janelado (Blackman). step = quantas amostras de entrada por
  // amostra de saída. O núcleo vem de uma tabela (512 pontos por amostra, interpolada),
  // em vez de seno e cosseno a cada toque: o mesmo resultado, várias vezes mais rápido.
  const kernelCache = new Map();
  const KR = 512;
  function kernelTable(cutoff, half) {
    const key = cutoff.toFixed(6) + ':' + half;
    let tb = kernelCache.get(key);
    if (tb) return tb;
    tb = new Float32Array(half * KR + 2);
    for (let j = 0; j < tb.length; j++) {
      const t = j / KR;
      if (t >= half) break;
      const d = t * cutoff;
      const sinc = d === 0 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d);
      const u = t / half;
      tb[j] = sinc * (0.42 + 0.5 * Math.cos(Math.PI * u) + 0.08 * Math.cos(TWO_PI * u));
    }
    if (kernelCache.size > 16) kernelCache.delete(kernelCache.keys().next().value);
    kernelCache.set(key, tb);
    return tb;
  }
  function resampleBy(x, step) {
    if (Math.abs(step - 1) < 1e-9) return x.slice();
    const outLen = Math.max(1, Math.floor(x.length / step));
    const out = new Float32Array(outLen);
    const cutoff = Math.min(1, 1 / step);
    const zc = 12; // cruzamentos por zero de cada lado
    const half = Math.ceil(zc / cutoff);
    const tb = kernelTable(cutoff, half);
    const n = x.length;
    for (let i = 0; i < outLen; i++) {
      const t = i * step;
      const c = Math.floor(t);
      const k0 = Math.max(0, c - half + 1);
      const k1 = Math.min(n - 1, c + half);
      let acc = 0;
      let wsum = 0;
      for (let k = k0; k <= k1; k++) {
        let dd = (t - k) * KR;
        if (dd < 0) dd = -dd;
        const j = dd | 0;
        const w = tb[j] + (dd - j) * (tb[j + 1] - tb[j]);
        acc += x[k] * w;
        wsum += w;
      }
      out[i] = wsum ? acc / wsum : 0;
    }
    return out;
  }

  function resample(chs, srIn, srOut) {
    if (srIn === srOut) return chs;
    return chs.map((c) => resampleBy(c, srIn / srOut));
  }

  // Estica o som no tempo sem mudar o tom (WSOLA): janelas de ~46 ms somadas a cada meia
  // janela, cada uma escolhida (±tol) para encaixar na forma de onda da anterior. A busca
  // é feita na mistura mono e aplicada a todos os canais, para o estéreo não se desfazer.
  // Devolve canais com round(n * factor) amostras.
  function stretch(chs, sr, factor) {
    const n = chs[0].length;
    const outLen = Math.max(1, Math.round(n * factor));
    if (Math.abs(factor - 1) < 1e-6) return chs.map((c) => c.slice());
    let N = Math.round(0.046 * sr);
    N += N % 2;
    const H = N / 2;
    const Ha = H / factor;
    const tol = Math.round(N / 4);
    const win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((TWO_PI * i) / N);
    const mono = chs.length > 1 ? mixdown(chs) : chs[0];
    const at = (x, i) => (i >= 0 && i < n ? x[i] : 0);
    const outs = chs.map(() => new Float32Array(outLen + N));
    const wsum = new Float32Array(outLen + N);
    const STEP = 4; // compara de 4 em 4 amostras: bem mais rápido, quase igual
    let prev = 0;
    for (let k = 0, o = 0; o < outLen; k++, o += H) {
      let pos = Math.round(k * Ha);
      if (k > 0) {
        const nat = prev + H; // o que viria naturalmente depois da janela anterior
        let best = -Infinity;
        let bestD = 0;
        for (let d = -tol; d <= tol; d += 2) {
          let acc = 0;
          for (let j = 0; j < H; j += STEP) acc += at(mono, pos + d + j) * at(mono, nat + j);
          if (acc > best) {
            best = acc;
            bestD = d;
          }
        }
        pos += bestD;
      }
      for (let c = 0; c < chs.length; c++) {
        const x = chs[c];
        const y = outs[c];
        for (let j = 0; j < N; j++) y[o + j] += at(x, pos + j) * win[j];
      }
      for (let j = 0; j < N; j++) wsum[o + j] += win[j];
      prev = pos;
    }
    return outs.map((y) => {
      const r = new Float32Array(outLen);
      for (let i = 0; i < outLen; i++) r[i] = wsum[i] > 1e-3 ? y[i] / wsum[i] : y[i];
      return r;
    });
  }

  // Muda o tom em semitons sem mudar a duração: estica e depois reamostra de volta.
  function pitchShift(chs, sr, semis) {
    const a = Math.pow(2, semis / 12);
    const n = chs[0].length;
    return stretch(chs, sr, a).map((c) => {
      const y = resampleBy(c, a);
      if (y.length === n) return y;
      const r = new Float32Array(n);
      r.set(y.subarray(0, n));
      return r;
    });
  }

  // Aplica os efeitos de uma fatia (ou da gravação inteira). Devolve canais novos.
  // opt.bpm: o tempo do eco; opt.tail: o que fazer com a cauda do eco e do reverb —
  // 'cut' corta no fim, 'wrap' joga no começo (loop sem emenda), 'extend' deixa o som mais longo
  // (out.tail diz quantas amostras a mais)
  function applyFx(chs, sr, fx, opt = {}) {
    fx = Object.assign(defaultFx(), fx || {});
    let out = chs.map((c) => c.slice());
    if (fx.reverse) out.forEach((c) => c.reverse());
    if (fx.speed && Math.abs(fx.speed - 1) > 1e-4) out = out.map((c) => resampleBy(c, fx.speed));
    if (fx.shift && Math.abs(fx.shift) > 1e-3) out = pitchShift(out, sr, fx.shift);
    if (fx.filter) djFilter(out, sr, fx.filter);
    if (fx.drive > 0) drive(out, sr, fx.drive);
    if (fx.dust > 0) dust(out, sr, fx.dust);
    const eq = [];
    if (fx.low) eq.push(biquad('lowshelf', 200, sr, fx.low));
    if (fx.mid) eq.push(biquad('peak', 1000, sr, fx.mid, 0.8));
    if (fx.high) eq.push(biquad('highshelf', 5000, sr, fx.high));
    for (const c of out) for (const co of eq) runBiquad(c, co);
    const g = dbToGain(fx.gain || 0);
    const n = out[0].length;
    const fi = Math.min(n, Math.round((fx.fadeIn || 0) * sr));
    const fo = Math.min(n, Math.round((fx.fadeOut || 0) * sr));
    for (const c of out) {
      for (let i = 0; i < n; i++) {
        let v = c[i] * g;
        if (i < fi) v *= i / fi;
        if (i >= n - fo) v *= (n - 1 - i) / fo;
        c[i] = v;
      }
    }
    const tailS = fxTail(fx, opt.bpm);
    if (tailS > 0) {
      const mode = opt.tail || 'cut';
      const tailN = mode === 'cut' ? 0 : Math.round(tailS * sr);
      out = out.map((x) => fit(x, n + tailN));
      if (fx.echo > 0) out = echo(out, sr, fx.echo, opt.bpm, 0);
      if (fx.verb > 0) out = reverb(out, sr, fx.verb, 0);
      if (mode === 'wrap') {
        out = out.map((x) => {
          const y = x.slice(0, n);
          for (let i = n; i < x.length; i++) y[i % n] += x[i];
          return y;
        });
      } else if (mode === 'extend') {
        // sem o silêncio do fim da cauda
        let end = n;
        for (const x of out) for (let i = x.length - 1; i >= end; i--) if (Math.abs(x[i]) > 1e-4) { end = i + 1; break; }
        end = Math.min(out[0].length, end + Math.round(0.01 * sr));
        out = out.map((x) => x.slice(0, end));
        out.tail = end - n;
      }
    }
    if (!out.tail) out.tail = 0;
    return out;
  }

  // ---------- efeitos da rack (a ideia vem do BonBloop: filtro DJ, drive, dust, eco e reverb) ----------
  // Todos num botão só, de 0 a 100 (o filtro vai de −100 a 100). Ruído com semente fixa: o mesmo
  // ajuste sai sempre igual (o cache e o Salvar dependem disso).
  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      return (s >>> 0) / 4294967296;
    };
  }
  function bq(type, f0, sr, q) {
    const w = (TWO_PI * Math.min(Math.max(f0, 10), sr * 0.45)) / sr;
    const cw = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    const lp = type === 'lowpass';
    const b1 = lp ? 1 - cw : -(1 + cw);
    const b0 = lp ? (1 - cw) / 2 : (1 + cw) / 2;
    return [b0 / a0, b1 / a0, b0 / a0, (-2 * cw) / a0, (1 - alpha) / a0];
  }
  // Filtro DJ: para baixo fecha um passa-baixa (até ~90 Hz), para cima abre um passa-alta (até ~5 kHz)
  function djFilter(chs, sr, v) {
    const t = Math.min(1, Math.abs(v) / 100);
    if (t < 1e-3) return;
    const c = v < 0 ? bq('lowpass', 20000 * Math.pow(90 / 20000, t), sr, 0.9 + 0.5 * t) : bq('highpass', 20 * Math.pow(5000 / 20, t), sr, 0.9 + 0.5 * t);
    for (const x of chs) runBiquad(x, c);
  }
  // Drive: tanh com o pico de volta ao lugar, e um pouco menos de agudo quanto mais sujo
  function drive(chs, sr, amt) {
    const t = Math.min(1, amt / 100);
    if (t < 1e-3) return;
    const k = Math.pow(10, (t * 30) / 20);
    const norm = 1 / Math.tanh(k);
    const tone = bq('lowpass', 16000 - 9000 * t, sr, 0.707);
    for (const x of chs) {
      for (let i = 0; i < x.length; i++) x[i] = Math.tanh(k * x[i]) * norm * (1 - 0.25 * t);
      runBiquad(x, tone);
    }
  }
  // Dust: sampler antigo + disco. Menos taxa e menos bits, um passa-baixa de máquina velha,
  // chiado e estalos de vinil, tudo subindo junto
  function dust(chs, sr, amt) {
    const t = Math.min(1, amt / 100);
    if (t < 1e-3) return;
    const rate = 40000 * Math.pow(12000 / 40000, t); // a taxa "da máquina"
    const step = Math.max(1, sr / rate);
    const bits = Math.round(16 - 8 * t); // 16 → 8 bits
    const q = Math.pow(2, bits - 1);
    const lp = bq('lowpass', Math.min(rate * 0.45, 14000), sr, 0.707);
    const hiss = 0.0015 * t;
    const clicks = 0.6 + 7 * t; // estalos por segundo
    chs.forEach((x, ch) => {
      const rnd = rng(0x9e3779b9 + ch * 7919 + Math.round(amt * 13));
      let held = 0;
      let acc = step;
      let crackle = 0;
      for (let i = 0; i < x.length; i++) {
        acc += 1;
        if (acc >= step) {
          acc -= step;
          held = Math.round(Math.tanh(x[i] * (1 + 1.5 * t)) * q) / q;
        }
        let v = held + (rnd() * 2 - 1) * hiss;
        if (rnd() < clicks / sr) crackle = (rnd() < 0.5 ? -1 : 1) * (0.02 + 0.1 * t * rnd());
        v += crackle;
        crackle *= 0.55;
        x[i] = v;
      }
      runBiquad(x, lp);
    });
  }
  function fit(x, n) {
    if (x.length === n) return x;
    const y = new Float32Array(n);
    y.set(x.subarray(0, Math.min(n, x.length)));
    return y;
  }
  // Eco: colcheia pontuada no BPM (sem BPM, 375 ms), de um lado para o outro no estéreo,
  // cada volta mais escura
  function echoTail(amt, bpm) {
    const t = Math.min(1, amt / 100);
    const time = bpm ? Math.min(1.5, (60 / bpm) * 0.75) : 0.375;
    const fb = 0.25 + 0.45 * t;
    return { t, time, fb, tail: Math.min(5, (time * Math.log(0.001)) / Math.log(fb)) };
  }
  function echo(chs, sr, amt, bpm, tailN) {
    const { t, time, fb } = echoTail(amt, bpm);
    const d = Math.max(1, Math.round(time * sr));
    const wet = 0.15 + 0.45 * t;
    const n = chs[0].length + tailN;
    const ins = chs.map((x) => fit(x, n));
    const st = ins.length > 1;
    const bufs = [new Float32Array(d), new Float32Array(d)];
    const damp = Math.exp((-TWO_PI * 3500) / sr);
    const lpS = [0, 0];
    const out = ins.map((x) => new Float32Array(n));
    let p = 0;
    for (let i = 0; i < n; i++) {
      const l = ins[0][i];
      const r = st ? ins[1][i] : l;
      const dl = bufs[0][p];
      const dr = bufs[1][p];
      lpS[0] = dl + (lpS[0] - dl) * damp;
      lpS[1] = dr + (lpS[1] - dr) * damp;
      // pingue-pongue: o que sai de um lado volta pelo outro
      bufs[0][p] = (st ? (l + r) * 0.5 : l) + lpS[1] * fb;
      bufs[1][p] = lpS[0] * fb;
      if (st) {
        out[0][i] = l + dl * wet;
        out[1][i] = r + dr * wet;
      } else out[0][i] = l + (dl + dr) * wet * 0.7;
      if (++p >= d) p = 0;
    }
    return out;
  }
  // Reverb: dois difusores e quatro linhas misturadas por uma matriz de Hadamard (uma FDN),
  // com o agudo morrendo antes do grave
  function verbTail(amt) {
    const t = Math.min(1, amt / 100);
    return { t, rt: 0.7 + 2.6 * t, tail: Math.min(5, 0.7 + 2.6 * t) };
  }
  function reverb(chs, sr, amt, tailN) {
    const { t, rt } = verbTail(amt);
    const k = sr / 44100;
    const lens = [1559, 1931, 2389, 2791].map((x) => Math.round(x * k));
    const lines = lens.map((L) => new Float32Array(L));
    const g = lens.map((L) => Math.pow(10, (-3 * L) / (rt * sr)));
    const pos = [0, 0, 0, 0];
    const lpS = [0, 0, 0, 0];
    const damp = Math.exp((-TWO_PI * (7000 - 3500 * t)) / sr);
    const apL = [Math.round(556 * k), Math.round(441 * k)];
    const ap = apL.map((L) => new Float32Array(L));
    const apP = [0, 0];
    const pre = Math.round(0.012 * sr);
    const preB = new Float32Array(pre + 1);
    let preP = 0;
    const n = chs[0].length + tailN;
    const ins = chs.map((x) => fit(x, n));
    const st = ins.length > 1;
    const out = ins.map((x) => x.slice());
    const wet = 0.12 + 0.38 * t;
    for (let i = 0; i < n; i++) {
      let x = st ? (ins[0][i] + ins[1][i]) * 0.5 : ins[0][i];
      preB[preP] = x;
      preP = (preP + 1) % preB.length;
      x = preB[preP];
      for (let a = 0; a < 2; a++) {
        const b = ap[a][apP[a]];
        const y = -0.6 * x + b;
        ap[a][apP[a]] = x + 0.6 * y;
        apP[a] = (apP[a] + 1) % ap[a].length;
        x = y;
      }
      const o = [0, 0, 0, 0];
      for (let j = 0; j < 4; j++) {
        const v = lines[j][pos[j]];
        lpS[j] = v + (lpS[j] - v) * damp;
        o[j] = lpS[j];
      }
      // Hadamard 4×4 (normalizada)
      const h0 = (o[0] + o[1] + o[2] + o[3]) * 0.5;
      const h1 = (o[0] - o[1] + o[2] - o[3]) * 0.5;
      const h2 = (o[0] + o[1] - o[2] - o[3]) * 0.5;
      const h3 = (o[0] - o[1] - o[2] + o[3]) * 0.5;
      const hs = [h0, h1, h2, h3];
      for (let j = 0; j < 4; j++) {
        lines[j][pos[j]] = x + hs[j] * g[j];
        if (++pos[j] >= lens[j]) pos[j] = 0;
      }
      const L = (o[0] + o[2]) * 0.7;
      const R = (o[1] + o[3]) * 0.7;
      if (st) {
        out[0][i] += L * wet;
        out[1][i] += R * wet;
      } else out[0][i] += (L + R) * 0.5 * wet;
    }
    return out;
  }
  // cauda do eco e do reverb, em segundos (0 = nada)
  function fxTail(fx, bpm) {
    let s = 0;
    if (fx.echo > 0) s = Math.max(s, echoTail(fx.echo, bpm).tail);
    if (fx.verb > 0) s = Math.max(s, verbTail(fx.verb).tail);
    return s;
  }

  // ---------- WAV ----------
  function encodeWav(chs, sr, bits = 16) {
    const nch = chs.length;
    const n = chs[0].length;
    const float = bits === 32;
    const bps = bits / 8;
    const dataLen = n * nch * bps;
    const buf = new ArrayBuffer(44 + dataLen);
    const v = new DataView(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF');
    v.setUint32(4, 36 + dataLen, true);
    str(8, 'WAVE');
    str(12, 'fmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, float ? 3 : 1, true);
    v.setUint16(22, nch, true);
    v.setUint32(24, sr, true);
    v.setUint32(28, sr * nch * bps, true);
    v.setUint16(32, nch * bps, true);
    v.setUint16(34, bits, true);
    str(36, 'data');
    v.setUint32(40, dataLen, true);
    let o = 44;
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < nch; c++) {
        const s = chs[c][i];
        if (float) { v.setFloat32(o, s, true); o += 4; continue; }
        if (bits === 16) {
          const d = (Math.random() - Math.random()) / 32768; // dither TPDF
          const x = clamp(s + d, -1, 1);
          v.setInt16(o, x < 0 ? Math.round(x * 32768) : Math.round(x * 32767), true);
          o += 2;
        } else {
          const x = clamp(s, -1, 1);
          let q = x < 0 ? Math.round(x * 8388608) : Math.round(x * 8388607);
          if (q < 0) q += 16777216;
          v.setUint8(o, q & 255); v.setUint8(o + 1, (q >> 8) & 255); v.setUint8(o + 2, (q >> 16) & 255);
          o += 3;
        }
      }
    }
    return new Uint8Array(buf);
  }

  // ---------- MP3 (pelo lamejs, carregado à parte em lib/vendor/lame.min.js) ----------
  // O MP3 só aceita até 48 kHz; quem chama já reamostra.
  function encodeMp3(chs, sr, kbps = 320, lame = global.lamejs) {
    if (!lame || !lame.Mp3Encoder) throw new Error('MP3: lamejs não carregado');
    const nch = Math.min(2, chs.length);
    const enc = new lame.Mp3Encoder(nch, sr, kbps);
    const n = chs[0].length;
    const toI16 = (c) => {
      const o = new Int16Array(n);
      for (let i = 0; i < n; i++) {
        const x = clamp(c[i], -1, 1);
        o[i] = x < 0 ? Math.round(x * 32768) : Math.round(x * 32767);
      }
      return o;
    };
    const L = toI16(chs[0]);
    const R = nch > 1 ? toI16(chs[1]) : null;
    const parts = [];
    let total = 0;
    const push = (buf) => {
      if (!buf || !buf.length) return;
      const u = new Uint8Array(buf.buffer, buf.byteOffset, buf.length).slice();
      parts.push(u);
      total += u.length;
    };
    const block = 1152;
    for (let i = 0; i < n; i += block) {
      const l = L.subarray(i, i + block);
      push(R ? enc.encodeBuffer(l, R.subarray(i, i + block)) : enc.encodeBuffer(l));
    }
    push(enc.flush());
    const out = new Uint8Array(total);
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }

  function decodeWav(bytes) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let o = 12;
    let fmt = null;
    while (o + 8 <= v.byteLength) {
      const id = String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
      const len = v.getUint32(o + 4, true);
      if (id === 'fmt ') fmt = { tag: v.getUint16(o + 8, true), nch: v.getUint16(o + 10, true), sr: v.getUint32(o + 12, true), bits: v.getUint16(o + 22, true) };
      if (id === 'data' && fmt) {
        const bps = fmt.bits / 8;
        const n = Math.floor(len / (bps * fmt.nch));
        const chs = Array.from({ length: fmt.nch }, () => new Float32Array(n));
        let p = o + 8;
        for (let i = 0; i < n; i++) for (let c = 0; c < fmt.nch; c++) {
          let s;
          if (fmt.tag === 3) s = v.getFloat32(p, true);
          else if (fmt.bits === 16) s = v.getInt16(p, true) / 32768;
          else if (fmt.bits === 24) { let q = v.getUint8(p) | (v.getUint8(p + 1) << 8) | (v.getUint8(p + 2) << 16); if (q & 0x800000) q -= 16777216; s = q / 8388608; }
          else s = 0;
          chs[c][i] = s;
          p += bps;
        }
        return { sampleRate: fmt.sr, channels: chs };
      }
      o += 8 + len + (len & 1);
    }
    throw new Error('WAV inválido');
  }

  // ---------- FFT complexa (radix 2, no lugar) ----------
  class FFT {
    constructor(n) {
      const levels = Math.round(Math.log2(n));
      if (1 << levels !== n) throw new Error('FFT: tamanho precisa ser potência de 2');
      this.n = n;
      this.cos = new Float64Array(n / 2);
      this.sin = new Float64Array(n / 2);
      for (let i = 0; i < n / 2; i++) {
        this.cos[i] = Math.cos((TWO_PI * i) / n);
        this.sin[i] = Math.sin((TWO_PI * i) / n);
      }
      this.rev = new Uint32Array(n);
      for (let i = 0; i < n; i++) {
        let x = i, r = 0;
        for (let b = 0; b < levels; b++) { r = (r << 1) | (x & 1); x >>>= 1; }
        this.rev[i] = r;
      }
    }

    // inverse=true calcula a inversa sem dividir por n
    transform(re, im, inverse = false) {
      const { n, rev, cos } = this;
      const sin = this.sin;
      const sg = inverse ? -1 : 1;
      for (let i = 0; i < n; i++) {
        const j = rev[i];
        if (j > i) {
          let t = re[i]; re[i] = re[j]; re[j] = t;
          t = im[i]; im[i] = im[j]; im[j] = t;
        }
      }
      for (let size = 2; size <= n; size <<= 1) {
        const half = size >>> 1;
        const step = n / size;
        for (let i = 0; i < n; i += size) {
          for (let j = 0, k = 0; j < half; j++, k += step) {
            const a = i + j;
            const b = a + half;
            const wr = cos[k];
            const wi = sg * sin[k];
            const tr = re[b] * wr + im[b] * wi;
            const ti = im[b] * wr - re[b] * wi;
            re[b] = re[a] - tr; im[b] = im[a] - ti;
            re[a] += tr; im[a] += ti;
          }
        }
      }
    }
  }

  // ---------- ataques (para picotar) ----------
  // sensitivity 0..1. Devolve os tempos (s) dos ataques, no máximo `max`.
  function detectOnsets(chs, sr, opts = {}) {
    const sensitivity = clamp(opts.sensitivity ?? 0.5, 0, 1);
    const max = opts.max ?? 64;
    const minGap = opts.minGap ?? 0.06;
    const x = mixdown(chs);
    const N = 1024;
    const H = 256;
    const fft = new FFT(N);
    const win = new Float64Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((TWO_PI * i) / N);
    const frames = Math.max(0, Math.floor((x.length - N) / H) + 1);
    if (frames < 3) return [];
    const bins = N / 2;
    let prev = new Float64Array(bins);
    let cur = new Float64Array(bins);
    const re = new Float64Array(N);
    const im = new Float64Array(N);
    const flux = new Float64Array(frames);
    for (let f = 0; f < frames; f++) {
      const o = f * H;
      for (let i = 0; i < N; i++) { re[i] = x[o + i] * win[i]; im[i] = 0; }
      fft.transform(re, im);
      let s = 0;
      for (let k = 1; k < bins; k++) {
        const m = Math.log1p(100 * Math.hypot(re[k], im[k]));
        cur[k] = m;
        const d = m - prev[k];
        if (d > 0 && f > 0) s += d;
      }
      flux[f] = s;
      const t = prev; prev = cur; cur = t;
    }
    let mx = 0;
    for (let f = 0; f < frames; f++) if (flux[f] > mx) mx = flux[f];
    if (mx <= 0) return [];
    for (let f = 0; f < frames; f++) flux[f] /= mx;
    const delta = 0.02 + (1 - sensitivity) * 0.3;
    const W = 8;
    const cands = [];
    for (let f = 1; f < frames - 1; f++) {
      let isMax = true;
      for (let d = -3; d <= 3 && isMax; d++) if (d && f + d >= 0 && f + d < frames && flux[f + d] > flux[f]) isMax = false;
      if (!isMax) continue;
      let mean = 0, cnt = 0;
      for (let d = -W; d <= W; d++) if (f + d >= 0 && f + d < frames) { mean += flux[f + d]; cnt++; }
      mean /= cnt;
      if (flux[f] > mean + delta) cands.push({ t: (f * H + N / 2 - N / 8) / sr, s: flux[f] });
    }
    cands.sort((a, b) => b.s - a.s);
    const chosen = [];
    for (const c of cands) {
      if (chosen.length >= max) break;
      if (chosen.every((o) => Math.abs(o - c.t) >= minGap)) chosen.push(c.t);
    }
    return chosen.map((t) => snapZero(chs, sr, Math.max(0, t))).sort((a, b) => a - b);
  }

  function equalSlices(start, end, n) {
    const out = [];
    for (let i = 1; i < n; i++) out.push(start + ((end - start) * i) / n);
    return out;
  }

  // Fatias a partir dos pontos de corte: [{start, end}] dentro do trecho cortado.
  function sliceRegions(trim, cuts) {
    const pts = [trim.start, ...cuts.filter((t) => t > trim.start + 1e-4 && t < trim.end - 1e-4).sort((a, b) => a - b), trim.end];
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) out.push({ start: pts[i], end: pts[i + 1] });
    return out;
  }

  // ---------- separação em stems ----------
  // Separação por processamento de sinal (sem rede neural):
  // HPSS (mediana no tempo × na frequência) separa o que sustenta do que bate;
  // o que é harmônico, centralizado e na faixa da voz vai para VOZES;
  // o que é harmônico e grave vai para BAIXO; o percussivo vai para BATERIA;
  // o resto vai para OUTROS. As quatro máscaras somam 1: juntando os stems, volta o original.
  const STEMS = ['vocals', 'drums', 'bass', 'other'];

  function median(arr, tmp, len) {
    for (let i = 0; i < len; i++) {
      const v = arr[i];
      let j = i - 1;
      while (j >= 0 && tmp[j] > v) { tmp[j + 1] = tmp[j]; j--; }
      tmp[j + 1] = v;
    }
    return tmp[len >> 1];
  }

  function separateStems(chs, sr, onProgress) {
    const N = 4096;
    const H = 1024;
    const K = 17; // mediana no tempo (quadros)
    const F = 17; // mediana na frequência (bins)
    const C = K >> 1;
    const bins = N / 2 + 1;
    const stereo = chs.length > 1;
    const l = chs[0];
    const r = stereo ? chs[1] : chs[0];
    const n = l.length;
    const frames = Math.ceil((n + N) / H) + 1;
    const fft = new FFT(N);
    const win = new Float64Array(N);
    for (let i = 0; i < N; i++) win[i] = Math.sqrt(0.5 - 0.5 * Math.cos((TWO_PI * i) / N)); // raiz de Hann
    const outs = {};
    for (const s of STEMS) outs[s] = [new Float32Array(n), new Float32Array(n)];

    // anel com os K últimos quadros
    const ring = Array.from({ length: K }, () => ({
      lr: new Float64Array(bins), li: new Float64Array(bins),
      rr: new Float64Array(bins), ri: new Float64Array(bins),
      mag: new Float64Array(bins), valid: false,
    }));
    const re = new Float64Array(N);
    const im = new Float64Array(N);
    const tcol = new Float64Array(K);
    const tmp = new Float64Array(Math.max(K, F));
    const harm = new Float64Array(bins);
    const perc = new Float64Array(bins);
    const binHz = sr / N;
    const wBass = new Float64Array(bins);
    const wVoc = new Float64Array(bins);
    const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
    for (let k = 0; k < bins; k++) {
      const f = k * binHz;
      wBass[k] = 1 - smooth((f - 110) / 140);
      wVoc[k] = smooth((f - 140) / 160) * (1 - smooth((f - 7000) / 4000));
    }
    const masks = { vocals: new Float64Array(bins), drums: new Float64Array(bins), bass: new Float64Array(bins), other: new Float64Array(bins) };
    const lastRep = { t: 0 };

    const analyze = (f, slot) => {
      const o = f * H - N; // começa antes do sinal, para cobrir as bordas
      for (let i = 0; i < N; i++) {
        const p = o + i;
        const inside = p >= 0 && p < n;
        re[i] = inside ? l[p] * win[i] : 0;
        im[i] = inside ? r[p] * win[i] : 0;
      }
      fft.transform(re, im);
      for (let k = 0; k < bins; k++) {
        const k2 = (N - k) % N;
        const zr = re[k], zi = im[k], cr = re[k2], ci = -im[k2];
        const Lr = 0.5 * (zr + cr), Li = 0.5 * (zi + ci);
        const Rr = 0.5 * (zi - ci), Ri = -0.5 * (zr - cr);
        slot.lr[k] = Lr; slot.li[k] = Li; slot.rr[k] = Rr; slot.ri[k] = Ri;
        slot.mag[k] = 0.5 * (Math.hypot(Lr, Li) + Math.hypot(Rr, Ri));
      }
      slot.valid = true;
    };

    const synth = (f, slot) => {
      // máscaras do quadro central
      const mag = slot.mag;
      for (let k = 0; k < bins; k++) {
        let cnt = 0;
        for (let j = 0; j < K; j++) if (ring[j].valid) tcol[cnt++] = ring[j].mag[k];
        harm[k] = cnt ? median(tcol, tmp, cnt) : 0;
      }
      for (let k = 0; k < bins; k++) {
        const a = Math.max(0, k - (F >> 1));
        const b = Math.min(bins - 1, k + (F >> 1));
        let cnt = 0;
        for (let j = a; j <= b; j++) tcol[cnt++] = mag[j];
        // tcol tem K posições; F == K
        perc[k] = median(tcol, tmp, cnt);
      }
      for (let k = 0; k < bins; k++) {
        const h2 = harm[k] * harm[k];
        const p2 = perc[k] * perc[k];
        const mp = p2 + h2 > 1e-20 ? p2 / (p2 + h2) : 0.5;
        const mh = 1 - mp;
        let psi = 1;
        if (stereo) {
          const lr = slot.lr[k], li = slot.li[k], rr = slot.rr[k], ri = slot.ri[k];
          const e = lr * lr + li * li + rr * rr + ri * ri;
          psi = e > 1e-20 ? Math.max(0, (2 * (lr * rr + li * ri)) / e) : 0;
        }
        const psi4 = psi * psi * psi * psi;
        const v = mh * psi4 * wVoc[k] * (1 - wBass[k]);
        const b = mh * wBass[k];
        masks.vocals[k] = v;
        masks.bass[k] = b;
        masks.drums[k] = mp;
        masks.other[k] = Math.max(0, mh - v - b);
      }
      const o = f * H - N;
      for (const s of STEMS) {
        const m = masks[s];
        for (let k = 0; k < bins; k++) {
          const g = m[k];
          // Y = L + iR (meia banda); a outra metade é o conjugado
          re[k] = g * (slot.lr[k] - slot.ri[k]);
          im[k] = g * (slot.li[k] + slot.rr[k]);
        }
        for (let k = bins; k < N; k++) {
          const k2 = N - k;
          const g = m[k2];
          re[k] = g * (slot.lr[k2] + slot.ri[k2]);
          im[k] = g * (-slot.li[k2] + slot.rr[k2]);
        }
        fft.transform(re, im, true);
        const [ol, or] = outs[s];
        const norm = 1 / (N * 2); // raiz-de-Hann² com 75% de sobreposição soma 2
        for (let i = 0; i < N; i++) {
          const p = o + i;
          if (p < 0 || p >= n) continue;
          ol[p] += re[i] * win[i] * norm;
          or[p] += im[i] * win[i] * norm;
        }
      }
    };

    for (let f = 0; f < frames + C; f++) {
      const slot = ring[f % K];
      if (f < frames) analyze(f, slot);
      else slot.valid = false;
      const c = f - C;
      if (c >= 0 && c < frames) synth(c, ring[c % K]);
      if (onProgress) {
        const now = Date.now();
        if (now - lastRep.t > 200) { lastRep.t = now; onProgress(f / (frames + C)); }
      }
    }
    const res = {};
    for (const s of STEMS) res[s] = stereo ? outs[s] : [outs[s][0]];
    return res;
  }

  const api = {
    dbToGain, clamp, mixdown, region, peakOf, silenceTrim, overview, peaks, snapZero,
    defaultFx, isNeutral, applyFx, fxTail, resample, resampleBy, biquad, stretch, pitchShift,
    encodeWav, encodeMp3, decodeWav, FFT, detectOnsets, equalSlices, sliceRegions,
    separateStems, STEMS,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.PicoteDSP = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
