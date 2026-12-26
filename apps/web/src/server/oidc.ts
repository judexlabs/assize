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

const DEFAULT_USER_SCOPES = ['runs:write', 'bundles:upload', 'mcp:read'];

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
    body: JSON.stringify({ apiKey, productSlug: 'assize' }),
  });
  if (!response.ok) {
    return null;
  }
  const data = (await response.json()) as {
    valid?: boolean;
    active?: boolean;
    userId?: string;
    email?: string;
    scopes?: string[];
  };
  const isValid = data.valid === true || data.active === true;
  if (!isValid || !data.userId) {
    return null;
  }
  const scopes = Array.isArray(data.scopes) ? data.scopes : DEFAULT_USER_SCOPES;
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
