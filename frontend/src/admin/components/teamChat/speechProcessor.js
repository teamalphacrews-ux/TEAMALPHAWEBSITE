// A gentle downward expander for residual room sound after device noise
// suppression. No buffering or audio leaves this device. The mono output
// is an offset for a GainNode's gain, never the microphone samples.
class SpeechEnvelope extends globalThis.AudioWorkletProcessor {
  constructor() {
    super();
    this.active = true;
    this.port.onmessage = () => { this.active = false; };
    this.floor = 0.0015;
    this.level = 0;
    this.hold = 0;
    this.reduction = 0;
    this.rate = globalThis.sampleRate;
  }

  process(inputs, outputs) {
    if (!this.active) return false;
    const input = inputs[0][0];
    if (!input) return true;
    const control = outputs[0][0];
    let sum = 0;
    for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
    const rms = Math.sqrt(sum / input.length);
    const seconds = input.length / this.rate;
    // Smooth the noise estimate across individual cycles of low hum.
    // Cap its rise so even prolonged speech cannot close the expander
    // on normal speech. A single noisy block won't trigger a long hold.
    this.level += (rms - this.level) * (1 - Math.exp(-seconds / 0.018));
    const base = Math.min(this.level, 0.007);
    this.floor += (base - this.floor) * (1 - Math.exp(-seconds / (base < this.floor ? 0.08 : 0.45)));
    this.floor = Math.max(0.00022, this.floor);
    const speech = Math.min(1, Math.max(0, (Math.max(rms, this.level) / this.floor - 1.55) / 1.25));
    if (this.level > this.floor * 2.15) this.hold = 0.15;
    else this.hold = Math.max(0, this.hold - seconds);
    // Retain at least a third of the signal. Open in a millisecond for
    // consonants and fade down slowly between phrases, without hard gating.
    const target = this.hold ? 0 : (1 - speech) * 0.66;
    const speed = 1 - Math.exp(-1 / (this.rate * (target < this.reduction ? 0.001 : 0.12)));
    for (let i = 0; i < control.length; i++) {
      this.reduction += (target - this.reduction) * speed;
      control[i] = -this.reduction;
    }
    return true;
  }
}

globalThis.registerProcessor('studio-speech-envelope', SpeechEnvelope);
