import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_ENDPOINT,
  extractJsonRpcPayloads,
  forwardJsonRpc,
  resolveEndpoint,
} from '../src/index.mjs';

test('resolveEndpoint accepts HTTPS and localhost HTTP and rejects insecure remote HTTP', () => {
  assert.equal(resolveEndpoint(), DEFAULT_ENDPOINT);
  assert.equal(resolveEndpoint(), 'https://getrestaurantleads.com/api/mcp');
  assert.equal(
    resolveEndpoint('http://127.0.0.1:8787/api/mcp'),
    'http://127.0.0.1:8787/api/mcp'
  );
  assert.equal(
    resolveEndpoint('http://localhost:8787/api/mcp'),
    'http://localhost:8787/api/mcp'
  );
  assert.throws(
    () => resolveEndpoint('http://example.com/api/mcp'),
    /must use https:\/\//
  );
});

test('extractJsonRpcPayloads parses both application/json and text/event-stream responses', () => {
  assert.deepEqual(
    extractJsonRpcPayloads('application/json; charset=utf-8', '{"jsonrpc":"2.0","id":1,"result":{}}'),
    ['{"jsonrpc":"2.0","id":1,"result":{}}']
  );
  assert.deepEqual(
    extractJsonRpcPayloads(
      'text/event-stream; charset=utf-8',
      'event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"ok":true}}\n\ndata: [DONE]\n\n'
    ),
    ['{"jsonrpc":"2.0","id":2,"result":{"ok":true}}']
  );
  assert.deepEqual(extractJsonRpcPayloads('application/json', '   '), []);
});

test('forwardJsonRpc handles JSON, SSE, 202 Accepted notifications, and Mcp-Session-Id propagation', async () => {
  let seenSession = null;
  let callCount = 0;
  const server = http.createServer((req, res) => {
    callCount += 1;
    seenSession = req.headers['mcp-session-id'] ?? null;
    if (callCount === 1) {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Mcp-Session-Id': 'grl-sess-01',
      });
      res.end('{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-03-26"}}');
    } else if (callCount === 2) {
      res.writeHead(202);
      res.end('');
    } else {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end('event: message\ndata: {"jsonrpc":"2.0","id":3,"result":{"count":2}}\n\n');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const endpoint = `http://127.0.0.1:${server.address().port}/api/mcp`;
    let capturedSession = '';
    const initPayloads = await forwardJsonRpc(
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}',
      {
        endpoint,
        onSessionId: (s) => {
          capturedSession = s;
        },
      }
    );
    assert.equal(capturedSession, 'grl-sess-01');
    assert.equal(initPayloads.length, 1);

    const notifPayloads = await forwardJsonRpc(
      '{"jsonrpc":"2.0","method":"notifications/initialized"}',
      { endpoint, sessionId: capturedSession }
    );
    assert.equal(seenSession, 'grl-sess-01');
    assert.deepEqual(notifPayloads, []);

    const ssePayloads = await forwardJsonRpc(
      '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"search_restaurant_leads","arguments":{"state":"TX"}}}',
      { endpoint, sessionId: capturedSession }
    );
    assert.deepEqual(ssePayloads, ['{"jsonrpc":"2.0","id":3,"result":{"count":2}}']);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('stdio bridge process works end-to-end against a local Streamable HTTP mock server', async () => {
  const receivedMethods = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      const msg = JSON.parse(body);
      receivedMethods.push(msg.method);
      if (msg.method === 'initialize') {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Mcp-Session-Id': 'e2e-session',
        });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              protocolVersion: '2025-03-26',
              capabilities: { tools: { listChanged: false } },
              serverInfo: { name: 'getrestaurantleads', version: '1.0.0' },
            },
          })
        );
        return;
      }
      if (msg.method === 'notifications/initialized') {
        res.writeHead(202);
        res.end('');
        return;
      }
      if (msg.method === 'tools/list') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            result: { tools: [{ name: 'search_restaurant_leads' }] },
          })
        );
        return;
      }
      if (msg.method === 'tools/call') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              content: [{ type: 'text', text: JSON.stringify({ count: 1, leads: [{ state: 'TX', street_preview: '••• Congress Ave' }] }) }],
            },
          })
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const endpoint = `http://127.0.0.1:${server.address().port}/api/mcp`;
    const entryPath = fileURLToPath(new URL('../src/index.mjs', import.meta.url));
    const child = spawn(process.execPath, [entryPath], {
      env: { ...process.env, GETRESTAURANTLEADS_MCP_URL: endpoint },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });

    child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}\n');
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    child.stdin.write('not-valid-json\n');
    child.stdin.write('{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}\n');
    child.stdin.write('{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"search_restaurant_leads","arguments":{"state":"TX","limit":1}}}\n');
    child.stdin.end();

    const exitCode = await new Promise((resolve) => child.on('close', resolve));
    assert.equal(exitCode, 0, `bridge exited with stderr: ${stderr}`);
    assert.equal(stderr, '');

    const lines = stdout
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    assert.equal(lines.length, 4);
    assert.equal(lines[0].id, 1);
    assert.equal(lines[0].result.serverInfo.name, 'getrestaurantleads');
    assert.equal(lines[1].error.code, -32700);
    assert.equal(lines[2].id, 2);
    assert.equal(lines[2].result.tools[0].name, 'search_restaurant_leads');
    assert.equal(lines[3].id, 3);
    assert.match(lines[3].result.content[0].text, /••• Congress Ave/);
    assert.deepEqual(receivedMethods, ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('package manifests expose all 5 GetRestaurantLeads tools and independent brand metadata', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const catalog = JSON.parse(readFileSync(new URL('../catalog.json', import.meta.url), 'utf8'));
  const serverManifest = JSON.parse(readFileSync(new URL('../server.json', import.meta.url), 'utf8'));
  const glama = JSON.parse(readFileSync(new URL('../glama.json', import.meta.url), 'utf8'));
  const smithery = readFileSync(new URL('../smithery.yaml', import.meta.url), 'utf8');
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

  assert.equal(pkg.name, '@getrestaurantleads/mcp');
  assert.equal(pkg.repository.url, 'https://github.com/getrestaurantleads/getrestaurantleads-mcp.git');
  assert.equal(pkg.dependencies, undefined);

  assert.equal(catalog.endpoint, 'https://getrestaurantleads.com/api/mcp');
  assert.deepEqual(
    catalog.tools.map((t) => t.name),
    [
      'search_restaurant_leads',
      'get_state_coverage',
      'get_national_openings_stats',
      'list_official_feeds',
      'get_pricing_and_csv_schema',
    ]
  );
  assert.equal(serverManifest.name, 'com.getrestaurantleads/mcp');
  assert.equal(serverManifest.repository.url, 'https://github.com/getrestaurantleads/getrestaurantleads-mcp');
  assert.equal(serverManifest.remotes[0].url, 'https://getrestaurantleads.com/api/mcp');
  assert.equal(glama.repository, 'https://github.com/getrestaurantleads/getrestaurantleads-mcp');
  assert.match(smithery, /https:\/\/getrestaurantleads\.com\/api\/mcp/);

  const combined = JSON.stringify({ pkg, catalog, serverManifest, glama }) + smithery + readme;
  for (const forbidden of ['deedspread', 'deedradar', 'mosonlab', 'foreclosure', 'sheriff', 'tax deed']) {
    assert.ok(
      !combined.toLowerCase().includes(forbidden),
      `Found forbidden cross-brand or real-estate term "${forbidden}" in package files`
    );
  }
});
