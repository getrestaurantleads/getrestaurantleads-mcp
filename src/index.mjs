#!/usr/bin/env node
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

export const DEFAULT_ENDPOINT = 'https://getrestaurantleads.com/api/mcp';
const REQUEST_TIMEOUT_MS = 25_000;

export function resolveEndpoint(raw = process.env.GETRESTAURANTLEADS_MCP_URL) {
  const value = (raw || DEFAULT_ENDPOINT).trim();
  const parsed = new URL(value);
  const isLocal =
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '[::1]';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    throw new Error(
      `GETRESTAURANTLEADS_MCP_URL must use https:// (or http://localhost for local dev): ${value}`
    );
  }
  return parsed.toString();
}

export function extractJsonRpcPayloads(contentType, bodyText) {
  const trimmed = bodyText.trim();
  if (!trimmed) return [];
  if (contentType.toLowerCase().includes('text/event-stream')) {
    const messages = [];
    for (const block of trimmed.split(/\r?\n\r?\n/)) {
      const dataLines = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart());
      if (dataLines.length === 0) continue;
      const joined = dataLines.join('\n').trim();
      if (joined && joined !== '[DONE]') messages.push(joined);
    }
    return messages;
  }
  return [trimmed];
}

export async function forwardJsonRpc(
  rawLine,
  {
    endpoint = resolveEndpoint(),
    sessionId = '',
    onSessionId,
    fetchImpl = fetch,
    timeoutMs = REQUEST_TIMEOUT_MS,
  } = {}
) {
  const headers = {
    Accept: 'application/json, text/event-stream',
    'Content-Type': 'application/json',
    'User-Agent': 'getrestaurantleads-mcp-bridge/1.0.1',
  };
  if (sessionId) {
    headers['Mcp-Session-Id'] = sessionId;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: rawLine,
      redirect: 'manual',
      signal: controller.signal,
    });
    if (res.status >= 300 && res.status < 400) {
      throw new Error(`Unexpected redirect (${res.status}) from MCP endpoint`);
    }
    const nextSessionId = res.headers.get('mcp-session-id');
    if (nextSessionId && typeof onSessionId === 'function') {
      onSessionId(nextSessionId);
    }
    if (res.status === 202) {
      return [];
    }
    const text = await res.text();
    const ct = res.headers.get('content-type') || '';
    const payloads = extractJsonRpcPayloads(ct, text);
    if (!res.ok && payloads.length === 0) {
      throw new Error(`MCP endpoint HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    return payloads;
  } finally {
    clearTimeout(timer);
  }
}

export async function runStdioBridge({
  input = process.stdin,
  output = process.stdout,
  endpoint = resolveEndpoint(),
  fetchImpl = fetch,
} = {}) {
  let sessionId = '';
  const rl = readline.createInterface({
    input,
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    let hasId = false;
    let parsedId = null;
    try {
      const msg = JSON.parse(trimmed);
      if (msg && typeof msg === 'object' && Object.prototype.hasOwnProperty.call(msg, 'id')) {
        hasId = true;
        parsedId = msg.id;
      }
    } catch {
      output.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error: invalid JSON' },
        })}\n`
      );
      continue;
    }

    try {
      const payloads = await forwardJsonRpc(trimmed, {
        endpoint,
        sessionId,
        fetchImpl,
        onSessionId: (next) => {
          sessionId = next;
        },
      });
      for (const payload of payloads) {
        output.write(`${payload}\n`);
      }
    } catch (err) {
      if (hasId && parsedId !== null) {
        output.write(
          `${JSON.stringify({
            jsonrpc: '2.0',
            id: parsedId,
            error: {
              code: -32603,
              message: err instanceof Error ? err.message : 'MCP bridge error',
            },
          })}\n`
        );
      }
    }
  }
}

const currentFile = fileURLToPath(import.meta.url);
const invokedDirectly = process.argv[1] && process.argv[1] === currentFile;

if (invokedDirectly) {
  runStdioBridge().catch((err) => {
    process.stderr.write(
      `getrestaurantleads-mcp fatal: ${err instanceof Error ? err.message : String(err)}\n`
    );
    process.exit(1);
  });
}
