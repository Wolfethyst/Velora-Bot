/**
 * Self-contained wake word detection using MFCC audio fingerprinting + DTW.
 * No external dependencies — runs entirely in the browser/Electron renderer.
 *
 * How it works:
 * 1. User records 3 samples of their wake word
 * 2. Each sample is resampled to 16 kHz, silence-trimmed, and converted to
 *    a sequence of 13-dimensional MFCC feature vectors
 * 3. A detection threshold is computed from inter-template DTW distances
 * 4. To test, a new recording is processed the same way and compared to
 *    templates via DTW — if the best distance is below the threshold,
 *    the wake word is considered detected
 */

// ─── Constants ──────────────────────────────────────────────────────────────

const SAMPLE_RATE = 16000;
const FRAME_SIZE = 512;    // ~32 ms at 16 kHz
const HOP_SIZE = 160;      // ~10 ms hop → ~100 frames/s
const NUM_MEL_FILTERS = 26;
const NUM_MFCC = 13;
const MEL_LOW_HZ = 300;
const MEL_HIGH_HZ = 8000;

// ─── Types ──────────────────────────────────────────────────────────────────

export type WakeWordTemplate = {
  label: string;
  /** MFCC sequences — one per recorded sample */
  mfccs: number[][][];
  /** DTW distance threshold for detection */
  threshold: number;
  createdAt: string;
};

// ─── FFT (Radix-2 Cooley-Tukey) ────────────────────────────────────────────

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) { j ^= bit; bit >>= 1; }
    j ^= bit;
    if (i < j) {
      const tmpR = re[i]!; re[i] = re[j]!; re[j] = tmpR;
      const tmpI = im[i]!; im[i] = im[j]!; im[j] = tmpI;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wRe = Math.cos(angle);
    const wIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let cRe = 1, cIm = 0;
      for (let j = 0; j < half; j++) {
        const a = i + j, b = a + half;
        const tRe = cRe * re[b]! - cIm * im[b]!;
        const tIm = cRe * im[b]! + cIm * re[b]!;
        re[b] = re[a]! - tRe;
        im[b] = im[a]! - tIm;
        re[a] = re[a]! + tRe;
        im[a] = im[a]! + tIm;
        const nextCRe = cRe * wRe - cIm * wIm;
        cIm = cRe * wIm + cIm * wRe;
        cRe = nextCRe;
      }
    }
  }
}

// ─── Mel scale helpers ──────────────────────────────────────────────────────

function hzToMel(hz: number): number {
  return 2595 * Math.log10(1 + hz / 700);
}

function melToHz(mel: number): number {
  return 700 * (Math.pow(10, mel / 2595) - 1);
}

// ─── Cached Hamming window ──────────────────────────────────────────────────

let _hamming: Float64Array | null = null;
function getHamming(): Float64Array {
  if (_hamming) return _hamming;
  _hamming = new Float64Array(FRAME_SIZE);
  for (let i = 0; i < FRAME_SIZE; i++) {
    _hamming[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (FRAME_SIZE - 1));
  }
  return _hamming;
}

// ─── Cached Mel filterbank ──────────────────────────────────────────────────

let _melBank: Float64Array[] | null = null;
function getMelBank(): Float64Array[] {
  if (_melBank) return _melBank;
  const numBins = FRAME_SIZE / 2 + 1;
  const melLow = hzToMel(MEL_LOW_HZ);
  const melHigh = hzToMel(MEL_HIGH_HZ);

  const melPoints: number[] = [];
  for (let i = 0; i < NUM_MEL_FILTERS + 2; i++) {
    melPoints.push(melLow + (i * (melHigh - melLow)) / (NUM_MEL_FILTERS + 1));
  }
  const binPoints = melPoints.map((mel) =>
    Math.floor(((FRAME_SIZE + 1) * melToHz(mel)) / SAMPLE_RATE),
  );

  _melBank = [];
  for (let m = 0; m < NUM_MEL_FILTERS; m++) {
    const filter = new Float64Array(numBins);
    const left = binPoints[m]!;
    const center = binPoints[m + 1]!;
    const right = binPoints[m + 2]!;
    for (let k = left; k < center && k < numBins; k++) {
      filter[k] = (k - left) / (center - left);
    }
    for (let k = center; k <= right && k < numBins; k++) {
      filter[k] = (right - k) / (right - center);
    }
    _melBank.push(filter);
  }
  return _melBank;
}

// ─── DCT Type-II ────────────────────────────────────────────────────────────

