import http from 'node:http';
import readline from 'node:readline';

const FIXTURE_CASES = [
  {
    id: 'case-001',
    title: 'Single-trial evals hide flaky tool calls',
    status: 'dismissed',
    category: 'evaluation',
    fatalRisk: 'k=1 sampling misses stochastic regressions',
  },
  {
    id: 'case-002',
    title: 'Bare 1-10 judge scores drift with verbosity',
    status: 'dismissed',
    category: 'grading',
    fatalRisk: 'Unanchored rubric inflates longer filler outputs',
  },
  {
    id: 'case-003',
    title: 'Pinned SHA-256 fixtures prevent source drift',
    status: 'active',
    category: 'reproducibility',
    fatalRisk: 'Mutable external URLs break longitudinal comparisons',
  },
];

function searchCases(query) {
  const q = String(query ?? '').toLowerCase();
  if (!q) return FIXTURE_CASES;
  return FIXTURE_CASES.filter(
    (c) =>
      c.title.toLowerCase().includes(q) ||
      c.category.toLowerCase().includes(q) ||
      c.fatalRisk.toLowerCase().includes(q),
  );
}

function getCase(id) {
  return FIXTURE_CASES.find((c) => c.id === id) ?? null;
}

if (process.argv.includes('--mcp')) {
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  rl.on('line', (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.method === 'initialize') {
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'mock-docket', version: '0.1.0' },
          },
        })}\n`,
      );
      return;
    }
    if (msg.method === 'tools/list') {
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            tools: [
              {
                name: 'docket_search_cases',
                description: 'Search local deterministic case fixtures.',
                inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
              },
              {
                name: 'docket_get_case',
                description: 'Fetch a single local deterministic case fixture by ID.',
                inputSchema: {
                  type: 'object',
                  properties: { id: { type: 'string' } },
                  required: ['id'],
                },
              },
            ],
          },
        })}\n`,
      );
      return;
    }
    if (msg.method === 'tools/call') {
      const name = msg.params?.name;
      const args = msg.params?.arguments ?? {};
      const payload = name === 'docket_get_case' ? getCase(args.id) : searchCases(args.query);
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: { content: [{ type: 'text', text: JSON.stringify(payload) }] },
        })}\n`,
      );
    }
  });
} else {
  const port = Number(process.env['MOCK_DOCKET_PORT'] ?? '0');
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/cases') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ cases: searchCases(url.searchParams.get('q') ?? '') }));
      return;
    }
    if (url.pathname.startsWith('/cases/')) {
      const found = getCase(url.pathname.slice('/cases/'.length));
      res.writeHead(found ? 200 : 404, { 'content-type': 'application/json' });
      res.end(JSON.stringify(found ?? { error: 'Not found' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, count: FIXTURE_CASES.length }));
  });
  server.listen(port, '127.0.0.1');
}
