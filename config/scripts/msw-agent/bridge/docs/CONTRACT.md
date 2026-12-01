# Contract: `msw-acp` bridge ⇄ Orca (version 1.3)

This contract is shared by the bridge (`config/scripts/msw-agent/bridge`) and the MSW Agent registration in Orca (`src/main/msw`).
To change it, edit this file first and update the other side in the same change.

**Changes in 1.2 (additive only, bridge 0.1.x):** `configOptions` now holds three selects: `model`
(`category: "model"`), `effort` (`category: "thought_level"`, the efforts of the current model; global like the model)
and `mode` (`category: "mode"`). `session/set_config_option` accepts `configId: "effort"` (invalid value → `-32602`).
`task_tracker` with `command: "plan"` is emitted as `tool_call` / `tool_call_update` with `name: "update_plan"` and
`rawInput: { plan: [{ step, status }] }` (`todo`/`in_progress`/`done` → `pending`/`in_progress`/`completed`); the observation's
`task_list` overrides the action's. `command: "view"` stays a plain tool call.

**Changes in 1.1 (additive only, bridge 0.1.x):** `initialize.agentCapabilities` now advertises
`sessionCapabilities: { delete: {}, close: {} }` (the bridge already implemented both methods), and the
permission mode is additionally exposed as a `configOptions` entry with `category: "mode"`, writable via
`session/set_config_option` with `configId: "mode"`. `modes` and `session/set_mode` are unchanged.

**Changes in 1.3 (additive only):** `loadSession: true`. The bridge records each chat's MSW conversation in
`~/.msw-agent-v2/msw-orca/acp-sessions.json`, so `session/load` in a new bridge process reattaches to it and MSW keeps
the earlier messages (nothing is replayed). `session/delete` also forgets the record; `session/close` keeps it.

## 1. Executable

| Item          | Value                                                                                                                                                                                                                                                                                                       |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Command name  | `msw-acp`. On Windows this is the shim `msw-acp.cmd`; on Linux an executable `sh` script named `msw-acp`                                                                                                                                                                                                    |
| Shim location | `%USERPROFILE%\.msw-orca\bin\msw-acp.cmd` (Windows) or `~/.msw-orca/bin/msw-acp` (Linux), installed by `node scripts/install-shim.mjs` with absolute paths to the bridge. During development `bin\msw-acp.cmd` / `bin/msw-acp` in this directory works in place. Orca finds it through `installDirectories` |
| ACP mode      | `msw-acp acp`: JSON-RPC 2.0 over stdio, one message per line (newline-delimited JSON, ACP standard)                                                                                                                                                                                                         |
| Version       | `msw-acp --version` prints exactly one line on **stdout**, `msw-acp <semver>` (e.g. `msw-acp 0.1.0`), exit code 0, and does not start the engine. The MSW Agent version, its path and warnings (such as "older than 2.0.63") go to **stderr**                                                               |
| Login         | `msw-acp login` opens the MSW Agent desktop app (Windows: `MSW Agent.exe`; Linux: `/opt/MSW Agent/msw-agent`, needs a display) so the user can sign in. It returns 0 if a token already exists                                                                                                              |
| stdout        | In `acp` mode, stdout carries **ACP only**. Every log goes to stderr or to a file                                                                                                                                                                                                                           |
| Shutdown      | stdin closing (EOF) or SIGTERM makes the bridge exit. The shared MSW engine **keeps running** (step 1 already guarantees this, even under `taskkill /t /f`)                                                                                                                                                 |

Orca side: `command: 'msw-acp'`, `args: () => ['acp']`, `versionArgs` left unset (`--version` is fast),
`loginCommand: ['msw-acp', 'login']`, `installDirectories: ({ homePath }) => [join(homePath, '.msw-orca', 'bin')]`.
`minimumVersions` stays unset in v1.

## 2. Account / home

- Orca account binding: `directoryAccountBinding('MSW_AGENT_HOME', (home) => join(home, '.msw-agent-v2'))`.
- The bridge reads `MSW_AGENT_HOME`. In v1 it **only accepts the default value** `~/.msw-agent-v2` (MSW hard-codes that path); any other value yields an initialize error.

## 3. ACP surface (what the bridge implements)

