/**
 * Pure mapping from MSW (OpenHands agent-server) events to ACP session
 * updates. No I/O: the turn runner feeds events in and sends what comes out.
 *
 * Text arrives twice in MSW: as StreamingDeltaEvents while the model speaks,
 * then again inside the closing assistant MessageEvent (or an ActionEvent's
 * `thought`). The mapper emits the deltas and only falls back to the full text
 * when nothing was streamed for that message, so the user never sees it twice.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const MAX_TOOL_OUTPUT_CHARS = 8_000
const TOOL_OUTPUT_HEAD_CHARS = 4_000
const TOOL_OUTPUT_TAIL_CHARS = 3_000
let spillCounter = 0
const TERMINAL_STATUSES = new Set(['finished', 'idle', 'paused', 'error', 'stuck'])

const TOOL_KINDS = Object.freeze({
  terminal: 'execute',
  read_file: 'read',
  list_directory: 'read',
  write_file: 'edit',
  edit: 'edit',
  glob: 'search',
  grep: 'search',
  browser_tool_set: 'fetch',
  think: 'think',
  task_tracker: 'think',
  planning_file_editor: 'edit'
})
const PLAN_TOOL = 'update_plan' // Orca's task-list tool name: it feeds the docked task list
const PLAN_STATUS = Object.freeze({
  todo: 'pending',
  in_progress: 'in_progress',
  done: 'completed'
})
const FILE_EDITOR_READ_COMMANDS = new Set(['view'])
const HIDDEN_TOOLS = new Set(['FinishTool', 'finish'])

const textOf = (blocks) =>
  (Array.isArray(blocks) ? blocks : [])
    .filter((b) => b?.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('')

/** Spills oversized tool output to a temp file and returns a bounded head+tail summary. */
export function spillLargeToolOutput(
  text,
  {
    max = MAX_TOOL_OUTPUT_CHARS,
    headChars = TOOL_OUTPUT_HEAD_CHARS,
    tailChars = TOOL_OUTPUT_TAIL_CHARS,
    spillDir = join(tmpdir(), 'orca-tool-spill')
  } = {}
) {
  if (typeof text !== 'string' || text.length <= max) {
    return text
  }
  let fileNote = ''
  try {
    mkdirSync(spillDir, { recursive: true })
    const filePath = join(spillDir, `tool-${Date.now()}-${spillCounter++}.txt`)
    writeFileSync(filePath, text, 'utf8')
    fileNote = `; full output saved to ${filePath}`
  } catch {
    fileNote = ''
  }
  const approxKeep = Math.min(headChars + tailChars, Math.max(0, max - 160))
  const omitted = Math.max(0, text.length - approxKeep)
  const marker = `\n… (${omitted} more characters omitted${fileNote})\n`
  const avail = Math.max(0, max - marker.length)
  const head = Math.min(headChars, avail)
  const tail = Math.min(tailChars, Math.max(0, avail - head))
  return `${text.slice(0, head)}${marker}${tail > 0 ? text.slice(-tail) : ''}`
}

const truncate = (text, max = MAX_TOOL_OUTPUT_CHARS) => spillLargeToolOutput(text, { max })

/** MSW task_list → Orca update_plan input; [] is kept because Orca uses it to clear the dock. */
function planInput(taskList) {
  return Array.isArray(taskList)
    ? {
        plan: taskList.map((t) => ({
          step: typeof t?.title === 'string' ? t.title : '',
          status: PLAN_STATUS[t?.status] ?? 'pending'
        }))
      }
    : undefined
}

const isPlanCall = (event) => event.tool_name === 'task_tracker' && event.action?.command === 'plan'

export function toolKind(toolName, action = {}) {
  if (toolName === 'file_editor') {
    return FILE_EDITOR_READ_COMMANDS.has(action.command) ? 'read' : 'edit'
  }
  return TOOL_KINDS[toolName] ?? 'other'
}

