export interface McNemarResult {
  b: number;
  c: number;
  pValue: number;
}

export interface BootstrapCIResult {
  mean: number;
  lower: number;
  upper: number;
}

function logFactorial(n: number): number {
  let sum = 0;
  for (let i = 2; i <= n; i += 1) {
    sum += Math.log(i);
  }
  return sum;
}

function binomialPmf(n: number, k: number): number {
  return Math.exp(logFactorial(n) - logFactorial(k) - logFactorial(n - k) - n * Math.log(2));
}

export function exactMcNemarTest(pairs: Array<[boolean, boolean]>): McNemarResult {
  let b = 0;
  let c = 0;
  for (const [armPass, basePass] of pairs) {
    if (armPass && !basePass) b += 1;
    else if (!armPass && basePass) c += 1;
  }
  const n = b + c;
  if (n === 0) {
    return { b, c, pValue: 1 };
  }
  const kMin = Math.min(b, c);
  let tail = 0;
  for (let k = 0; k <= kMin; k += 1) {
    tail += binomialPmf(n, k);
  }
  return { b, c, pValue: Math.min(1, 2 * tail) };
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function taskClusteredBootstrapCI(
  taskDeltas: number[],
  options?: { iterations?: number; seed?: number },
): BootstrapCIResult {
  const n = taskDeltas.length;
  if (n === 0) {
    return { mean: 0, lower: 0, upper: 0 };
  }
  const mean = taskDeltas.reduce((sum, x) => sum + x, 0) / n;
  if (n === 1) {
    return { mean, lower: mean, upper: mean };
  }

  const iterations = options?.iterations ?? 2000;
  const rng = mulberry32(options?.seed ?? 20261226);
  const samples: number[] = [];

  for (let i = 0; i < iterations; i += 1) {
    let total = 0;
    for (let j = 0; j < n; j += 1) {
      const idx = Math.floor(rng() * n);
      total += taskDeltas[idx] ?? 0;
    }
    samples.push(total / n);
  }
  samples.sort((a, b) => a - b);

  const lowerIdx = Math.floor(0.025 * (iterations - 1));
  const upperIdx = Math.ceil(0.975 * (iterations - 1));
  return {
    mean,
    lower: samples[lowerIdx] ?? mean,
    upper: samples[upperIdx] ?? mean,
  };
}