function dctII(input: Float64Array, numOut: number): number[] {
  const N = input.length;
  const out: number[] = [];
  for (let k = 0; k < numOut; k++) {
    let sum = 0;
    for (let n = 0; n < N; n++) {
      sum += input[n]! * Math.cos((Math.PI * k * (2 * n + 1)) / (2 * N));
    }
    out.push(sum);
  }
  return out;
}

// ─── MFCC extraction ────────────────────────────────────────────────────────

export function extractMFCCs(samples: Float32Array): number[][] {
  const win = getHamming();
  const bank = getMelBank();
  const numBins = FRAME_SIZE / 2 + 1;
  const mfccs: number[][] = [];

  // Pre-emphasis
  const preEmp = new Float32Array(samples.length);
  preEmp[0] = samples[0]!;
  for (let i = 1; i < samples.length; i++) {
    preEmp[i] = samples[i]! - 0.97 * samples[i - 1]!;
  }

  for (let start = 0; start + FRAME_SIZE <= preEmp.length; start += HOP_SIZE) {
    const re = new Float64Array(FRAME_SIZE);
    const im = new Float64Array(FRAME_SIZE);
    for (let i = 0; i < FRAME_SIZE; i++) {
      re[i] = preEmp[start + i]! * win[i]!;
    }
    fft(re, im);

    const power = new Float64Array(numBins);
    for (let i = 0; i < numBins; i++) {
      power[i] = re[i]! * re[i]! + im[i]! * im[i]!;
    }

    const melE = new Float64Array(NUM_MEL_FILTERS);
    for (let m = 0; m < NUM_MEL_FILTERS; m++) {
      let sum = 0;
      const f = bank[m]!;
      for (let k = 0; k < numBins; k++) {
        sum += power[k]! * f[k]!;
      }
      melE[m] = Math.log(Math.max(sum, 1e-10));
    }

    mfccs.push(dctII(melE, NUM_MFCC));
  }
  return mfccs;
}

// ─── MFCC normalization (zero-mean, unit-variance per coefficient) ──────────

export function normalizeMFCCs(mfccs: number[][]): number[][] {
  if (mfccs.length === 0) return mfccs;
  const C = mfccs[0]!.length;
  const means = new Array<number>(C).fill(0) as number[];
  const stds = new Array<number>(C).fill(0) as number[];

  for (const frame of mfccs) {
    for (let i = 0; i < C; i++) means[i] = means[i]! + frame[i]!;
  }
  for (let i = 0; i < C; i++) means[i] = means[i]! / mfccs.length;

  for (const frame of mfccs) {
    for (let i = 0; i < C; i++) {
      const d = frame[i]! - means[i]!;
      stds[i] = stds[i]! + d * d;
    }
  }
  for (let i = 0; i < C; i++) stds[i] = Math.sqrt(stds[i]! / mfccs.length) || 1;

  return mfccs.map((frame) => frame.map((v, i) => (v - means[i]!) / stds[i]!));
}

// ─── DTW (Dynamic Time Warping) ─────────────────────────────────────────────

function euclidean(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i]! - b[i]!;
    sum += d * d;
  }
  return Math.sqrt(sum);
}

export function dtwDistance(seq1: number[][], seq2: number[][]): number {
  const n = seq1.length, m = seq2.length;
  if (n === 0 || m === 0) return Infinity;

  let prev = new Float64Array(m + 1).fill(Infinity);
  let curr = new Float64Array(m + 1).fill(Infinity);
  prev[0] = 0;

  for (let i = 1; i <= n; i++) {
    curr[0] = Infinity;
    for (let j = 1; j <= m; j++) {
      const cost = euclidean(seq1[i - 1]!, seq2[j - 1]!);
      curr[j] = cost + Math.min(prev[j]!, curr[j - 1]!, prev[j - 1]!);
    }
    [prev, curr] = [curr, prev];
    curr.fill(Infinity);
  }
  return prev[m]!;
}

// ─── Silence trimming (RMS energy) ──────────────────────────────────────────

export function trimSilence(
  samples: Float32Array,
  threshold = 0.015,
  frameLen = 320,
): Float32Array {
  const energies: number[] = [];
  for (let i = 0; i + frameLen <= samples.length; i += frameLen) {
    let sum = 0;
    for (let j = 0; j < frameLen; j++) {
      const s = samples[i + j]!;
      sum += s * s;
    }
    energies.push(Math.sqrt(sum / frameLen));
  }

  let startF = 0, endF = energies.length - 1;
  while (startF < endF && energies[startF]! < threshold) startF++;
  while (endF > startF && energies[endF]! < threshold) endF--;

  startF = Math.max(0, startF - 2);
  endF = Math.min(energies.length - 1, endF + 2);

  return samples.slice(startF * frameLen, Math.min(samples.length, (endF + 1) * frameLen));
}

