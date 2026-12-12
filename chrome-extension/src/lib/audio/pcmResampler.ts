export const TARGET_SAMPLE_RATE = 16000;
export const DEFAULT_CHUNK_SAMPLES = 1600; // 100ms at 16kHz

/**
 * Downmixes multi-channel Web Audio planar buffers into a mono Float32Array.
 */
export function downmixToMono(channels: readonly Float32Array[]): Float32Array {
  const first = channels[0];
  if (!first) return new Float32Array(0);
  const frameCount = first.length;
  if (channels.length === 1) {
    return new Float32Array(first);
  }

  const mono = new Float32Array(frameCount);
  const invChannels = 1 / channels.length;
  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    for (let ch = 0; ch < channels.length; ch++) {
      const channel = channels[ch];
      if (channel) {
        sum += channel[i] ?? 0;
      }
    }
    mono[i] = sum * invChannels;
  }
  return mono;
}

/**
 * Computes root-mean-square amplitude in [0, 1] for level meters.
 */
export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i] ?? 0;
    sumSq += s * s;
  }
  return Math.min(1, Math.sqrt(sumSq / samples.length));
}

/**
 * Stateful streaming resampler and chunker converting arbitrary-rate audio
 * into fixed-size 16kHz Mono Float32 PCM frames.
 */
export class StreamingPcmResampler {
  readonly inputSampleRate: number;
  readonly targetSampleRate: number;
  readonly chunkSamples: number;
  private readonly ratio: number;

  private lastSample = 0;
  private nextInputPos = 0;
  private chunkBuffer: Float32Array;
  private chunkOffset = 0;

  constructor(
    inputSampleRate: number,
    targetSampleRate: number = TARGET_SAMPLE_RATE,
    chunkSamples: number = DEFAULT_CHUNK_SAMPLES,
  ) {
    if (inputSampleRate <= 0 || targetSampleRate <= 0) {
      throw new Error('Sample rates must be positive numbers');
    }
    this.inputSampleRate = inputSampleRate;
    this.targetSampleRate = targetSampleRate;
    this.chunkSamples = chunkSamples;
    this.ratio = inputSampleRate / targetSampleRate;
    this.chunkBuffer = new Float32Array(chunkSamples);
  }

  pushChannels(channels: readonly Float32Array[]): Float32Array[] {
    const mono = downmixToMono(channels);
    return this.pushMono(mono);
  }

  pushMono(mono: Float32Array): Float32Array[] {
    if (mono.length === 0) return [];
    const emitted: Float32Array[] = [];

    if (this.inputSampleRate === this.targetSampleRate) {
      for (let i = 0; i < mono.length; i++) {
        this.pushOutputSample(mono[i] ?? 0, emitted);
      }
      this.lastSample = mono[mono.length - 1] ?? 0;
      return emitted;
    }

    while (this.nextInputPos < mono.length) {
      const idx0 = Math.floor(this.nextInputPos);
      const frac = this.nextInputPos - idx0;
      const s0 = idx0 < 0 ? this.lastSample : (mono[idx0] ?? 0);

      if (frac === 0) {
        this.pushOutputSample(s0, emitted);
        this.nextInputPos += this.ratio;
        continue;
      }

      const idx1 = idx0 + 1;
      if (idx1 >= mono.length) {
        break;
      }

      const s1 = mono[idx1] ?? 0;
      this.pushOutputSample(s0 + (s1 - s0) * frac, emitted);
      this.nextInputPos += this.ratio;
    }

    this.lastSample = mono[mono.length - 1] ?? 0;
    this.nextInputPos -= mono.length;
    return emitted;
  }

  flush(): Float32Array | null {
    if (this.chunkOffset === 0) return null;
    const remainder = this.chunkBuffer.slice(0, this.chunkOffset);
    this.chunkOffset = 0;
    return remainder;
  }

  private pushOutputSample(sample: number, emitted: Float32Array[]): void {
    this.chunkBuffer[this.chunkOffset++] = sample;
    if (this.chunkOffset >= this.chunkSamples) {
      emitted.push(this.chunkBuffer);
      this.chunkBuffer = new Float32Array(this.chunkSamples);
      this.chunkOffset = 0;
    }
  }
}
