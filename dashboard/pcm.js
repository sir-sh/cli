// Run at the context's 16 kHz. Send 32 ms blocks to the page, never to the speakers.
class SirPCM extends AudioWorkletProcessor {
  constructor() {
    super();
    this.samples = new Int16Array(512);
    this.index = 0;
  }
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel) {
      for (const sample of channel) {
        this.samples[this.index++] = Math.round(Math.max(-1, Math.min(1, sample)) * 32767);
        if (this.index === this.samples.length) {
          this.port.postMessage(this.samples);
          this.index = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('sir-pcm', SirPCM);
