import { describe, expect, it } from 'vite-plus/test';
import { startMcpShim } from './mcp-shim.ts';

describe('assize-mcp-shim HTTP-to-stdio bridge', () => {
  it('bridges JSON-RPC tools/list and tools/call over loopback HTTP and logs telemetry', async () => {
    const mockServerScript = [
      'const rl = require("node:readline").createInterface({ input: process.stdin });',
      'rl.on("line", (line) => {',
      '  const msg = JSON.parse(line);',
      '  if (msg.method === "tools/list") {',
      '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "ping", inputSchema: { type: "object", required: ["msg"] } }] } }) + "\\n");',
      '  } else {',
      '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { pong: msg.params.arguments.msg } }) + "\\n");',
      '  }',
      '});',
    ].join('');

    const shim = await startMcpShim({
      argv: [process.execPath, '-e', mockServerScript],
      port: 0,
    });
    try {
      const health = await fetch(`${shim.baseUrl}/health`).then((r) => r.json());
      expect(health).toMatchObject({ ok: true });

      const listRes = (await fetch(`${shim.baseUrl}/rpc`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      }).then((r) => r.json())) as { result: { tools: Array<{ name: string }> } };
      expect(listRes.result.tools[0]?.name).toBe('ping');

      const callRes = (await fetch(`${shim.baseUrl}/rpc`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'ping', arguments: { msg: 'hello' } },
        }),
      }).then((r) => r.json())) as { result: { pong: string } };
      expect(callRes.result.pong).toBe('hello');

      const telemetry = (await fetch(`${shim.baseUrl}/telemetry`).then((r) => r.json())) as {
        calls: number;
      };
      expect(telemetry.calls).toBe(2);
    } finally {
      await shim.close();
    }
  });
});
