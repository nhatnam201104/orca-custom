# MSW Agent in Orca on Windows

Orca can chat with the [MSW Agent](https://msoftware.net) desktop app's engine through an ACP bridge (`msw-acp`). This page covers a Windows machine that already has MSW Agent installed. It does **not** need Visual Studio, Node 24 or Bun unless you want to build Orca from source. For Ubuntu Linux (x64), see `docs/msw-agent-linux-setup.md`.

Two flows:

- **Install the prebuilt Orca MSW (recommended).** GitHub Actions builds an unsigned installer and publishes it to a public releases-only repo; the machine installs it, runs one small script for the bridge, and then updates itself.
- **Build from source.** For anyone who edits Orca. One script bootstraps the pinned toolchain and installs everything.

## Prerequisites

| Flow                          | Needs                                                                                                             |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| both                          | MSW Agent desktop app installed, and signed in once (the app creates `%USERPROFILE%\.msw-agent-v2\msw-token.txt`) |
| both                          | `git`, access to the (private) source repo, and network access to GitHub and npm                                  |
| from source                   | Python 3, Visual Studio (or Build Tools) with **Desktop development with C++** (MSVC v143 + Windows 10/11 SDK)    |
| from source, `build:win` only | Rust (`rustup`), which compiles the native CLI launcher                                                           |

The setup scripts check these first and list everything that is missing before they change anything. They only check that the sign-in token exists; they never read or print it.

## Install the prebuilt Orca MSW

1. Install MSW Agent and sign in.
2. Download `orca-windows-setup.exe` from the newest release of the public releases repo, `github.com/nhatnam201104/suagent` (no login needed), and run it. The installer is **unsigned**, so SmartScreen shows "Windows protected your PC": choose **More info → Run anyway**. If Smart App Control blocks it, ask your administrator for an exception. Without a published release, a build run's `orca-msw-windows-installer` artifact (Actions → MSW Build and Publish) holds the same installer.
3. Clone the source repo and set up the bridge:

   ```bat
   git clone https://github.com/nhatnam201104/orca-custom.git
   cd orca-custom
   config\scripts\msw-agent\setup-bridge.cmd
   ```

   `setup-bridge.cmd` runs on MSW's own `node.exe`, so no pnpm install is needed. It checks MSW Agent and the sign-in, installs the bridge's one dependency (`@agentclientprotocol/sdk`, pure JavaScript) with MSW's bundled npm, writes the shim `%USERPROFILE%\.msw-orca\bin\msw-acp.cmd` pointing into this clone, then runs `msw-acp --version` and `msw-engine status`.

4. Open **Orca MSW** and choose **MSW Agent** in the chat agent picker.

Keep the clone where it is: the shim points into it. If you move or delete the clone, run `setup-bridge.cmd` again from the new location.

### Updating

- **Orca MSW:** automatic. It checks the releases repo, downloads the update in the background, and shows the usual "restart to update" prompt (the upstream updater UI, unchanged).
- **Bridge:** `git pull`, then `config\scripts\msw-agent\setup-bridge.cmd` (dependencies are reinstalled only when the lockfile version changed).
- **MSW Agent:** update it from its own app. The bridge reads MSW's install on every run.

### Does it conflict with an official Orca?

No: Orca MSW installs and runs beside an official Orca without touching it. The installer is built with `ORCA_MSW_BUILD=1` (`config/msw-build-identity.cjs`), the one switch behind everything below; the runtime side is a compile-time constant (`ORCA_MSW_BUILD`, read in `src/shared/app-lifecycle/identity/build-identity.ts`). With the switch off, nothing changes.

| Identity                                                              | Official Orca                 | Orca MSW                                                                      |
| --------------------------------------------------------------------- | ----------------------------- | ----------------------------------------------------------------------------- |
| App id / AUMID (toasts, taskbar)                                      | `com.stablyai.orca`           | `com.stablyai.orca.msw`                                                       |
| Product name, install folder, uninstall entry                         | Orca                          | Orca MSW                                                                      |
| Electron app name and user data                                       | `%APPDATA%\orca`              | `%APPDATA%\Orca MSW` (package name `orca-msw`, productName `Orca MSW`)        |
| Single-instance lock, runtime pipes, profiles, DBs, logs, Codex homes | under the official user data  | under `%APPDATA%\Orca MSW`                                                    |
| Relocated terminal-daemon host root                                   | `%LOCALAPPDATA%\Orca`         | `%LOCALAPPDATA%\Orca MSW` (code and NSIS hooks both follow `${APP_FILENAME}`) |
| Update staging                                                        | `%LOCALAPPDATA%\orca-updater` | `%LOCALAPPDATA%\orca-msw-updater`                                             |
| Update feed                                                           | `stablyai/orca`               | `nhatnam201104/suagent`                                                       |
| `orca://` links (sign-in and share links)                             | registered                    | **not registered**, so an official Orca keeps them                            |
| `orca` command on PATH (Settings, Command line)                       | available                     | **unavailable**; the option reports that Orca MSW registers no shell command  |

Other build differences: the SignPath `publisherName` is omitted and `verifyUpdateCodeSignature` is `false` (as for upstream's unsigned dev channels); no telemetry or diagnostics credentials are compiled in.

**Uninstalling Orca MSW leaves an official Orca alone.** Both builds ship `Orca.exe`, so the Orca MSW uninstaller never kills by image name: the running-app check is path-scoped to its own install folder, and the relocated daemon hosts are stopped by path under `%LOCALAPPDATA%\Orca MSW`. It also treats a registered official Orca as "another install" and keeps the shared agent-hook entries.

**What both apps still share (`~/.orca`), and why it is acceptable:**

- _Agent hook scripts_ (`~/.orca/agent-hooks`, `claude-theme-sync.json`, `keybindings.json`, `claude-agent-teams-bin`) and the managed-hook install lock. Whichever app installed last writes the scripts; both reach their own app through per-launch environment variables, so events are not mixed. The only risk is version skew between the two builds' scripts. Uninstalling the _official_ Orca (upstream's uninstaller) cannot see Orca MSW and may remove the shared hook entries; reopen Orca MSW to restore them.
- _Credential files_ (`~/.orca` Bitbucket, Google, Jira, Linear, API-key and bot-tool stores). Each file is sealed with the key in its own app's user data, so the other app cannot read it and shows the account as signed out; nothing is rewritten unless you save a credential in both apps, in which case the last save wins. Sign in separately in each app.
- _Host settings_ (`~/.orca/host-settings`) keyed per host, harmless.

Smaller trade-offs: a bundled `orca.exe` run by absolute path outside an Orca MSW terminal reads the official runtime unless `ORCA_USER_DATA_PATH` is set (terminals inside Orca MSW set it); the app executable keeps the name `Orca.exe` (the native CLI launcher and updater paths depend on it), so Task Manager lists both apps as Orca.

## Build from source

```bat
git clone https://github.com/nhatnam201104/orca-custom.git
cd orca-custom
config\scripts\msw-agent\setup.cmd
```

`setup.cmd` runs, in order:

1. **Prerequisite check** (see the table above).
2. **Toolchain bootstrap** (`bootstrap-toolchain.ps1`): downloads Node 24.22.3 (nodejs.org, verified against `SHASUMS256.txt`) and Bun 1.4.4 (oven-sh/bun release, verified against its `SHASUMS256.txt`), and installs pnpm 12.18.0 into that Node. Everything goes to `%LOCALAPPDATA%\orca-msw\toolchain` (override with `ORCA_MSW_TOOLCHAIN_DIR`); your system Node, Bun and pnpm are never touched. It writes `env.cmd`, `env.ps1` and `env.sh` there and is idempotent.
3. `pnpm install --frozen-lockfile` for the root and `mobile/`.
4. The same bridge steps as `setup-bridge.cmd`, plus the 57 bridge unit tests.

Then, in a shell with the toolchain on `PATH` (`call %LOCALAPPDATA%\orca-msw\toolchain\env.cmd`):

```bat
pnpm dev                 :: run Orca from source
pnpm run build:win       :: build the Windows installer into dist\
```

For the same installer the Actions workflow builds, set `ORCA_MSW_BUILD=1` first (and `ORCA_LOCAL_BUILD_VERSION` to a version from `msw-version.mjs`, see below). Run `config\scripts\msw-agent\setup.cmd -ForInstaller` to make the check require Rust as well. To refresh only the bridge, run `setup.cmd -SkipPnpmInstall`.

Update: `git pull`, then `setup.cmd` again.

## Update channel

```text
stablyai/orca ──(daily sync)──▶ orca-custom (private, source)
                                   │  MSW Build and Publish (windows-2022)
                                   ▼
                               suagent (public, assets only)
                                   │  latest.yml + installer
                                   ▼
                          installed Orca MSW (updater, no token)
```

### One-time setup

1. Create the **public** repo `nhatnam201104/suagent` (no source, just releases). The app reads it anonymously.
2. Create a fine-grained personal access token: resource owner `nhatnam201104`, **repository access: only `suagent`**, permission **Contents: Read and write**. Store it in `orca-custom` as the Actions secret `RELEASES_TOKEN` (Settings → Secrets and variables → Actions). Nothing else uses it.
3. Make `main` the default branch of `orca-custom` and enable Actions. Another fork can set the repository variable `MSW_RELEASES_REPO` (`owner/name`) instead of editing files.

Without `RELEASES_TOKEN`, everything still runs; builds just stop at the workflow artifact.

### How releases are produced

`.github/workflows/msw-build-publish.yml` builds the installer on `windows-2022` (same steps as upstream's `dev-channel-win-build.yml`, no upstream secrets). It runs on pushes to `main` and `feat/msw-agent`, by hand, and from the sync workflow. Pushes to `feat/msw-agent` and any run without the secret only upload the artifact. On `main` with `RELEASES_TOKEN` it creates a GitHub Release tagged `v<version>` in the releases repo with `orca-windows-setup.exe`, its `.blockmap` and `latest.yml`, which is exactly what electron-updater reads.

### Version scheme

electron-updater ignores prereleases and needs a strictly increasing semver, but an MSW-only rebuild of the same upstream release must still count as an update. The upstream patch number is multiplied by 100 and the last two digits are the MSW revision:

| Upstream                     | Orca MSW                                             |
| ---------------------------- | ---------------------------------------------------- |
| `v1.4.281`                   | `1.4.28100`                                          |
| `v1.4.281`, MSW-only rebuild | `1.4.28101`, then `1.4.28102`, ... up to `1.4.28199` |
| `v1.4.282`                   | `1.4.28200` (always above every `1.4.281xx`)         |

`config/scripts/msw-agent/updates/msw-version.mjs` implements it (`encode`, `decode`, and `next`, which picks the next free revision from the tags already in the releases repo); the workflow calls `next` and passes the result as `ORCA_LOCAL_BUILD_VERSION`. The upstream release a build is based on is recorded in `config/scripts/msw-agent/updates/upstream-base-tag.txt`. Only stable `vX.Y.Z` tags are ever a base.

### Upstream sync

`main` is "the newest upstream stable release plus the MSW commits"; upstream itself is never pushed to `main`. `.github/workflows/msw-sync-upstream.yml` runs daily and on demand:

1. Find the newest stable `stablyai/orca` tag. If it is not newer than `upstream-base-tag.txt`, stop.
2. Merge that tag into a fresh branch `sync/<tag>` (a merge, not a rebase, so `main` is never force-pushed) and record the tag in `upstream-base-tag.txt`.
3. Run the checks on Windows: bridge unit tests, `pnpm typecheck`, and the targeted vitest suites for the MSW, ACP, updater and bot code.
4. On success, fast-forward `main` to the sync branch and call the build-and-publish workflow, which releases the new version. With the `dry_run` input, stop after step 3.

**This fork owns `.github/workflows`.** The default `GITHUB_TOKEN` cannot push changes to workflow files, so the merge keeps that directory exactly as `main` has it and upstream workflow changes are deliberately not taken. Upstream's own workflows (CI, release, signing) therefore never run here unless you copy them in.

**A conflict or a failed check never publishes.** `main` stays untouched and the workflow opens a GitHub Issue labelled `msw-sync` ("MSW sync to upstream <tag> failed") with the run link and what to do: merge the tag into `main` locally, resolve, keep `.github/workflows`, set `upstream-base-tag.txt`, run the checks, and push. One issue is opened per tag; the next scheduled run retries.

## How the pieces fit

```text
Orca MSW ──ACP over stdio──▶ msw-acp (%USERPROFILE%\.msw-orca\bin\msw-acp.cmd shim)
                               └─▶ MSW engine on 127.0.0.1:28080 (shared with the MSW Agent app)
```

- Bridge package: `config/scripts/msw-agent/bridge/` (see its `README.md` and `docs/CONTRACT.md`). It is a standalone npm package, not a pnpm workspace member, because the run-only flow must work with no `pnpm install`. Its tests are named `*.node-test.mjs` so Orca's vitest run does not collect them.
- Orca side: `src/main/msw/`.
- Scripts: `config/scripts/msw-agent/` (`setup-bridge.cmd`, `setup.cmd`, `bootstrap-toolchain.cmd`, `updates/`).
- Build identity: `config/msw-build-identity.cjs`.
- Workflows: `.github/workflows/msw-build-publish.yml` and `msw-sync-upstream.yml`.

## Troubleshooting

| Symptom                                                               | Fix                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MSW Agent is not installed`                                          | Install the MSW Agent desktop app. For a non-default location set `MSW_AGENT_RESOURCES` to its `resources` folder.                                                                                                                          |
| `Not signed in to MSW Agent`                                          | Open MSW Agent, sign in, run the setup again.                                                                                                                                                                                               |
| "msw-acp not found" in Orca                                           | Run `setup-bridge.cmd` again; check `%USERPROFILE%\.msw-orca\bin\msw-acp.cmd` exists and points at your clone. A previous shim is kept as `msw-acp.cmd.bak`.                                                                                |
| Orca says the engine is not running / chat hangs on the first message | Run `config\scripts\msw-agent\bridge\bin\msw-engine.cmd status`, then `start`, and read `msw-engine logs 50`. The engine uses ports 28080, 28000 and 28001; make sure nothing else holds them.                                              |
| First message fails with "The operation was aborted due to timeout"   | The chat's workspace is too large. MSW's agent server scans the workspace when a conversation starts, and a home directory (`C:\Users\<you>`) can hang it. Start MSW Agent chats in a project folder, then run `msw-engine stop` and retry. |
| `npm ci` fails                                                        | Check proxy and network settings for `registry.npmjs.org`, then rerun `setup-bridge.cmd`.                                                                                                                                                   |
| Checksum mismatch during bootstrap                                    | The download was altered or truncated; nothing is installed. Retry on another network.                                                                                                                                                      |
| `Missing prerequisites` from `setup.cmd`                              | Install the listed items; nothing was changed.                                                                                                                                                                                              |
| Installer blocked by SmartScreen                                      | The installer is unsigned: **More info → Run anyway**.                                                                                                                                                                                      |
| No update offered                                                     | The updater only sees a release in `suagent` whose version is higher; check that repo's newest release and its `latest.yml`.                                                                                                                |
| A sync issue is open                                                  | See "Upstream sync" above; nothing was published.                                                                                                                                                                                           |

## Known limits

- **The model switch is global.** Changing the model in Orca changes it for MSW itself (the same setting the MSW app uses).
- **The engine stops when Orca restarts.** The headless engine the bridge starts does not survive an Orca restart; the next chat starts it again. If the MSW app already runs the engine, the bridge shares that one instead.
- **Bots are held back.** MSW Agent cannot be chosen for bots yet (`BOT_HELD_BACK_AGENTS`); chat only.
- **Chat only.** There is no terminal (TUI) mode for MSW Agent.
- **The shim points at one clone.** Moving the clone needs another `setup-bridge.cmd`.
- **Unsigned installer.** Windows warns on first install, and updates are not signature-checked beyond the HTTPS download and the blockmap/hash in `latest.yml`.
