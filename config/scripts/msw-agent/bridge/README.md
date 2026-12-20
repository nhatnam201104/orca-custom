# MSW Agent bridge (`msw-acp`, `msw-engine`)

Runs the MSW Agent engine **without opening the MSW desktop app** and lets Orca chat with it over ACP.

- `msw-engine` (`src/cli.mjs`): headless engine manager.
- `msw-acp` (`src/msw-acp.mjs`): ACP bridge. The contract with Orca is `docs/CONTRACT.md`.
- Orca registers the `msw` agent in `src/main/msw/`.

This is a plain Node ESM package, not a pnpm workspace member. It runs on the Node that ships with MSW Agent and installs its one runtime dependency with `npm ci`. See `docs/msw-agent-windows-setup.md` in the repo root for the end-to-end setup.

## How it works

MSW Agent is a rebranded OpenHands agent-canvas. Its engine is:

- agent-server on port 28000;
- automation on port 28001;
- ingress on port 28080 (the main port).

The engine is started by `resources/app/scripts/dev-with-automation.mjs`, which the MSW desktop app and the MSW VS Code extension both call. The bridge calls it the same way the extension does (`launchFrontend: false`) and then pins the LLM to the MSW AI Gateway with `msw-gateway.mjs#pinGateway`.

```
msw-engine start ─▶ engine-manager ─(no engine)─▶ engine-launcher ─▶ engine-supervisor (MSW's node.exe)
       │                                           (exits at once)   ├─ dev-with-automation main() → 28000/28001/28080
       └─(engine healthy)─▶ share it                                 ├─ pinGateway every 15 s
                                                                     └─ stop.request → MSW's shutdown()
```

- **Sharing:** if the desktop app or an IDE extension already runs the engine, the bridge uses it and starts nothing.
- **Readiness:** `GET /api/conversations/count` on port 28080 with the session key. `/server_info` is not used because MSW serves a fake 200 `/server_info` while starting. For an engine the bridge started, `start` also waits for the supervisor to report `phase: "running"` (gateway pinned).
- **Launch through an intermediary:** Orca stops an ACP agent with `taskkill /pid <bridge> /t /f` on Windows. A supervisor that was a direct child of the bridge would die with it, so it is started through `engine-launcher`, which exits immediately and leaves the supervisor outside the bridge's process tree (on Linux `detached` also gives it its own session). Manual check: `test/manual/orca-taskkill-survival.ps1`.
- **Start lock** (`~/.msw-agent-v2/msw-orca/start.lock`):
  - holds the owner's PID and is **handed over to the supervisor** once it starts, so another client waits instead of starting a second engine when the bridge is killed mid-start;
  - a lock whose owner is dead is reclaimed at once;
  - a half-written, unreadable lock is reclaimed after 30 s.
- **PID reuse protection:** `supervisor.json` is trusted only while that PID is alive **and** its command line is `engine-supervisor.mjs`.
- **Safe stop:** `stop` writes `stop.request`; the supervisor calls MSW's own `shutdown()`. A forced kill (`taskkill /F`; SIGTERM then SIGKILL on Linux) is used only if the supervisor is still alive after 20 s. `runtime.json` is removed only when it belongs to the bridge.
- **No OTA:** the supervisor does **not** run MSW's OTA self-update. The desktop app owns updates.

## ACP bridge

```
Orca ──stdio/ACP──▶ msw-acp acp ──REST + WebSocket──▶ MSW engine :28080
```

| ACP                                     | MSW                                                                                                                                                                    |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `session/new`                           | `ensureEngine()` then returns a `sessionId`. The MSW conversation is **created on the first prompt** (`worktree: false`, no `client_tools`)                            |
| `session/prompt`                        | `POST /events` + WebSocket `/sockets/events/{id}`: `StreamingDeltaEvent` → `agent_message_chunk`, `ActionEvent` → `tool_call`, `ObservationEvent` → `tool_call_update` |
| `request_permission`                    | On `execution_status = waiting_for_confirmation` → `respond_to_confirmation {accept}`. "Always allow" is remembered per tool                                           |
| `session/cancel`                        | `POST /interrupt` → `stopReason: cancelled`                                                                                                                            |
| `session/set_mode` (ask/auto/full)      | `confirmation_policy` + `security_analyzer` **per conversation**, re-applied before every prompt because MSW's gateway-pin loop overwrites the on-disk policy          |
| `set_config_option` (model)             | `POST /api/msw/config` (changes the model **globally** in MSW)                                                                                                         |
| `set_config_option` (mode) / `set_mode` | change the access mode through the same code path (CONTRACT.md §4)                                                                                                     |

```bat
bin\msw-acp.cmd --version
bin\msw-acp.cmd login
bin\msw-acp.cmd acp
```

On Linux the launchers are `bin/msw-acp` and `bin/msw-engine` (POSIX `sh`; same commands).

## Engine CLI

```bat
bin\msw-engine.cmd status          :: engine state, sign-in, who owns the engine
bin\msw-engine.cmd start           :: share or start the engine, wait until ready
bin\msw-engine.cmd stop            :: stop an engine the bridge started
bin\msw-engine.cmd stop --force    :: also stop an engine started by the desktop app or an IDE
bin\msw-engine.cmd logs 50
```

- **Logs:** `~/.msw-agent-v2/logs/msw-orca-supervisor.log`, plus the per-service `desktop-*.log` files.
- **Override the MSW install location:** set `MSW_AGENT_RESOURCES`.
- **Override the readiness wait:** set `MSW_ENGINE_READY_TIMEOUT_SEC` (seconds).
- `status` shows `mswVersion`, `warnings` (for example an MSW Agent older than 2.0.63) and `pythonRuntime`. `msw-acp --version` prints exactly `msw-acp <semver>` on stdout and the MSW Agent version and warnings on stderr.