// ─── Resample to 16 kHz via OfflineAudioContext ─────────────────────────────

export async function resampleTo16kHz(audioBuffer: AudioBuffer): Promise<Float32Array> {
  const Ctx = window.OfflineAudioContext || (window as any).webkitOfflineAudioContext;
  const numSamples = Math.ceil(audioBuffer.duration * SAMPLE_RATE);
  const ctx = new Ctx(1, numSamples, SAMPLE_RATE);
  const src = ctx.createBufferSource();
  src.buffer = audioBuffer;
  src.connect(ctx.destination);
  src.start(0);
  const rendered = await ctx.startRendering();
  return rendered.getChannelData(0);
}

// ─── Threshold computation ──────────────────────────────────────────────────

/** Compute a detection threshold from the recorded training templates. */
export function computeThreshold(templateMfccs: number[][][]): number {
  if (templateMfccs.length < 2) return 3;

  const normed = templateMfccs.map((m) => normalizeMFCCs(m));
  const dists: number[] = [];

  for (let i = 0; i < normed.length; i++) {
    for (let j = i + 1; j < normed.length; j++) {
      const dist = dtwDistance(normed[i]!, normed[j]!);
      const pathLen = Math.max(normed[i]!.length, normed[j]!.length);
      dists.push(dist / pathLen);
    }
  }

  const avg = dists.reduce((a, b) => a + b, 0) / dists.length;
  const stdDev = Math.sqrt(dists.reduce((s, d) => s + (d - avg) ** 2, 0) / dists.length);
  // Tight threshold: mean + 2 std deviations, with 1.5× multiplier,
  // floor at avg + 1.0 to avoid pathological near-zero thresholds.
  return Math.max(avg * 1.5 + stdDev * 2, avg + 1.0);
}

// ─── Match candidate audio against saved templates ──────────────────────────

/** Compute RMS energy of raw audio samples. */
export function rmsEnergy(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i]! * samples[i]!;
  }
  return Math.sqrt(sum / samples.length);
}

/** Average MFCC frame count across templates (used for length-ratio gating). */
export function avgTemplateLength(template: WakeWordTemplate): number {
  if (template.mfccs.length === 0) return 0;
  return template.mfccs.reduce((s, m) => s + m.length, 0) / template.mfccs.length;
}

export function matchWakeWord(
  candidateMfccs: number[][],
  template: WakeWordTemplate,
  /** Raw audio samples — used for energy gating to reject noise. */
  rawSamples?: Float32Array,
): { detected: boolean; distance: number; normalizedDist: number } {
  // Energy gate: reject if audio is too quiet (ambient noise / silence)
  if (rawSamples && rmsEnergy(rawSamples) < 0.02) {
    return { detected: false, distance: Infinity, normalizedDist: Infinity };
  }

  // Length-ratio gate: reject if candidate is too short or too long vs templates
  const avgLen = avgTemplateLength(template);
  if (avgLen > 0) {
    const ratio = candidateMfccs.length / avgLen;
    if (ratio < 0.3 || ratio > 3.0) {
      return { detected: false, distance: Infinity, normalizedDist: Infinity };
    }
  }

  const normCandidate = normalizeMFCCs(candidateMfccs);
  let bestDist = Infinity;

  for (const tmpl of template.mfccs) {
    const normTmpl = normalizeMFCCs(tmpl);
    const dist = dtwDistance(normCandidate, normTmpl);
    const pathLen = Math.max(normCandidate.length, normTmpl.length);
    const normDist = dist / pathLen;
    if (normDist < bestDist) bestDist = normDist;
  }

  return {
    detected: bestDist <= template.threshold,
    distance: bestDist,
    normalizedDist: bestDist,
  };
}

// ─── Full pipeline: blob → MFCCs ────────────────────────────────────────────

/** Decode an audio blob, resample, trim silence, and extract MFCCs. */
export async function blobToMFCCs(blob: Blob): Promise<{
  mfccs: number[][];
  samples: Float32Array;
}> {
  const arrayBuffer = await blob.arrayBuffer();
  const audioCtx = new AudioContext();
  const decoded = await audioCtx.decodeAudioData(arrayBuffer);
  await audioCtx.close();

  const resampled = await resampleTo16kHz(decoded);
  const trimmed = trimSilence(resampled);
  const mfccs = extractMFCCs(trimmed);

  return { mfccs, samples: trimmed };
}
