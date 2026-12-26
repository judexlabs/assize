export const USD_PER_CREDIT = 0.001;

export interface BillingClientOptions {
  billingApiUrl: string;
  serviceToken: string;
  billingFetch?: typeof fetch;
  fetchImpl?: typeof fetch;
}

export type CreditDeductOutcome =
  | { ok: true; creditsCharged: number; remainingCredits?: number }
  | { ok: false; insufficientCredits: boolean; status: number; message: string };

export function usdToCredits(usd: number): number {
  if (!Number.isFinite(usd) || usd <= 0) {
    return 0;
  }
  return Math.max(1, Math.ceil(usd / USD_PER_CREDIT));
}

function callBilling(
  options: BillingClientOptions,
  pathName: string,
  init: RequestInit,
): Promise<Response> {
  const url = `${options.billingApiUrl.replace(/\/$/, '')}${pathName}`;
  const fn = options.billingFetch ?? options.fetchImpl ?? fetch;
  return fn(url, init);
}

export async function checkBalanceFloor(
  userId: string,
  minCredits: number,
  options: BillingClientOptions,
): Promise<boolean> {
  const response = await callBilling(
    options,
    `/api/v1/entitlements?userId=${encodeURIComponent(userId)}&product=assize`,
    {
      method: 'GET',
      headers: {
        authorization: `Bearer ${options.serviceToken}`,
      },
    },
  );
  if (!response.ok) {
    return false;
  }
  const data = (await response.json()) as {
    credits?: { total?: number };
    balance?: number;
    totalCredits?: number;
  };
  const balance = data.credits?.total ?? data.balance ?? data.totalCredits ?? 0;
  return balance >= minCredits;
}

export async function deductTrialCredits(
  params: {
    userId: string;
    runId: string;
    trialId: string;
    costUsd: number;
    sandboxMinutes?: number;
    sandboxUsdPerMinute?: number;
  },
  options: BillingClientOptions,
): Promise<CreditDeductOutcome> {
  const sandboxCost = (params.sandboxMinutes ?? 0) * (params.sandboxUsdPerMinute ?? 0.01);
  const amount = usdToCredits(params.costUsd + sandboxCost);
  if (amount <= 0) {
    return { ok: true, creditsCharged: 0 };
  }
  const idempotencyKey = `assize:${params.runId}:${params.trialId}`;
  const response = await callBilling(options, '/api/v1/credits/deduct', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${options.serviceToken}`,
    },
    body: JSON.stringify({
      userId: params.userId,
      productSlug: 'assize',
      amount,
      idempotencyKey,
      refId: params.trialId,
    }),
  });
  if (response.status === 402) {
    return {
      ok: false,
      insufficientCredits: true,
      status: 402,
      message: 'INSUFFICIENT_CREDITS',
    };
  }
  if (!response.ok) {
    return {
      ok: false,
      insufficientCredits: false,
      status: response.status,
      message: `Billing deduction failed with status ${response.status}`,
    };
  }
  const body = (await response.json()) as { totalBalance?: number; remainingCredits?: number };
  return {
    ok: true,
    creditsCharged: amount,
    remainingCredits: body.totalBalance ?? body.remainingCredits,
  };
}