| Method                      | Behaviour                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `initialize`                | `protocolVersion: 1`. `agentInfo: { name: "msw-agent", title: "MSW Agent", version }`. `agentCapabilities: { loadSession: true, promptCapabilities: { image: true, embeddedContext: true }, sessionCapabilities: { delete: {}, close: {} } }`. `authMethods: [{ id: "msw-login", name: "Sign in to MSW", description: "Run msw-acp login" }]`                                                         |
| `authenticate`              | Succeeds when a token exists. Otherwise returns error `-32000` (auth_required)                                                                                                                                                                                                                                                                                                                        |
| `session/new`               | Calls `ensureEngine()` and returns a `sessionId` generated by the bridge. The MSW conversation (`working_dir = params.cwd`, `worktree: false`) is created **lazily on the first `session/prompt`**, so model-listing sessions do not leave empty conversations in the MSW app. **Errors:** no token → `-32000` auth_required; engine fails to start → `-32603` with an English, user-readable message |
| `session/prompt`            | Sends the message to MSW and streams `session/update` until the turn ends. Returns `{ stopReason }`, one of `end_turn`, `cancelled`, `max_tokens`, `refusal`                                                                                                                                                                                                                                          |
| `session/cancel`            | Interrupts the running MSW turn. The pending `session/prompt` then returns `stopReason: "cancelled"`                                                                                                                                                                                                                                                                                                  |
| `session/set_mode`          | Switches the access mode (see §4)                                                                                                                                                                                                                                                                                                                                                                     |
| `session/set_config_option` | `configId: "model"` switches the MSW model and `configId: "effort"` its reasoning effort (see §5); `configId: "mode"` switches the access mode (same code path as `set_mode`, see §4). Every reply carries the full `configOptions` (model + effort + mode)                                                                                                                                           |
| `session/set_model`         | (unstable alias) same as above, `modelId` = alias                                                                                                                                                                                                                                                                                                                                                     |
| `session/delete`            | Drops the session in the bridge; the MSW conversation, if one was created, is kept so it stays visible in the MSW app                                                                                                                                                                                                                                                                                 |
| `session/load`              | Reopens a chat from an earlier bridge process on its recorded MSW conversation (only once a prompt created it). Unknown id, or a conversation the engine no longer has → `-32002`. Does not replay history                                                                                                                                                                                            |

`session/update` kinds emitted: `agent_message_chunk`, `agent_thought_chunk`, `tool_call`, `tool_call_update` (v1 does not emit `plan` or `current_mode_update`: modes change only when the client asks). Since 1.2, `task_tracker` `plan` calls carry `name: "update_plan"` and `rawInput: { plan: [{ step, status }] }` so Orca's task list shows them; they still go through the normal permission flow.
Permission requests: `session/request_permission` with options `allow_once`, `allow_always` (= allow this tool for the rest of the chat), `reject_once`. After a `session/cancel` the bridge never answers a pending MSW confirmation; it interrupts the turn.

## 4. Permission modes (ACP session modes)

`session/new` returns `modes: { currentModeId: "ask", availableModes: [ask, auto, full] }`.
Since 1.1 it also returns the mode as a config option — `configOptions` contains, besides the model
select (§5), `{ id: "mode", name: "Mode", category: "mode", type: "select", currentValue, options }` with the
same ids/names/descriptions as `availableModes` — and `session/set_config_option` with `configId: "mode"`
applies the access mode exactly like `session/set_mode` (one code path). Both forms stay available; the
`modes` field plus `session/set_mode` remain for other clients.

| Orca mode     | ACP mode id | MSW access mode | Behaviour                                                                 |
| ------------- | ----------- | --------------- | ------------------------------------------------------------------------- |
| `ask`         | `ask`       | `ask`           | confirmation_mode on, no security analyzer: every action asks             |
| `auto`        | `auto`      | `auto`          | confirmation_mode on + LLM security analyzer: asks only for risky actions |
| `full-access` | `full`      | `full`          | no confirmation                                                           |

Orca side: `permissionModeConfig: { values: { ask: 'ask', auto: 'auto', 'full-access': 'full' } }`. `fullAccessAtLaunch` is not used (mode switches happen at runtime).

## 5. Models

`session/new` returns `configOptions: [{ id: "model", category: "model", type: "select", currentValue, options }, { id: "effort", category: "thought_level", … }, { id: "mode", … }]`
(stable ACP v1; the mode entry since 1.1 — see §4), plus the unstable `models: { currentModelId, availableModels }` field for older clients.
The values are the aliases `balance`, `performance` and `ultimate`, read from `GET /api/msw/status` (models under maintenance are omitted).
**Note:** model and effort selection in MSW are **global** (`POST /api/msw/config`), so switching them in Orca also changes them in the MSW app; with a conversation, that conversation is moved onto the new profile immediately. The bridge does not push `config_option_update` across separate chats, so another already-open chat keeps displaying its earlier selection until reopened or changed there.
The `effort` options come from `status.efforts` (else the model's `effortOptions`, else low/medium/high) and are replaced whenever the model changes.
Orca side: `modelDiscovery: { kind: 'session', listingNamesConfiguredModel: false }`.

## 6. Instructions / context

v1: Orca appends its instructions to the first prompt (same approach as Goose: `instructionsInWorkspace: true` or prompt delivery, chosen by the Orca side).
The bridge forwards prompt text and images and does not filter them.

## 7. Identity in Orca

- Agent id: `msw`. Display name: `MSW Agent`. Favicon domain: `msoftware.net`.
- No terminal (TUI) mode in v1: only chat over ACP. A `msw` entry in the TUI catalog is optional and may be omitted if Orca allows a chat-only agent.
