#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import path from 'node:path';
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

function isJson(text) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function isJsonRpcMessage(value) {
  if (!value || typeof value !== 'object' || value.jsonrpc !== '2.0') return false;
  if (typeof value.method === 'string') return true;
  if (!Object.hasOwn(value, 'id')) return false;
  if (Object.hasOwn(value, 'error')) {
    return Number.isInteger(value.error?.code) && typeof value.error?.message === 'string';
  }
  return Object.hasOwn(value, 'result');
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
      if (joined && isJson(joined)) messages.push(joined);
    }
    return messages;
  }
  return isJson(trimmed) ? [trimmed] : [];
}

export async function forwardJsonRpc(
  rawLine,
  {
    endpoint = resolveEndpoint(),
    sessionId = '',
    protocolVersion = '',
    onSessionId,
    onProtocolVersion,
    fetchImpl = fetch,
    apiKey = process.env.GETRESTAURANTLEADS_API_KEY,
    timeoutMs = REQUEST_TIMEOUT_MS,
  } = {}
) {
  const headers = {
    Accept: 'application/json, text/event-stream',
    'Content-Type': 'application/json',
    'User-Agent': 'getrestaurantleads-mcp-bridge/1.1.2',
  };
  const target = new URL(endpoint);
  if (apiKey && target.origin === new URL(DEFAULT_ENDPOINT).origin && target.pathname === '/api/mcp' &&
      !target.username && !target.password && !target.search) {
    if (!/^grl_live_[A-Za-z0-9_-]{43}$/.test(apiKey)) throw new Error('Invalid GETRESTAURANTLEADS_API_KEY format');
    headers.Authorization = `Bearer ${apiKey}`;
  }
  if (sessionId) {
    headers['Mcp-Session-Id'] = sessionId;
  }
  if (protocolVersion) {
    headers['MCP-Protocol-Version'] = protocolVersion;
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
    const payloads = extractJsonRpcPayloads(ct, text).filter((payload) => {
      const parsed = JSON.parse(payload);
      return Array.isArray(parsed)
        ? parsed.length > 0 && parsed.every(isJsonRpcMessage)
        : isJsonRpcMessage(parsed);
    });
    if (payloads.length === 0) {
      throw new Error(res.ok ? 'MCP endpoint returned no JSON-RPC payload' : `MCP endpoint HTTP ${res.status}`);
    }
    if (res.ok && onProtocolVersion) {
      const request = JSON.parse(rawLine);
      if (request?.method === 'initialize') {
        const reply = payloads.map((payload) => JSON.parse(payload))
          .find((message) => message.id === request.id && message.result);
        if (reply) {
          const version = reply.result.protocolVersion || res.headers.get('mcp-protocol-version')
            || request.params?.protocolVersion;
          if (typeof version === 'string' && version) onProtocolVersion(version);
        }
      }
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
  timeoutMs = REQUEST_TIMEOUT_MS,
} = {}) {
  let sessionId = '';
  let negotiatedProtocolVersion = '';
  const rl = readline.createInterface({
    input,
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    let request;
    try {
      request = JSON.parse(trimmed);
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

    const isBatch = Array.isArray(request);
    const requestIds = (isBatch ? request : [request])
      .filter((message) => message && typeof message === 'object' &&
        Object.hasOwn(message, 'id') && message.id !== null && message.id !== undefined)
      .map(({ id }) => id);
    const write = (message) => output.write(`${JSON.stringify(message)}\n`);
    const writeCorrelatedErrors = (error) => {
      const replies = requestIds.map((id) => ({ jsonrpc: '2.0', id, error }));
      if (replies.length) write(isBatch ? replies : replies[0]);
    };

    try {
      const payloads = await forwardJsonRpc(trimmed, {
        endpoint,
        sessionId,
        protocolVersion: negotiatedProtocolVersion,
        fetchImpl,
        timeoutMs,
        onSessionId: (next) => {
          sessionId = next;
        },
        onProtocolVersion: (next) => {
          negotiatedProtocolVersion = next;
        },
      });
      for (const payload of payloads) {
        const message = JSON.parse(payload);
        if (message.id === null && message.error && message.error.code !== -32700 &&
            (isBatch ? payloads.length === 1 : requestIds.length > 0)) {
          writeCorrelatedErrors(message.error);
          continue;
        }
        write(message);
      }
    } catch (err) {
      writeCorrelatedErrors({
        code: -32603,
        message: err instanceof Error ? err.message : 'MCP bridge error',
      });
    }
  }
}

function isDirectCliInvocation(argv1, importMetaUrl) {
  if (!argv1) return false;
  const currentFile = fileURLToPath(importMetaUrl);
  try {
    return realpathSync(argv1) === realpathSync(currentFile);
  } catch {
    return path.resolve(argv1) === path.resolve(currentFile);
  }
}

if (isDirectCliInvocation(process.argv[1], import.meta.url)) {
  runStdioBridge().catch((err) => {
    process.stderr.write(
      `getrestaurantleads-mcp fatal: ${err instanceof Error ? err.message : String(err)}\n`
    );
    process.exit(1);
  });
}
