import { describe, expect, it } from 'vitest';
import {
  computeRms,
  downmixToMono,
  StreamingPcmResampler,
} from '../src/lib/audio/pcmResampler';

describe('downmixToMono', () => {
  it('returns empty array for no channels', () => {
    expect(downmixToMono([]).length).toBe(0);
  });

  it('averages stereo channels', () => {
    const left = new Float32Array([0.5, -0.5, 1.0]);
    const right = new Float32Array([-0.5, -0.5, 0.0]);
    const mono = downmixToMono([left, right]);
    expect(Array.from(mono)).toEqual([0, -0.5, 0.5]);
  });
});

describe('computeRms', () => {
  it('computes expected RMS for constant and silent buffers', () => {
    expect(computeRms(new Float32Array([0, 0, 0]))).toBe(0);
    expect(computeRms(new Float32Array([0.5, -0.5, 0.5, -0.5]))).toBeCloseTo(0.5, 5);
  });
});

describe('StreamingPcmResampler', () => {
  it('passes through 16kHz audio in 1600-sample chunks and flushes remainder', () => {
    const resampler = new StreamingPcmResampler(16000, 16000, 1600);
    const block = new Float32Array(2000).fill(0.25);
    const chunks = resampler.pushMono(block);
    expect(chunks.length).toBe(1);
    expect(chunks[0]?.length).toBe(1600);
    const remainder = resampler.flush();
    expect(remainder?.length).toBe(400);
  });

  it('downsamples 48kHz 128-sample WebAudio blocks to exact 16kHz count', () => {
    const resampler = new StreamingPcmResampler(48000, 16000, 1600);
    let totalSamples = 0;
    // 375 blocks * 128 = 48000 samples = 1.0 second
    for (let b = 0; b < 375; b++) {
      const block = new Float32Array(128);
      for (let i = 0; i < 128; i++) {
        const t = (b * 128 + i) / 48000;
        block[i] = Math.sin(2 * Math.PI * 440 * t);
      }
      for (const chunk of resampler.pushChannels([block, block])) {
        totalSamples += chunk.length;
      }
    }
    const tail = resampler.flush();
    if (tail) totalSamples += tail.length;
    expect(totalSamples).toBe(16000);
  });

  it('downsamples 44.1kHz to ~16kHz continuously across block boundaries', () => {
    const resampler = new StreamingPcmResampler(44100, 16000, 1600);
    const output: number[] = [];
    // 1 second = 44100 samples fed in 128-sample blocks (plus trailing 68)
    const full = new Float32Array(44100);
    for (let i = 0; i < full.length; i++) {
      full[i] = Math.sin((2 * Math.PI * 200 * i) / 44100);
    }
    for (let offset = 0; offset < full.length; offset += 128) {
      const slice = full.subarray(offset, Math.min(offset + 128, full.length));
      for (const chunk of resampler.pushMono(slice)) {
        output.push(...chunk);
      }
    }
    const tail = resampler.flush();
    if (tail) output.push(...tail);

    expect(output.length).toBeGreaterThanOrEqual(15999);
    expect(output.length).toBeLessThanOrEqual(16000);
    // Spot-check continuity near block boundary: difference between adjacent 16kHz 200Hz sine samples
    for (let i = 1; i < 500; i++) {
      expect(Math.abs((output[i] ?? 0) - (output[i - 1] ?? 0))).toBeLessThan(0.15);
    }
  });
});
