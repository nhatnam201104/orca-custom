/**
 * Serve the MSW bridge as an ACP agent over stdio (newline-delimited JSON-RPC).
 * stdout carries ACP only; diagnostics go to stderr.
 */
import { Readable, Writable } from 'node:stream'
import * as acp from '@agentclientprotocol/sdk'
import { BridgeError, createBridge } from './bridge.mjs'

const passthrough = (params) => params ?? {}

/** Convert bridge and unexpected errors into ACP JSON-RPC errors with a readable message. */
function toRequestError(err) {
  if (err instanceof acp.RequestError) {
    return err
  }
  if (err instanceof BridgeError) {
    return new acp.RequestError(err.code, err.message, err.data)
  }
  return new acp.RequestError(-32603, err?.message || 'Internal error')
}

const guard = (fn) => async (ctx) => {
  try {
    return await fn(ctx)
  } catch (err) {
    throw toRequestError(err)
  }
}

export function serveAcp({
  version,
  input = process.stdin,
  output = process.stdout,
  bridgeOptions = {}
} = {}) {
  const bridge = createBridge({ version, ...bridgeOptions })
  const stream = acp.ndJsonStream(Writable.toWeb(output), Readable.toWeb(input))

  const connection = acp
    .agent({ name: 'msw-agent' })
    .onRequest(
      'initialize',
      guard((ctx) => bridge.initialize(ctx.params))
    )
    .onRequest(
      'authenticate',
      guard((ctx) => bridge.authenticate(ctx.params))
    )
    .onRequest(
      'session/new',
      guard((ctx) => bridge.newSession(ctx.params))
    )
    .onRequest(
      'session/prompt',
      guard((ctx) => bridge.prompt(ctx.params, ctx.client))
    )
    .onRequest(
      'session/set_mode',
      guard((ctx) => bridge.setMode(ctx.params))
    )
    .onRequest(
      'session/set_config_option',
      guard((ctx) => bridge.setConfigOption(ctx.params))
    )
    .onRequest(
      'session/load',
      guard((ctx) => bridge.loadSession(ctx.params))
    )
    .onRequest(
      'session/close',
      guard((ctx) => bridge.closeSession(ctx.params))
    )
    .onRequest(
      'session/delete',
      guard((ctx) => bridge.deleteSession(ctx.params))
    )
    // Unstable ACP method some clients still send; not in the stable spec table, so it needs a parser.
    .onRequest(
      'session/set_model',
      passthrough,
      guard((ctx) => bridge.setModel(ctx.params))
    )
    .onNotification('session/cancel', (ctx) => bridge.cancel(ctx.params))
    .connect(stream)

  return { bridge, connection }
}
