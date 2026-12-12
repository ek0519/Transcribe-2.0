export const TARGET_SAMPLE_RATE = 16000
export const MEETING_PCM_WORKLET_PROCESSOR_NAME = "meeting-pcm-processor"

/**
 * Downsample Float32 mono audio samples from `inputSampleRate` to 16 kHz.
 */
export function downsampleTo16k(
  input: Float32Array,
  inputSampleRate: number
): Float32Array {
  if (inputSampleRate === TARGET_SAMPLE_RATE) {
    return input
  }
  const ratio = inputSampleRate / TARGET_SAMPLE_RATE
  const outLen = Math.floor(input.length / ratio)
  const out = new Float32Array(outLen)
  for (let i = 0; i < outLen; i++) {
    const idx = i * ratio
    const i0 = Math.floor(idx)
    const i1 = Math.min(i0 + 1, input.length - 1)
    const frac = idx - i0
    out[i] = input[i0] * (1 - frac) + input[i1] * frac
  }
  return out
}

/**
 * Encode 16 kHz mono Float32 PCM samples into a standard 16-bit PCM WAV Blob.
 */
export function encodeWav16kMono(float32Samples: Float32Array): Blob {
  const numSamples = float32Samples.length
  const dataBytes = numSamples * 2
  const buf = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buf)

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i))
    }
  }

  writeStr(0, "RIFF")
  view.setUint32(4, 36 + dataBytes, true)
  writeStr(8, "WAVE")
  writeStr(12, "fmt ")
  view.setUint32(16, 16, true) // PCM fmt chunk size
  view.setUint16(20, 1, true) // AudioFormat = 1 (PCM)
  view.setUint16(22, 1, true) // NumChannels = 1 (Mono)
  view.setUint32(24, TARGET_SAMPLE_RATE, true)
  view.setUint32(28, TARGET_SAMPLE_RATE * 2, true) // ByteRate = 16000 * 1 * 2
  view.setUint16(32, 2, true) // BlockAlign = 2
  view.setUint16(34, 16, true) // BitsPerSample = 16
  writeStr(36, "data")
  view.setUint32(40, dataBytes, true)

  let offset = 44
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, float32Samples[i]))
    const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff
    view.setInt16(offset, int16, true)
    offset += 2
  }

  return new Blob([buf], { type: "audio/wav" })
}

const MEETING_PCM_WORKLET_SOURCE = `
  const TARGET_SAMPLE_RATE = 16000;
  const FRAME_SAMPLES = 1600;
  class MeetingPcmProcessor extends AudioWorkletProcessor {
    constructor() {
      super();
      this.ratio = sampleRate / TARGET_SAMPLE_RATE;
      this.lastSample = 0;
      this.nextInputPos = 0;
      this.buffer = new Float32Array(FRAME_SAMPLES);
      this.offset = 0;
      this.rmsAccum = 0;
      this.rmsCount = 0;
      this.port.onmessage = (event) => {
        if (event.data && event.data.type === "flush") {
          this.flush();
        }
      };
    }
    process(inputs) {
      const input = inputs[0];
      if (!input || input.length === 0 || input[0].length === 0) return true;
      const frameCount = input[0].length;
      const chCount = input.length;
      let mono;
      if (chCount === 1) {
        mono = input[0];
      } else {
        mono = new Float32Array(frameCount);
        const inv = 1 / chCount;
        for (let i = 0; i < frameCount; i++) {
          let sum = 0;
          for (let c = 0; c < chCount; c++) sum += input[c][i];
          mono[i] = sum * inv;
        }
      }
      if (sampleRate === TARGET_SAMPLE_RATE) {
        for (let i = 0; i < mono.length; i++) this.pushSample(mono[i]);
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
        if (idx1 >= mono.length) break;
        const s1 = mono[idx1];
        this.pushSample(s0 + (s1 - s0) * frac);
        this.nextInputPos += this.ratio;
      }
      this.lastSample = mono[mono.length - 1];
      this.nextInputPos -= mono.length;
      return true;
    }
    pushSample(sample) {
      this.buffer[this.offset++] = sample;
      this.rmsAccum += sample * sample;
      this.rmsCount++;
      if (this.offset >= FRAME_SAMPLES) {
        const out = this.buffer.buffer;
        const rms = Math.min(1, Math.sqrt(this.rmsAccum / Math.max(1, this.rmsCount)));
        this.port.postMessage({ type: "pcm", buffer: out, rms }, [out]);
        this.buffer = new Float32Array(FRAME_SAMPLES);
        this.offset = 0;
        this.rmsAccum = 0;
        this.rmsCount = 0;
      }
    }
    flush() {
      if (this.offset > 0) {
        const rem = this.buffer.slice(0, this.offset);
        const rms = Math.min(1, Math.sqrt(this.rmsAccum / Math.max(1, this.rmsCount)));
        this.port.postMessage({ type: "pcm", buffer: rem.buffer, rms }, [rem.buffer]);
        this.buffer = new Float32Array(FRAME_SAMPLES);
        this.offset = 0;
        this.rmsAccum = 0;
        this.rmsCount = 0;
      }
      this.port.postMessage({ type: "flushed" });
    }
  }
  registerProcessor("${MEETING_PCM_WORKLET_PROCESSOR_NAME}", MeetingPcmProcessor);
`

/**
 * Create a Blob URL for the inline 16 kHz mono AudioWorkletProcessor.
 * Caller should call `URL.revokeObjectURL(url)` when done.
 */
export function createMeetingPcmWorkletUrl(): string {
  const blob = new Blob([MEETING_PCM_WORKLET_SOURCE], {
    type: "application/javascript",
  })
  return URL.createObjectURL(blob)
}
