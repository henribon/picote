// Copia o som da aba em blocos de 4096 quadros, nos dois canais.
class PicoteRec extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 4096;
    this.l = new Float32Array(this.size);
    this.r = new Float32Array(this.size);
    this.n = 0;
  }

  process(inputs) {
    const input = inputs[0];
    const left = input && input[0];
    const right = (input && input[1]) || left;
    const frames = left ? left.length : 128;
    for (let i = 0; i < frames; i++) {
      this.l[this.n] = left ? left[i] : 0;
      this.r[this.n] = right ? right[i] : 0;
      this.n++;
      if (this.n === this.size) {
        this.port.postMessage({ l: this.l, r: this.r }, [this.l.buffer, this.r.buffer]);
        this.l = new Float32Array(this.size);
        this.r = new Float32Array(this.size);
        this.n = 0;
      }
    }
    return true;
  }
}

registerProcessor('picote-rec', PicoteRec);
