// Gera uma "música" estéreo de 8 s a 120 BPM e salva na biblioteca, para a prévia.
(function (global) {
  function song(sr = 48000, sec = 8) {
    const n = sr * sec;
    const L = new Float32Array(n);
    const R = new Float32Array(n);
    const beat = 0.5;
    const rnd = (() => {
      let s = 7;
      return () => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1;
    })();
    const add = (t0, len, fn, panL = 1, panR = 1) => {
      const a = Math.round(t0 * sr);
      const m = Math.round(len * sr);
      for (let i = 0; i < m && a + i < n; i++) {
        const v = fn(i / sr);
        L[a + i] += v * panL;
        R[a + i] += v * panR;
      }
    };
    const silence = 0.4; // começa com silêncio, para o corte automático
    for (let b = 0; b < (sec - silence) / beat; b++) {
      const t = silence + b * beat;
      add(t, 0.35, (x) => Math.sin(2 * Math.PI * (50 + 90 * Math.exp(-x * 30)) * x) * Math.exp(-x * 9) * 0.8);
      if (b % 2 === 1) add(t, 0.2, (x) => rnd() * Math.exp(-x * 22) * 0.45);
      add(t + beat / 2, 0.05, (x) => rnd() * Math.exp(-x * 80) * 0.18, 0.7, 1);
    }
    const roots = [45, 41, 48, 43]; // A F C G (MIDI)
    const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
    roots.forEach((r, i) => {
      const t = silence + i * 4 * beat;
      add(t, 4 * beat, (x) => Math.sin(2 * Math.PI * hz(r - 12) * x) * 0.35 * Math.min(1, x * 40));
      const chord = i === 0 ? [57, 60, 64] : i === 1 ? [53, 57, 60] : i === 2 ? [60, 64, 67] : [55, 59, 62];
      chord.forEach((m, k) =>
        add(t, 4 * beat, (x) => (Math.sin(2 * Math.PI * hz(m) * x) + 0.3 * Math.sin(4 * Math.PI * hz(m) * x)) * 0.06 * Math.min(1, x * 8), k === 1 ? 0.3 : 1, k === 1 ? 1 : 0.3),
      );
      const mel = [69, 72, 76, 74];
      mel.forEach((m, k) =>
        add(t + k * beat, beat * 0.95, (x) => {
          const f = hz(m + (i === 2 ? -2 : 0)) * (1 + 0.006 * Math.sin(2 * Math.PI * 5.5 * x));
          let s = 0;
          for (let h = 1; h <= 6; h++) s += Math.sin(2 * Math.PI * f * h * x) / (h * h);
          return s * 0.12 * Math.min(1, x * 20) * Math.min(1, (beat * 0.95 - x) * 20);
        }),
      );
    });
    return { sr, chs: [L, R] };
  }

  async function makeTake(name, site) {
    const { sr, chs } = song();
    const D = PicoteDSP;
    const id = PicoteDB.newId();
    const dur = chs[0].length / sr;
    await PicoteDB.putAudio(id, sr, chs);
    await PicoteDB.putTake({
      id,
      name,
      site,
      url: 'https://' + site + '/watch?v=demo',
      createdAt: Date.now(),
      sampleRate: sr,
      channels: 2,
      length: chs[0].length,
      duration: dur,
      trim: D.silenceTrim(chs, sr, -50),
      loop: false,
      cuts: [],
      sliceFx: [],
      fx: D.defaultFx(),
      bpm: 120,
      key: { short: 'Am', name: 'Lá menor', camelot: '8A' },
      overview: D.overview(chs, 600),
    });
    return id;
  }

  global.PicoteSynth = { song, makeTake };
})(window);
