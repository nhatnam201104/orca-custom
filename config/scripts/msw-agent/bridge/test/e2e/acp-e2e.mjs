/**
 * Manual end-to-end test: drive `msw-acp acp` with the official ACP client the
 * way Orca does. Uses the real MSW engine and a little MSW quota.
 *
 *   node test/e2e/acp-e2e.mjs <empty-work-dir> [--scenario]
 *
 * Scenarios (the default is --approve):
 *   --approve     ask mode, the agent creates hello.txt, the client approves
 *                 every permission request, the turn must end with end_turn.
 *   --cancel      start a long task, cancel at the first tool call, expect "cancelled".
 *   --reject      ask mode, the client answers reject_once everywhere: no file is
 *                 created, the tool call ends failed, the turn still ends end_turn.
 *   --auto        auto mode, the prompt reads/lists (safe) and then creates a file;
 *                 no permission request may name a tool call that already completed.
 *   --two-turns   two prompts in one session, the second appends to the first
 *                 turn's file; stale events from turn 1 must not end turn 2 early.
 *   --models      session/new exposes configOptions[0] (model); setting the current
 *                 value again succeeds (the MSW model is global); an unknown
 *                 value fails with JSON-RPC -32602. Costs no MSW quota.
 *   --cancel-then-continue  ask mode: Stop while a permission request is open (turn 1
 *                 must end cancelled fast, the pending tool must never run), then a
 *                 second prompt in the same session must work normally.
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import * as acp from '@agentclientprotocol/sdk'

const [workDir, flag = '--approve'] = process.argv.slice(2)
if (!workDir) {
  throw new Error(
    'usage: acp-e2e.mjs <empty-work-dir> [--approve|--cancel|--reject|--auto|--two-turns|--models|--cancel-then-continue]'
  )
}
const bridgeEntry = fileURLToPath(new URL('../../src/msw-acp.mjs', import.meta.url))

const child = spawn(process.execPath, [bridgeEntry, 'acp'], { stdio: ['pipe', 'pipe', 'inherit'] })
const stream = acp.ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout))

// ── observation state, filled in by the handlers below ───────────────────────
const seen = { kinds: {}, permissions: 0 }
const turns = [] // one entry per session/prompt: { stopReason, text, kinds }
const completedToolCalls = new Set() // tool call ids with a terminal tool_call_update
const permissionTargets = [] // which tool calls triggered session/request_permission
let failedUpdates = 0
let sessionId
let agent // the connectWith context: the only handle that can message the agent
let cancelSent = false
let cancelAt = 0 // when session/cancel was sent
let cancelLatencyMs = -1 // how long after the cancel the (first) prompt resolved
let currentTurn = null
const t0 = Date.now()
const log = (msg) => console.log(`${String(Date.now() - t0).padStart(6)}ms ${msg}`)
const recorded = [] // scenario checks that can only be evaluated while the session is live
const record = (name, ok) => {
  recorded.push([name, ok])
  log(`${ok ? 'PASS' : 'FAIL'} ${name}`)
}

const allow = (optionId) => () => ({ outcome: { outcome: 'selected', optionId } })

const scenarios = {
  approve: {
    mode: 'ask',
    prompts: [
      'Create a file named hello.txt containing the single word hi. Then reply with exactly: DONE'
    ],
    answer: allow('allow_once'),
    checks: () => [
      ['stopReason is end_turn', turns[0].stopReason === 'end_turn'],
      ['permission was requested (ask mode)', seen.permissions > 0],
      [
        "hello.txt created with 'hi'",
        existsSync(join(workDir, 'hello.txt')) &&
          readFileSync(join(workDir, 'hello.txt'), 'utf8').trim() === 'hi'
      ],
      ['final text mentions DONE exactly once', (turns[0].text.match(/DONE/g) ?? []).length === 1]
    ]
  },
  cancel: {
    mode: 'ask',
    prompts: [
      'List every file in this directory, then create 5 files named a1.txt to a5.txt one at a time, each containing its own name.'
    ],
    answer: () =>
      cancelSent
        ? { outcome: { outcome: 'cancelled' } }
        : { outcome: { outcome: 'selected', optionId: 'allow_once' } },
    onToolCall: () => {
      if (cancelSent) {
        return
      }
      cancelSent = true
      cancelAt = Date.now()
      log('-> session/cancel')
      void agent.notify('session/cancel', { sessionId })
    },
    checks: () => [
      ['stopReason is cancelled', turns[0].stopReason === 'cancelled'],
      ['cancel was sent', cancelSent],
      ['turn ended soon after the cancel (<5 s)', cancelLatencyMs >= 0 && cancelLatencyMs < 5_000]
    ]
  },
  reject: {
    mode: 'ask',
    prompts: [
      'Create a file named never.txt containing the single word hi. Then reply with exactly: DONE'
    ],
    answer: allow('reject_once'),
    checks: () => [
      ['stopReason is end_turn', turns[0].stopReason === 'end_turn'],
      ['permission was requested (ask mode)', seen.permissions > 0],
      ['a tool call ended failed', failedUpdates > 0],
      ['never.txt was not created', !existsSync(join(workDir, 'never.txt'))],
      // MSW seeds a .git repo in the workspace on every conversation start; that is not "a file the agent wrote".
      [
        "no files were created (MSW's .git aside)",
        readdirSync(workDir).filter((f) => f !== '.git').length === 0
      ]
    ]
  },
  auto: {
    mode: 'auto',
    prompts: [
      'First list the files in the current directory, then create a file named auto.txt containing the single word ok. Then reply with exactly: DONE'
    ],
    answer: allow('allow_once'),
    checks: () => [
      ['stopReason is end_turn', turns[0].stopReason === 'end_turn'],
      [
        "auto.txt created with 'ok'",
        existsSync(join(workDir, 'auto.txt')) &&
          readFileSync(join(workDir, 'auto.txt'), 'utf8').trim() === 'ok'
      ],
      [
        'no permission request named an already-completed tool call',
        permissionTargets.every((t) => !t.alreadyCompleted)
      ],
      ['the agent made tool calls', (turns[0].kinds.tool_call ?? 0) > 0]
    ]
  },
  'two-turns': {
    mode: 'ask',
    prompts: [
      'Create a file named two.txt whose content is exactly the single word hello. Then reply with exactly: DONE1',
      'Append the word there directly after hello in two.txt so its content is exactly hellothere. Then reply with exactly: DONE2'
    ],
    answer: allow('allow_once'),
    checks: () => [
      ['turn 1 ended end_turn', turns[0]?.stopReason === 'end_turn'],
      [
        'turn 2 ended end_turn (no early stop from stale events)',
        turns[1]?.stopReason === 'end_turn'
      ],
      ['turn 2 made tool calls', (turns[1]?.kinds.tool_call ?? 0) > 0],
      [
        'two.txt content is exactly hellothere',
        existsSync(join(workDir, 'two.txt')) &&
          readFileSync(join(workDir, 'two.txt'), 'utf8').trim() === 'hellothere'
      ]
    ]
  },
  models: {
    mode: null,
    prompts: [], // no prompt: the MSW conversation is never created, so no quota
    answer: allow('allow_once'),
    models: true,
    checks: () => []
  },
  'cancel-then-continue': {
    mode: 'ask',
    prompts: [
      'Create a file named stopme.txt containing the single word hi. Then reply with exactly: NEVER',
      'Create a file named ok.txt containing the single word ok. Then reply with exactly: DONE'
    ],
    answer: (turnIndex) =>
      turnIndex === 0 && cancelSent
        ? { outcome: { outcome: 'cancelled' } }
        : { outcome: { outcome: 'selected', optionId: 'allow_once' } },
    onToolCall: () => {
      if (cancelSent) {
        return
      }
      cancelSent = true
      cancelAt = Date.now()
      log('-> session/cancel (while the permission request is open)')
      void agent.notify('session/cancel', { sessionId })
    },
    checks: () => [
      ['turn 1 ended cancelled', turns[0]?.stopReason === 'cancelled'],
      [
        'turn 1 ended soon after the cancel (<5 s)',
        cancelLatencyMs >= 0 && cancelLatencyMs < 5_000
      ],
      ['the cancelled tool call ended failed', failedUpdates > 0],
      [
        'stopme.txt was not created (the pending tool never ran)',
        !existsSync(join(workDir, 'stopme.txt'))
      ],
      ['turn 2 ended end_turn on the new instruction', turns[1]?.stopReason === 'end_turn'],
      [
        "ok.txt created with 'ok'",
        existsSync(join(workDir, 'ok.txt')) &&
          readFileSync(join(workDir, 'ok.txt'), 'utf8').trim() === 'ok'
      ]
    ]
  }
}
const scenario = scenarios[flag.replace(/^--/, '')]
if (!scenario) {
  throw new Error(`unknown scenario ${flag}`)
}

/** Checks for --models, run while the session is open (they need live requests). */
async function modelChecks(ctx, created) {
  const cfg = created.configOptions?.find((o) => o.id === 'model')
  record(
    'configOptions contain the model select with options',
    cfg?.id === 'model' && Array.isArray(cfg?.options) && cfg.options.length > 0
  )
  const current = cfg?.currentValue
  record(
    'currentValue is one of the options',
    Boolean(current) && cfg.options.some((o) => o.value === current)
  )
  // Set the *current* value again: the MSW model choice is global, so it must not change here.
  try {
    const res = await ctx.request('session/set_config_option', {
      sessionId,
      configId: 'model',
      value: current
    })
    record(
      'set_config_option with the current value succeeds',
      res.configOptions?.find((o) => o.id === 'model')?.currentValue === current
    )
  } catch (err) {
    log(`set_config_option failed unexpectedly: ${err?.message}`)
    record('set_config_option with the current value succeeds', false)
  }
  let code = 'no error'
  try {
    await ctx.request('session/set_config_option', {
      sessionId,
      configId: 'model',
      value: 'not-a-real-model'
    })
  } catch (err) {
    code = err?.code ?? err
  }
  record(`unknown model value fails with -32602 (got ${code})`, code === -32602)

  // The permission mode as a config option: round-trip full -> ask (no LLM call involved).
  const modeCfg = created.configOptions?.find((o) => o.id === 'mode')
  record(
    'configOptions contain the mode select (category mode, options ask/auto/full)',
    modeCfg?.category === 'mode' &&
      modeCfg?.type === 'select' &&
      Array.isArray(modeCfg?.options) &&
      ['ask', 'auto', 'full'].every((id) => modeCfg.options.some((o) => o.value === id))
  )
  let v1 = null
  let v2 = null
  let bothInReply = false
  try {
    const setFull = await ctx.request('session/set_config_option', {
      sessionId,
      configId: 'mode',
      value: 'full'
    })
    v1 = setFull.configOptions?.find((o) => o.id === 'mode')?.currentValue ?? null
    const setAsk = await ctx.request('session/set_config_option', {
      sessionId,
      configId: 'mode',
      value: 'ask'
    })
    v2 = setAsk.configOptions?.find((o) => o.id === 'mode')?.currentValue ?? null
    bothInReply =
      setAsk.configOptions?.some((o) => o.id === 'model') &&
      setAsk.configOptions?.some((o) => o.id === 'mode')
  } catch (err) {
    log(`mode set_config_option failed unexpectedly: ${err?.message}`)
  }
  record(
    `mode config option round-trips full (${v1}) -> ask (${v2})`,
    v1 === 'full' && v2 === 'ask'
  )
  record('every set_config_option reply carries model and mode options', bothInReply)
  let modeCode = 'no error'
  try {
    await ctx.request('session/set_config_option', { sessionId, configId: 'mode', value: 'yolo' })
  } catch (err) {
    modeCode = err?.code ?? err
  }
  record(`unknown mode value fails with -32602 (got ${modeCode})`, modeCode === -32602)
}

