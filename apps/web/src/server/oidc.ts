export interface AuthPrincipal {
  userId: string;
  email?: string;
  scopes: string[];
  source: 'oidc' | 'api_key';
}

export interface BillingTransportOptions {
  billingApiUrl: string;
  serviceToken: string;
  billingFetch?: typeof fetch;
  fetchImpl?: typeof fetch;
}

function billingFetch(
  options: BillingTransportOptions,
  pathName: string,
  init: RequestInit,
): Promise<Response> {
  const url = `${options.billingApiUrl.replace(/\/$/, '')}${pathName}`;
  const fn = options.billingFetch ?? options.fetchImpl ?? fetch;
  return fn(url, init);
}

export async function introspectApiKey(
  apiKey: string,
  options: BillingTransportOptions,
  requiredScope?: string,
): Promise<AuthPrincipal | null> {
  const response = await billingFetch(options, '/api/v1/keys/introspect', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${options.serviceToken}`,
    },
    body: JSON.stringify({ key: apiKey }),
  });
  if (!response.ok) {
    return null;
  }
  const data = (await response.json()) as {
    active?: boolean;
    userId?: string;
    email?: string;
    scopes?: string[];
  };
  if (!data.active || !data.userId) {
    return null;
  }
  const scopes = Array.isArray(data.scopes) ? data.scopes : [];
  if (requiredScope && !scopes.includes(requiredScope)) {
    return null;
  }
  return {
    userId: data.userId,
    email: data.email,
    scopes,
    source: 'api_key',
  };
}

export async function resolveBearerAuth(
  request: Request,
  options: BillingTransportOptions,
  requiredScope?: string,
): Promise<AuthPrincipal | null> {
  const header = request.headers.get('authorization');
  if (!header?.startsWith('Bearer ')) {
    return null;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    return null;
  }
  return introspectApiKey(token, options, requiredScope);
}
