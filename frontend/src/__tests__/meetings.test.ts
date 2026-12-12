import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { encodeWav16kMono, TARGET_SAMPLE_RATE } from "@/lib/audio"
import {
  getRetryDelaySeconds,
  MAX_AUTO_RETRIES,
  RETRY_BACKOFF_S,
} from "@/lib/meeting-idb"
import {
  AUTO_SAVE_IDLE_MS,
  createIdleDebouncer,
} from "@/components/meetings/utils"

function readAscii(view: DataView, offset: number, length: number): string {
  let out = ""
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(view.getUint8(offset + i))
  }
  return out
}

describe("encodeWav16kMono", () => {
  it("writes a valid 44-byte 16kHz 16-bit mono PCM WAV header and exact byte length", async () => {
    const sampleCount = TARGET_SAMPLE_RATE * 15 // 15s = 240,000 samples
    const samples = new Float32Array(sampleCount)
    samples[0] = 0
    samples[1] = 1
    samples[2] = -1
    samples[3] = 2.5 // should clamp to +1 (0x7fff)
    samples[4] = -2.5 // should clamp to -1 (-0x8000)

    const blob = encodeWav16kMono(samples)
    expect(blob.type).toBe("audio/wav")
    expect(blob.size).toBe(44 + sampleCount * 2) // 480,044 bytes

    const buf = await blob.arrayBuffer()
    const view = new DataView(buf)

    expect(readAscii(view, 0, 4)).toBe("RIFF")
    expect(view.getUint32(4, true)).toBe(36 + sampleCount * 2)
    expect(readAscii(view, 8, 4)).toBe("WAVE")
    expect(readAscii(view, 12, 4)).toBe("fmt ")
    expect(view.getUint32(16, true)).toBe(16) // PCM fmt chunk size
    expect(view.getUint16(20, true)).toBe(1) // AudioFormat = 1 (PCM)
    expect(view.getUint16(22, true)).toBe(1) // NumChannels = 1 (Mono)
    expect(view.getUint32(24, true)).toBe(16000) // SampleRate
    expect(view.getUint32(28, true)).toBe(32000) // ByteRate
    expect(view.getUint16(32, true)).toBe(2) // BlockAlign
    expect(view.getUint16(34, true)).toBe(16) // BitsPerSample
    expect(readAscii(view, 36, 4)).toBe("data")
    expect(view.getUint32(40, true)).toBe(sampleCount * 2)

    // Verify PCM sample encoding & clamping
    expect(view.getInt16(44, true)).toBe(0)
    expect(view.getInt16(46, true)).toBe(0x7fff)
    expect(view.getInt16(48, true)).toBe(-0x8000)
    expect(view.getInt16(50, true)).toBe(0x7fff)
    expect(view.getInt16(52, true)).toBe(-0x8000)
  })
})

describe("chunk upload retry backoff schedule", () => {
  it("matches the 10-attempt exponential/capped schedule", () => {
    expect(MAX_AUTO_RETRIES).toBe(10)
    expect(RETRY_BACKOFF_S).toEqual([5, 10, 15, 25, 40, 60, 60, 60, 60, 60])

    expect(getRetryDelaySeconds(0)).toBeNull()
    expect(getRetryDelaySeconds(1)).toBe(5)
    expect(getRetryDelaySeconds(2)).toBe(10)
    expect(getRetryDelaySeconds(3)).toBe(15)
    expect(getRetryDelaySeconds(4)).toBe(25)
    expect(getRetryDelaySeconds(5)).toBe(40)
    expect(getRetryDelaySeconds(6)).toBe(60)
    expect(getRetryDelaySeconds(10)).toBe(60)
    expect(getRetryDelaySeconds(11)).toBeNull()
  })
})

describe("createIdleDebouncer (5-second idle auto-save)", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("resets on rapid edits and invokes callback once after 5000ms of idle", () => {
    expect(AUTO_SAVE_IDLE_MS).toBe(5000)
    const saveSpy = vi.fn()
    const debouncer = createIdleDebouncer(saveSpy, AUTO_SAVE_IDLE_MS)

    debouncer.schedule("m-1", { title: "Draft 1" })
    expect(debouncer.isPending()).toBe(true)

    vi.advanceTimersByTime(3000)
    expect(saveSpy).not.toHaveBeenCalled()

    // Another edit resets the 5s idle timer
    debouncer.schedule("m-1", { title: "Draft 2" })
    vi.advanceTimersByTime(4999)
    expect(saveSpy).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(saveSpy).toHaveBeenCalledTimes(1)
    expect(saveSpy).toHaveBeenCalledWith("m-1", { title: "Draft 2" })
    expect(debouncer.isPending()).toBe(false)
  })

  it("supports cancel() and flush()", () => {
    const saveSpy = vi.fn()
    const debouncer = createIdleDebouncer(saveSpy, AUTO_SAVE_IDLE_MS)

    debouncer.schedule("m-2", { summary: "v1" })
    debouncer.cancel()
    vi.advanceTimersByTime(6000)
    expect(saveSpy).not.toHaveBeenCalled()

    debouncer.schedule("m-2", { summary: "v2" })
    debouncer.flush()
    expect(saveSpy).toHaveBeenCalledTimes(1)
    expect(saveSpy).toHaveBeenCalledWith("m-2", { summary: "v2" })
    expect(debouncer.isPending()).toBe(false)
  })
})