await acp
  .client({ name: 'msw-acp-e2e' })
  .onNotification('session/update', (ctx) => {
    const u = ctx.params.update
    seen.kinds[u.sessionUpdate] = (seen.kinds[u.sessionUpdate] ?? 0) + 1
    if (currentTurn) {
      currentTurn.kinds[u.sessionUpdate] = (currentTurn.kinds[u.sessionUpdate] ?? 0) + 1
    }
    if (u.sessionUpdate === 'agent_message_chunk' && currentTurn) {
      currentTurn.text += u.content?.text ?? ''
    }
    if (u.sessionUpdate === 'tool_call') {
      log(`tool_call ${u.kind} "${u.title}"`)
      scenario.onToolCall?.()
    }
    if (u.sessionUpdate === 'tool_call_update' && u.status !== 'in_progress') {
      if (u.status === 'failed') {
        failedUpdates += 1
      }
      completedToolCalls.add(u.toolCallId)
      log(`tool_call_update ${u.status}`)
    }
  })
  .onRequest('session/request_permission', (ctx) => {
    seen.permissions += 1
    const { toolCallId, title } = ctx.params.toolCall
    const alreadyCompleted = completedToolCalls.has(toolCallId)
    permissionTargets.push({ toolCallId, title, alreadyCompleted })
    log(
      `request_permission "${title}" alreadyCompleted=${alreadyCompleted} options=${ctx.params.options.map((o) => o.optionId).join(',')}`
    )
    return scenario.answer(turns.length - 1)
  })
  .connectWith(stream, async (ctx) => {
    agent = ctx
    const init = await ctx.request('initialize', { protocolVersion: 1, clientCapabilities: {} })
    log(
      `initialize ok: ${init.agentInfo.title} ${init.agentInfo.version} sessionCapabilities=${JSON.stringify(init.agentCapabilities.sessionCapabilities)}`
    )
    const created = await ctx.request('session/new', { cwd: workDir, mcpServers: [] })
    sessionId = created.sessionId
    log(
      `session/new ok: modes=${created.modes.availableModes.map((m) => m.id).join(',')} current=${created.modes.currentModeId} model=${created.configOptions?.[0]?.currentValue} options=${created.configOptions?.[0]?.options.map((o) => o.value).join(',')}`
    )
    if (scenario.models) {
      await modelChecks(ctx, created)
    }
    if (scenario.mode) {
      await ctx.request('session/set_mode', { sessionId, modeId: scenario.mode })
    }
    const turnResults = []
    for (const prompt of scenario.prompts) {
      currentTurn = { stopReason: null, text: '', kinds: {} }
      turns.push(currentTurn)
      const res = await ctx.request('session/prompt', {
        sessionId,
        prompt: [{ type: 'text', text: prompt }]
      })
      currentTurn.stopReason = res.stopReason
      if (cancelSent && cancelAt && cancelLatencyMs < 0) {
        cancelLatencyMs = Date.now() - cancelAt
      }
      log(
        `session/prompt -> stopReason=${res.stopReason}${cancelLatencyMs >= 0 && currentTurn === turns[0] ? ` (${cancelLatencyMs}ms after cancel)` : ''}`
      )
      turnResults.push(res)
    }
    await ctx.request('session/delete', { sessionId })
    return turnResults
  })

child.stdin.end()
console.log('updates:', JSON.stringify(seen.kinds))
console.log(
  'permission targets:',
  permissionTargets
    .map((t) => `${t.toolCallId} "${t.title}"${t.alreadyCompleted ? ' STALE' : ''}`)
    .join(' | ') || 'none'
)
let failed = 0
for (const [name, ok] of [...recorded, ...scenario.checks()]) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`)
  if (!ok) {
    failed += 1
  }
}
process.exit(failed ? 1 : 0)