export function toolTitle(event) {
  const action = event.action ?? {}
  if (typeof event.summary === 'string' && event.summary.trim()) {
    return event.summary.trim()
  }
  if (isPlanCall(event)) {
    return 'Update task list'
  }
  if (event.tool_name === 'terminal' && action.command) {
    return `Run: ${String(action.command).split('\n')[0]}`
  }
  if (action.path) {
    return `${event.tool_name}: ${action.path}`
  }
  return event.tool_name ?? 'tool'
}

function toolLocations(action = {}) {
  const path = action.path ?? action.file_path
  return typeof path === 'string' && path ? [{ path }] : undefined
}

/** ACP diff content for file edits whose arguments carry the change. */
function toolDiff(toolName, action = {}) {
  const path = action.path ?? action.file_path
  if (!path) {
    return undefined
  }
  if (
    toolName === 'file_editor' &&
    action.command === 'create' &&
    typeof action.file_text === 'string'
  ) {
    return [{ type: 'diff', path, oldText: null, newText: action.file_text }]
  }
  if (
    toolName === 'file_editor' &&
    action.command === 'str_replace' &&
    typeof action.new_str === 'string'
  ) {
    return [{ type: 'diff', path, oldText: action.old_str ?? '', newText: action.new_str }]
  }
  if (toolName === 'write_file' && typeof action.content === 'string') {
    return [{ type: 'diff', path, oldText: null, newText: action.content }]
  }
  return undefined
}

const textContent = (text) => [{ type: 'content', content: { type: 'text', text } }]

/** Mutable per-turn mapper state (owned by one turn runner). */
export function createMapperState() {
  return { streamedSinceBoundary: false, openToolCalls: new Map() }
}

/**
 * Map one MSW event. Returns { updates: ACP SessionUpdate[], status?: string,
 * error?: string, pendingAction?: { toolCallId, title, kind, toolName } }.
 */
export function mapEvent(event, state) {
  const out = { updates: [] }
  switch (event?.kind) {
    case 'StreamingDeltaEvent': {
      if (event.reasoning_content) {
        out.updates.push({
          sessionUpdate: 'agent_thought_chunk',
          content: { type: 'text', text: event.reasoning_content }
        })
      }
      if (event.content) {
        state.streamedSinceBoundary = true
        out.updates.push({
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: event.content }
        })
      }
      return out
    }
    case 'MessageEvent': {
      const msg = event.llm_message ?? {}
      if (event.source === 'agent' && msg.role === 'assistant') {
        const text = textOf(msg.content)
        if (!state.streamedSinceBoundary && text) {
          out.updates.push({
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text }
          })
        }
        state.streamedSinceBoundary = false
      }
      return out
    }
    case 'ActionEvent': {
      const thought = textOf(event.thought)
      if (!state.streamedSinceBoundary && thought) {
        out.updates.push({
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: thought }
        })
      }
      state.streamedSinceBoundary = false
      if (HIDDEN_TOOLS.has(event.tool_name)) {
        const message = event.action?.message
        if (typeof message === 'string' && message && !thought) {
          out.updates.push({
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: message }
          })
        }
        return out
      }
      const toolCallId = event.tool_call_id ?? event.id
      const isPlan = isPlanCall(event)
      const call = {
        toolCallId,
        title: toolTitle(event),
        kind: toolKind(event.tool_name, event.action),
        toolName: event.tool_name,
        ...(isPlan ? { isPlan: true } : {})
      }
      state.openToolCalls.set(toolCallId, call)
      out.updates.push({
        sessionUpdate: 'tool_call',
        toolCallId,
        ...(isPlan ? { name: PLAN_TOOL } : {}),
        title: call.title,
        kind: call.kind,
        status: 'pending',
        locations: toolLocations(event.action),
        content: toolDiff(event.tool_name, event.action),
        rawInput: isPlan ? (planInput(event.action?.task_list) ?? event.action) : event.action
      })
      out.pendingAction = call
      return out
    }
    case 'ObservationEvent':
    case 'UserRejectObservation':
    case 'AgentErrorEvent': {
      const toolCallId = event.tool_call_id
      if (!toolCallId || !state.openToolCalls.has(toolCallId)) {
        if (event.kind === 'AgentErrorEvent' && event.error) {
          out.error = event.error
        }
        return out
      }
      const openCall = state.openToolCalls.get(toolCallId)
      state.openToolCalls.delete(toolCallId)
      const obs = event.observation ?? {}
      const failed = event.kind !== 'ObservationEvent' || obs.is_error === true
      const text =
        event.kind === 'UserRejectObservation'
          ? `Rejected${event.rejection_reason ? `: ${event.rejection_reason}` : ''}`
          : event.kind === 'AgentErrorEvent'
            ? String(event.error ?? 'Tool error')
            : textOf(obs.content)
      // The observation holds the applied list, so it overrides the action's input.
      const planUpdate = openCall?.isPlan
        ? {
            name: PLAN_TOOL,
            ...(!failed && Array.isArray(obs.task_list)
              ? { rawInput: planInput(obs.task_list) }
              : {})
          }
        : {}
      out.updates.push({
        sessionUpdate: 'tool_call_update',
        toolCallId,
        ...planUpdate,
        status: failed ? 'failed' : 'completed',
        ...(text ? { content: textContent(truncate(text)) } : {})
      })
      return out
    }
    case 'ConversationErrorEvent':
      out.error = event.detail || event.code || 'MSW conversation error'
      return out
    case 'ConversationStateUpdateEvent':
      if (event.key === 'execution_status' && typeof event.value === 'string') {
        out.status = event.value
      }
      return out
    default:
      return out
  }
}

