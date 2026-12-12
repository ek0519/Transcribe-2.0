/**
 * AudioWorkletProcessor that downmixes tab audio to mono, resamples from the
 * AudioContext hardware sample rate to 16kHz Float32 PCM, and posts fixed
 * 1600-sample (100ms) ArrayBuffer frames to the offscreen document.
 */
const TARGET_SAMPLE_RATE = 16000;
const CHUNK_SAMPLES = 1600;

class PcmResamplerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / TARGET_SAMPLE_RATE;
    this.lastSample = 0;
    this.nextInputPos = 0;
    this.chunkBuffer = new Float32Array(CHUNK_SAMPLES);
    this.chunkOffset = 0;
    this.rmsAccum = 0;
    this.rmsCount = 0;

    this.port.onmessage = (event) => {
      if (event.data && event.data.type === 'flush') {
        this.flush();
      }
    };
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0 || input[0].length === 0) {
      return true;
    }

    const frameCount = input[0].length;
    const channelCount = input.length;
    const mono =
      channelCount === 1 ? input[0] : this.downmix(input, frameCount, channelCount);

    if (sampleRate === TARGET_SAMPLE_RATE) {
      for (let i = 0; i < mono.length; i++) {
        this.pushSample(mono[i]);
      }
      this.lastSample = mono[mono.length - 1];
      return true;
    }

    while (this.nextInputPos < mono.length) {
      const idx0 = Math.floor(this.nextInputPos);
      const frac = this.nextInputPos - idx0;
      const s0 = idx0 < 0 ? this.lastSample : mono[idx0];

      if (frac === 0) {
        this.pushSample(s0);
        this.nextInputPos += this.ratio;
        continue;
      }

      const idx1 = idx0 + 1;
      if (idx1 >= mono.length) {
        break;
      }

      const s1 = mono[idx1];
      this.pushSample(s0 + (s1 - s0) * frac);
      this.nextInputPos += this.ratio;
    }

    this.lastSample = mono[mono.length - 1];
    this.nextInputPos -= mono.length;
    return true;
  }

  downmix(channels, frameCount, channelCount) {
    const mono = new Float32Array(frameCount);
    const inv = 1 / channelCount;
    for (let i = 0; i < frameCount; i++) {
      let sum = 0;
      for (let ch = 0; ch < channelCount; ch++) {
        sum += channels[ch][i];
      }
      mono[i] = sum * inv;
    }
    return mono;
  }

  pushSample(sample) {
    this.chunkBuffer[this.chunkOffset++] = sample;
    this.rmsAccum += sample * sample;
    this.rmsCount++;

    if (this.chunkOffset >= CHUNK_SAMPLES) {
      const buffer = this.chunkBuffer.buffer;
      const rms = Math.min(1, Math.sqrt(this.rmsAccum / Math.max(1, this.rmsCount)));
      this.port.postMessage({ type: 'pcm', buffer, rms }, [buffer]);
      this.chunkBuffer = new Float32Array(CHUNK_SAMPLES);
      this.chunkOffset = 0;
      this.rmsAccum = 0;
      this.rmsCount = 0;
    }
  }

  flush() {
    if (this.chunkOffset > 0) {
      const remainder = this.chunkBuffer.slice(0, this.chunkOffset);
      const rms = Math.min(1, Math.sqrt(this.rmsAccum / Math.max(1, this.rmsCount)));
      this.port.postMessage({ type: 'pcm', buffer: remainder.buffer, rms }, [
        remainder.buffer,
      ]);
      this.chunkBuffer = new Float32Array(CHUNK_SAMPLES);
      this.chunkOffset = 0;
      this.rmsAccum = 0;
      this.rmsCount = 0;
    }
  }
}

registerProcessor('pcm-resampler-processor', PcmResamplerProcessor);
