import type { BudgetConfig } from '@judexlabs/assize-protocol';

export interface BudgetSnapshot {
  turns: number;
  totalTokens: number;
  sandboxSeconds: number;
  costUsd: number;
  halted: boolean;
  haltReason: string | null;
}

export interface BudgetLedger {
  recordTurn: () => boolean;
  recordTokens: (count: number) => boolean;
  recordSandboxSeconds: (seconds: number) => boolean;
  recordCostUsd: (usd: number) => boolean;
  isHalted: () => boolean;
  haltReason: () => string | null;
  snapshot: () => BudgetSnapshot;
}

export function createBudgetLedger(config: BudgetConfig): BudgetLedger {
  let turns = 0;
  let totalTokens = 0;
  let sandboxSeconds = 0;
  let costUsd = 0;
  let reason: string | null = null;

  const halt = (code: string) => {
    if (reason === null) {
      reason = code;
    }
    return false;
  };

  return {
    recordTurn: () => {
      if (reason !== null) return false;
      turns += 1;
      if (turns > config.maxTurnsPerTrial) {
        return halt('MAX_TURNS_PER_TRIAL');
      }
      return true;
    },
    recordTokens: (count) => {
      if (reason !== null) return false;
      totalTokens += Math.max(0, count);
      if (totalTokens > config.maxTotalTokens) {
        return halt('MAX_TOTAL_TOKENS');
      }
      return true;
    },
    recordSandboxSeconds: (seconds) => {
      if (reason !== null) return false;
      sandboxSeconds += Math.max(0, seconds);
      if (sandboxSeconds > config.maxSandboxMinutes * 60) {
        return halt('MAX_SANDBOX_MINUTES');
      }
      return true;
    },
    recordCostUsd: (usd) => {
      if (reason !== null) return false;
      costUsd += Math.max(0, usd);
      if (costUsd > config.maxBudgetUsd) {
        return halt('MAX_BUDGET_USD');
      }
      return true;
    },
    isHalted: () => reason !== null,
    haltReason: () => reason,
    snapshot: () => ({
      turns,
      totalTokens,
      sandboxSeconds,
      costUsd,
      halted: reason !== null,
      haltReason: reason,
    }),
  };
}