/** Updates that close every still-open tool call (turn ended early). */
export function closeOpenToolCalls(state, status = 'failed') {
  const updates = [...state.openToolCalls.values()].map(({ toolCallId, isPlan }) => ({
    sessionUpdate: 'tool_call_update',
    toolCallId,
    ...(isPlan ? { name: PLAN_TOOL } : {}),
    status
  }))
  state.openToolCalls.clear()
  return updates
}

export const isTerminalStatus = (status) => TERMINAL_STATUSES.has(status)

const escapeAttr = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
// Keep embedded text from closing the wrapper early.
const escapeContext = (text) => String(text).replace(/<\/context>/gi, '<\\/context>')

/**
 * ACP prompt content blocks → MSW message content. Blocks MSW cannot take
 * (binary resources, audio, URL-only images) become a short text note instead
 * of disappearing silently.
 */
export function promptToMswContent(blocks = []) {
  const content = []
  for (const block of blocks) {
    if (block?.type === 'text' && block.text) {
      content.push({ type: 'text', text: block.text })
    } else if (block?.type === 'image' && block.data) {
      content.push({
        type: 'image',
        image_urls: [`data:${block.mimeType || 'image/png'};base64,${block.data}`]
      })
    } else if (block?.type === 'image' && block.uri) {
      content.push({ type: 'image', image_urls: [block.uri] })
    } else if (block?.type === 'resource' && block.resource?.text != null) {
      content.push({
        type: 'text',
        text: `<context uri="${escapeAttr(block.resource.uri)}">
${escapeContext(block.resource.text)}
</context>`
      })
    } else if (block?.type === 'resource_link' && block.uri) {
      content.push({ type: 'text', text: `[${block.name ?? block.uri}](${block.uri})` })
    } else if (block?.type) {
      const what = block.resource?.uri ?? block.uri ?? block.mimeType ?? ''
      content.push({
        type: 'text',
        text: `[attachment not supported by MSW and omitted: ${block.type}${what ? ` ${what}` : ''}]`
      })
    }
  }
  return content
}
