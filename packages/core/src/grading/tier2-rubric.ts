import type { RubricDocument } from '@judexlabs/assize-protocol';

export interface BinaryJudgeItemResponse {
  itemId: string;
  verdict: 'PASS' | 'FAIL' | 'ABSTAIN';
  quote?: string;
  rationale?: string;
}

export type BinaryJudgeCaller = (params: {
  rubric: RubricDocument;
  outputText: string;
  trajectoryText: string;
  attempt: number;
}) => Promise<BinaryJudgeItemResponse[]>;

export interface GradedRubricItem {
  itemId: string;
  required: boolean;
  status: 'PASS' | 'FAIL' | 'ABSTAIN' | 'INVALID_JUDGE_OUTPUT';
  quote?: string;
  rationale?: string;
}

export interface BinaryRubricResult {
  status: 'passed' | 'failed' | 'inconclusive';
  items: GradedRubricItem[];
  invalidOutputCount: number;
}

export function normalizeQuoteSpace(text: string): string {
  return text.replaceAll(/\s+/g, ' ').trim();
}

export async function evaluateBinaryRubric(
  input: {
    rubric: RubricDocument;
    outputText: string;
    trajectoryText: string;
    maxRetries?: number;
  },
  callJudge: BinaryJudgeCaller,
): Promise<BinaryRubricResult> {
  const maxAttempts = (input.maxRetries ?? 1) + 1;
  const normalizedCorpus = normalizeQuoteSpace(`${input.outputText}\n${input.trajectoryText}`);
  let lastItems: GradedRubricItem[] = [];
  let invalidOutputCount = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const responses = await callJudge({
      rubric: input.rubric,
      outputText: input.outputText,
      trajectoryText: input.trajectoryText,
      attempt,
    });
    const byId = new Map(responses.map((item) => [item.itemId, item]));
    const evaluated: GradedRubricItem[] = [];
    let attemptInvalid = 0;

    for (const rubricItem of input.rubric.items) {
      const resp = byId.get(rubricItem.id);
      if (!resp) {
        attemptInvalid += 1;
        evaluated.push({
          itemId: rubricItem.id,
          required: rubricItem.required,
          status: 'INVALID_JUDGE_OUTPUT',
          rationale: 'Judge omitted rubric item',
        });
        continue;
      }
      if (resp.verdict === 'ABSTAIN') {
        evaluated.push({
          itemId: rubricItem.id,
          required: rubricItem.required,
          status: 'ABSTAIN',
          rationale: resp.rationale,
        });
        continue;
      }
      const normQuote = resp.quote ? normalizeQuoteSpace(resp.quote) : '';
      if (!normQuote || !normalizedCorpus.includes(normQuote)) {
        attemptInvalid += 1;
        evaluated.push({
          itemId: rubricItem.id,
          required: rubricItem.required,
          status: 'INVALID_JUDGE_OUTPUT',
          quote: resp.quote,
          rationale: 'Quote missing or not found verbatim in output/trajectory',
        });
        continue;
      }
      evaluated.push({
        itemId: rubricItem.id,
        required: rubricItem.required,
        status: resp.verdict,
        quote: resp.quote,
        rationale: resp.rationale,
      });
    }

    lastItems = evaluated;
    invalidOutputCount = attemptInvalid;
    if (attemptInvalid === 0) {
      break;
    }
  }

  const requiredItems = lastItems.filter((item) => item.required);
  const anyFail = requiredItems.some((item) => item.status === 'FAIL');
  const anyUnresolved = requiredItems.some(
    (item) => item.status === 'ABSTAIN' || item.status === 'INVALID_JUDGE_OUTPUT',
  );
  const status = anyFail ? 'failed' : anyUnresolved ? 'inconclusive' : 'passed';

  return {
    status,
    items: lastItems,
    invalidOutputCount,
  };
}