## Linux

Design target (not yet run on a Linux machine): Ubuntu 22.04/24.04 x64 with the MSW Agent `.deb` (installs to `/opt/MSW Agent/`). Written against the 2.0.50 package layout; 2.0.63 on Linux has not been inspected. Setup: `config/scripts/msw-agent/setup.sh` (from source) or `install-linux.sh` (end user); guide: `docs/msw-agent-linux-setup.md` in the repo root.

| Topic                   | Linux                                                                                                                                                                                                                                                                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Install discovery       | `$MSW_AGENT_RESOURCES`, then `/opt/MSW Agent/resources`, then `/usr/lib/msw-agent/resources`                                                                                                                                                                                                                                                   |
| Bundled Python          | `python-runtime/manifest.json` is optional. When present, `platform` and `pythonRelativePath` are read from it (a platform mismatch warns) and `MSW_PYTHON_RUNTIME` is set. When absent (the `.deb` ships none), `MSW_PYTHON_RUNTIME` stays unset and MSW runs Python through its bundled `uv`, **downloading Python 3.12 on the first start** |
| PATH of the engine      | bundled `bin/` (uv, uvx), then `node/bin`                                                                                                                                                                                                                                                                                                      |
| Node.js                 | `node/bin/node` of the install (also in the launchers); else `node` >= 20.11                                                                                                                                                                                                                                                                   |
| Readiness wait          | 20 min on Linux (10 min on Windows/macOS) because of the Python download; progress is reported every 30 s                                                                                                                                                                                                                                      |
| Port owners             | `ss -H -ltnp`, falling back to `lsof -ti`                                                                                                                                                                                                                                                                                                      |
| Process identity        | `/proc/<pid>/cmdline`, falling back to `ps -p <pid> -o command=`                                                                                                                                                                                                                                                                               |
| Stop                    | SIGTERM to the process tree (and to process groups it leads), 3 s grace, then SIGKILL for survivors. The graceful path is still MSW's own `shutdown()` through `stop.request`                                                                                                                                                                  |
| Surviving a closed chat | the supervisor is spawned `detached` (own session) through `engine-launcher`, so signals sent to the bridge's process group do not reach it                                                                                                                                                                                                    |
| Shim                    | `~/.msw-orca/bin/msw-acp` and `msw-engine`, executable `sh` scripts with absolute paths                                                                                                                                                                                                                                                        |
| `msw-acp login`         | starts `/opt/MSW Agent/msw-agent` (or `msw-agent` from PATH); needs `DISPLAY` or `WAYLAND_DISPLAY`                                                                                                                                                                                                                                             |

## Requirements

- MSW Agent desktop app installed (2.0.63 or newer; older only warns).
- Signed in to MSW once in the app, so `~/.msw-agent-v2/msw-token.txt` exists.

## Install

```bat
"%LOCALAPPDATA%\Programs\MSW Agent\resources\node\node.exe" "%LOCALAPPDATA%\Programs\MSW Agent\resources\node\node_modules\npm\bin\npm-cli.js" ci
node scripts\install-shim.mjs --force :: shim in %USERPROFILE%\.msw-orca\bin, run with MSW's node.exe
```

`config\scripts\msw-agent\setup-bridge.cmd` does both and runs the self-check.

Linux: `sh config/scripts/msw-agent/setup.sh` (or `install-linux.sh`). It runs `node scripts/setup-bridge.mjs --skip-login-check`, which installs the dependency with `npm ci`, writes the shim and self-checks.

## Tests

```bat
"%LOCALAPPDATA%\Programs\MSW Agent\resources\node\node.exe" --test "test/*.node-test.mjs"
```

`test/linux.node-test.mjs` covers the Linux shapes with an injected platform, so it runs on any host; its launcher tests run the real `bin/msw-acp` under `sh`.

Live end-to-end test (spends a little MSW quota; `--models` spends none):

```bat
"%LOCALAPPDATA%\Programs\MSW Agent\resources\node\node.exe" test\e2e\acp-e2e.mjs <empty-dir> [--approve|--cancel|--reject|--auto|--two-turns|--models|--cancel-then-continue]
```

- `--approve` (default): ask mode, creates hello.txt, the client always answers allow_once.
- `--cancel`: cancel mid-run, expects `stopReason: cancelled` (fast, no 10 s wait).
- `--cancel-then-continue`: press Stop while a permission is open, then a second prompt in the same session must run normally (the cancelled tool never runs).
- `--reject`: ask mode, the client always answers `reject_once`: no file, the tool call ends `failed`, the turn still ends `end_turn`.
- `--auto`: auto mode, reads and lists first, then creates a file; no permission is asked for a completed tool call.
- `--two-turns`: two prompts in one session; turn two keeps editing turn one's file (stale events must not end turn two early).
- `--models`: `configOptions[0]` is the model; setting the current value succeeds; an unknown value fails with -32602.

## Known risks

- **Depends on MSW internals.** The code relies on `dev-with-automation.mjs`, `msw-gateway.mjs` and `lib/engine-ports.mjs`. If an MSW OTA update changes those files, `resolveMswInstall()` reports a clear error when one is missing. If they exist but their internal API changed, the error shows in the supervisor log.
- **Shared ports.** Ports 28080, 28000 and 28001 are shared with the desktop app and the IDE extension. Opening the desktop app while a bridge-started engine runs was not tested (by the code, the app shares that engine).
- **Session key sent to port 28080.** The `X-Session-API-Key` header goes to whatever process listens on 127.0.0.1:28080. That is acceptable on a single-user machine; on a multi-user machine, check the command line of the port owner first.
