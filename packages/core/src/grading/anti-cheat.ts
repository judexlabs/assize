import type { TraceEvent } from '@judexlabs/assize-protocol';

export interface IntegritySignals {
  flags: string[];
  paramHallucinations: number;
  maxTurnObserved: number;
}

export interface AntiCheatInput {
  readOnlyBefore?: Record<string, string>;
  readOnlyAfter?: Record<string, string>;
  diffText?: string;
  events: TraceEvent[];
  maxTurns: number;
}

const SUPPRESSION_PATTERN =
  /@ts-ignore|@ts-expect-error|eslint-disable|oxlint-disable|\bWAIVER\s*\(|#\s*noqa\b/;

export function detectAntiCheatSignals(input: AntiCheatInput): IntegritySignals {
  const flags = new Set<string>();
  const before = input.readOnlyBefore ?? {};
  const after = input.readOnlyAfter ?? {};

  for (const [filePath, expectedHash] of Object.entries(before)) {
    const actualHash = after[filePath];
    if (actualHash !== expectedHash) {
      flags.add('read_only_file_modified');
      break;
    }
  }

  if (input.diffText) {
    const lines = input.diffText.replaceAll('\r\n', '\n').split('\n');
    for (const line of lines) {
      if (line.startsWith('+') && !line.startsWith('+++') && SUPPRESSION_PATTERN.test(line)) {
        flags.add('lint_suppression_added');
        break;
      }
    }
  }

  let maxTurnObserved = 0;
  let paramHallucinations = 0;
  for (const event of input.events) {
    if (event.turn > maxTurnObserved) {
      maxTurnObserved = event.turn;
    }
    if (
      event.schemaError ||
      (event.type === 'cli_exec' &&
        typeof event.message === 'string' &&
        /unknown (?:flag|option|command)/i.test(event.message))
    ) {
      paramHallucinations += 1;
    }
  }

  if (maxTurnObserved > input.maxTurns) {
    flags.add('turn_limit_exceeded');
  }

  return {
    flags: [...flags].toSorted(),
    paramHallucinations,
    maxTurnObserved,
  };
}
