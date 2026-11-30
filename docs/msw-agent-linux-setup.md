# MSW Agent in Orca on Ubuntu Linux

Orca can chat with the [MSW Agent](https://msoftware.net) desktop app's engine through an ACP bridge (`msw-acp`). This page covers **Ubuntu 22.04 and 24.04 on x64 (amd64)**. The Windows equivalent is `docs/msw-agent-windows-setup.md`.

> **Status:** the Linux AppImage and `.deb` packages are built and verified in GitHub Actions on Ubuntu 24.04 (with Ubuntu 20.04 / glibc 2.31 native helpers), and the bridge is checked with unit tests on Linux and Windows. End-to-end GUI startup and the MSW Agent 2.0.63 Linux package layout have not been run on a real Ubuntu desktop yet; where this page says "unverified", expect to adjust.

## What you install

| Piece                  | What it is                                                                                  | How                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| MSW Agent **2.0.63+**  | The MSW desktop app. It owns the engine, Python (via `uv`) and your sign-in                 | `sudo apt install ./msw-agent_amd64.deb`                                              |
| Orca MSW               | Orca with the MSW Agent chat and the bundled bridge (`install-linux.sh` + `bridge/`)        | `orca-msw-linux.AppImage` or `orca-msw_<version>_amd64.deb` from the releases page    |
| The bridge (`msw-acp`) | Lets Orca talk to the MSW engine. Bundled inside Orca MSW; configured by `install-linux.sh` | `install-linux.sh` (from the installed `.deb` or extracted AppImage; no clone needed) |

## Install

1. **Install MSW Agent 2.0.63 or newer for Linux.**

   ```sh
   sudo apt install ./msw-agent_amd64.deb
   ```

   It installs to `/opt/MSW Agent/` and links `/usr/bin/msw-agent`. `apt` also pulls its dependencies (`libgtk-3-0 libnotify4 libnss3 libxss1 libxtst6 xdg-utils libatspi2.0-0 libuuid1 libsecret-1-0`; on Ubuntu 24.04 two of them have a `t64` suffix, which `apt` resolves by itself). MSW Agent older than 2.0.63 still works with the bridge but prints a warning.

2. **Install Orca MSW** from <https://github.com/nhatnam201104/suagent/releases/latest> (or, without a published release, from the `orca-msw-linux-installer` artifact of the **MSW Build and Publish** workflow). Pick one:

   - **AppImage** (`orca-msw-linux.AppImage`; self-updating via `latest-linux.yml` from `nhatnam201104/suagent`):

     ```sh
     chmod +x orca-msw-linux.AppImage
     ./orca-msw-linux.AppImage
     ```

     An AppImage needs FUSE (`sudo apt install libfuse2` on Ubuntu 22.04, `sudo apt install libfuse2t64` or `fuse3` on 24.04). Without FUSE, run it extracted instead: `./orca-msw-linux.AppImage --appimage-extract-and-run`.

   - **`.deb`** (`orca-msw_<version>_amd64.deb`, package `orca-msw`; does **not** self-update, install each new release by hand):

     ```sh
     sudo apt install ./orca-msw_<version>_amd64.deb
     ```

     It installs to `/opt/Orca MSW/` with executable `/opt/Orca MSW/orca-msw` and desktop entry `/usr/share/applications/orca-msw.desktop` (`Name=Orca MSW`).

   Ubuntu 24.04 blocks the AppImage's sandbox by default; if it does not start, read [Ubuntu 24.04: AppArmor and the sandbox](#ubuntu-2404-apparmor-and-the-sandbox).

3. **Set up the bridge.** Orca MSW ships `install-linux.sh` and `bridge/` (with `@agentclientprotocol/sdk` preinstalled) inside the package, so no source repo clone is needed:

   - **If you installed the `.deb`:** `install-linux.sh` is at `/opt/Orca MSW/resources/msw-agent/install-linux.sh` with its sibling bridge at `/opt/Orca MSW/resources/msw-agent/bridge/`. Run it directly (no `sudo` needed; dependencies are preinstalled):

     ```sh
     sh "/opt/Orca MSW/resources/msw-agent/install-linux.sh"
     ```

   - **If you use the AppImage:** extract `resources/msw-agent` once into a permanent directory (do not point the shim at a temporary `/tmp/.mount_*` AppImage mount), then run it:

     ```sh
     mkdir -p ~/.local/share/orca-msw
     (cd ~/.local/share/orca-msw && /path/to/orca-msw-linux.AppImage --appimage-extract 'resources/msw-agent')
     sh ~/.local/share/orca-msw/squashfs-root/resources/msw-agent/install-linux.sh --appimage
     ```

     Inside the extracted tree, the files live at `squashfs-root/resources/msw-agent/install-linux.sh` and `squashfs-root/resources/msw-agent/bridge/`.

   - **Or, from a clone of the source repo:**

     ```sh
     sh config/scripts/msw-agent/setup.sh
     ```

   Both `install-linux.sh` and `setup.sh` do the same checks and steps (`setup.sh` also runs the bridge unit tests). They never run `sudo`; when a system package is missing they print the exact `sudo apt install ...` line. They:

   1. check you are on Ubuntu/Debian x64;
   2. check the MSW Agent runtime packages above (plus `libfuse2` with `--appimage`);
   3. find Node.js: the one bundled with MSW Agent (`/opt/MSW Agent/resources/node/bin/node`, or `$MSW_AGENT_RESOURCES/node/bin/node`), else `node` 20.11 or newer on `PATH`;
   4. find the MSW Agent install, and if it is missing list every path tried and the files it must contain;
   5. check that `github.com` is reachable (the first start downloads Python from there, see [First run](#first-run-python-download));
   6. install the bridge's one dependency with `npm ci` (skipped when already installed, as in the packaged build), write the shim, then run `msw-acp --version` and `msw-engine status`.

   Options: `--prewarm` starts the engine once now so the Python download happens here; `--offline` skips the network check; `--appimage` also checks `libfuse2`; `--bridge-dir DIR` points at the bridge folder. Running it again is safe.

4. **Sign in to MSW once.** Start MSW Agent (`msw-agent` or the application menu), sign in, and leave it. The sign-in is stored in `~/.msw-agent-v2/msw-token.txt`. (`msw-acp login` opens MSW Agent for you when a display is available.)

5. **Open Orca MSW** (from the application menu **Orca MSW**, `/opt/Orca MSW/orca-msw`, or `./orca-msw-linux.AppImage`) and choose **MSW Agent** in the chat agent picker.

The shim is `~/.msw-orca/bin/msw-acp` (and `msw-engine`), a small `sh` script with absolute paths to Node.js and the bridge. Orca adds `~/.msw-orca/bin` to its search path itself, so you do not need to edit `PATH`. To use the commands in a terminal: `export PATH="$HOME/.msw-orca/bin:$PATH"`.

Keep the bridge folder where it was when you ran the helper: the shim points into it. If you move it (or extract a newer AppImage to a new folder), run the helper again.

## Does it conflict with an official Orca?

No: Orca MSW is built with `ORCA_MSW_BUILD=1` (`config/msw-build-identity.cjs`) and coexists beside an official Orca (and GNOME's screen reader) without overwriting it.

| Identity               | Official Orca (Linux)                        | Orca MSW (Linux)                                       |
| ---------------------- | -------------------------------------------- | ------------------------------------------------------ |
| App id                 | `com.stablyai.orca`                          | `com.stablyai.orca.msw`                                |
| Product name           | `Orca`                                       | `Orca MSW`                                             |
| `.deb` package name    | `orca-ide`                                   | `orca-msw`                                             |
| `.deb` install dir     | `/opt/Orca/`                                 | `/opt/Orca MSW/`                                       |
| Executable             | `orca-ide` (`/opt/Orca/orca-ide`)            | `orca-msw` (`/opt/Orca MSW/orca-msw`)                  |
| Desktop entry          | `/usr/share/applications/orca-ide.desktop`   | `/usr/share/applications/orca-msw.desktop`             |
| `StartupWMClass`       | `orca`                                       | `orca-msw`                                             |
| User data              | `~/.config/orca`                             | `~/.config/Orca MSW`                                   |
| Updater cache          | `~/.cache/orca-updater`                      | `~/.cache/orca-msw-updater`                            |
| AppImage extract cache | `~/.cache/orca/appimage`                     | `~/.cache/orca-msw/appimage`                           |
| Update feed            | `stablyai/orca`                              | `nhatnam201104/suagent` (`latest-linux.yml`, AppImage) |
| `orca://` URI scheme   | registered in `.desktop`                     | **not registered**                                     |
| `/usr/bin/*` CLI shim  | `/usr/bin/orca-ide` (and `~/.local/bin/...`) | **none** (registers no `/usr/bin/orca*` or PATH shim)  |

## First run: Python download

The Linux MSW Agent package has no bundled Python (`resources/python-runtime/` is absent). The engine then runs Python through MSW's bundled `uv`, which **downloads Python 3.12 on the first start**. That needs network access to GitHub and can take several minutes.

- The first chat in Orca waits for it. The bridge allows **20 minutes** on Linux (10 on Windows) and reports progress every 30 seconds in the bridge log. Change the limit with `MSW_ENGINE_READY_TIMEOUT_SEC` (seconds).
- To pay the wait once and up front, run `install-linux.sh --prewarm`, or `msw-engine start`.
- Behind a proxy, set `HTTPS_PROXY` before starting; `UV_PYTHON_INSTALL_MIRROR` points `uv` at a mirror of the Python builds. The engine inherits the environment of whoever starts it, so set these in the shell that runs `msw-engine start`.
- Later starts reuse the downloaded Python and are fast.

If a future MSW Agent package ships `resources/python-runtime/manifest.json`, the bridge uses it automatically.

## Ubuntu 24.04: AppArmor and the sandbox

Ubuntu 24.04 restricts unprivileged user namespaces with AppArmor (`kernel.apparmor_restrict_unprivileged_userns=1`). Electron's Chromium sandbox needs them, so an Electron app that has no AppArmor profile can exit at start with a message such as `The SUID sandbox helper binary was found, but is not configured correctly` or `No usable sandbox!`. Symptoms: the AppImage prints that and quits; nothing opens.

- **MSW Agent itself is not affected**: its launcher (`/opt/MSW Agent/msw-agent`) starts the app with `--no-sandbox`.
- **The Orca MSW `.deb` (recommended on Ubuntu 24.04)** ships an AppArmor profile at `/opt/Orca MSW/resources/apparmor-profile` (`profile "orca-msw" "/opt/Orca MSW/orca-msw" flags=(unconfined) { userns, ... }`) without ever passing `--no-sandbox`. Its `postinst` script installs and loads `/etc/apparmor.d/orca-msw` on Ubuntu 24.04+ (and skips cleanly on Ubuntu 22.04 where `abi/4.0` is unsupported and unnecessary); its `postrm` script unloads and deletes `/etc/apparmor.d/orca-msw` when the package is removed or purged.
- **The Orca MSW AppImage** cannot install a system AppArmor profile because it runs unprivileged. The supported remedy is the one Ubuntu documents: give _this one app_ an AppArmor profile that allows user namespaces. Replace `/home/you/Apps/orca-msw-linux.AppImage` with the real path, save as `/etc/apparmor.d/orca-msw-appimage` (distinct from the `.deb`'s `/etc/apparmor.d/orca-msw`), then load it:

  ```text
  abi <abi/4.0>,
  include <tunables/global>

  profile orca-msw-appimage "/home/you/Apps/orca-msw-linux.AppImage" flags=(unconfined) {
    userns,

    include if exists <local/orca-msw-appimage>
  }
  ```

  ```sh
  sudo apparmor_parser -r /etc/apparmor.d/orca-msw-appimage
  ```

  Unverified on a live Ubuntu 24.04 desktop: the profile syntax follows Ubuntu's published pattern for unprofiled Electron apps; check it against your 24.04 point release.

- **Fallbacks, less safe:** run the AppImage with `--no-sandbox` (turns the browser sandbox off for that run), or relax the restriction for the whole machine with `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0` (not persistent; weakens every app, so avoid it on shared machines).

Ubuntu 22.04 does not have this restriction.

## Troubleshooting

`msw-engine status` is the first thing to run. It prints JSON:

- `mswVersion` and `warnings`: for example an MSW Agent older than 2.0.63;
- `pythonRuntime`: a path when Python is bundled, or `uv (downloads Python on the first start)`;
- `engine`: `healthy`, `starting`, `down`, `auth-failed` or `unhealthy`;
- `loggedIn`: whether `~/.msw-agent-v2/msw-token.txt` exists;
- `managedByOrcaBridge`, `supervisor`, `hubOwnerPids`: who runs the engine;
- `log`: the engine log file.

| Problem                                               | What to do                                                                                                                                                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "MSW Agent is not installed (looked in: ...)"         | Install MSW Agent, or set `MSW_AGENT_RESOURCES=/path/to/resources` (the folder that contains `app/`, `bin/`, `node/`). The error lists every path tried                                                       |
| "install ... is incomplete or incompatible"           | The package is not the layout the bridge expects (unverified for 2.0.63). The error names the missing file; send it with `ls "/opt/MSW Agent/resources"`                                                      |
| "Authentication required: sign in to MSW Agent first" | Start `msw-agent`, sign in, retry                                                                                                                                                                             |
| First chat seems stuck                                | Probably the Python download: `msw-engine logs 50`, or `tail -f ~/.msw-agent-v2/logs/msw-orca-supervisor.log`. Raise `MSW_ENGINE_READY_TIMEOUT_SEC` on a slow link                                            |
| "MSW engine did not become ready within N s"          | Same log. If it shows a network error, fix the proxy/mirror settings above and run `msw-engine start`                                                                                                         |
| Port 28080 is in use                                  | `msw-engine status` lists `hubOwnerPids`; `ss -ltnp 'sport = :28080'` shows the program. If it is an MSW engine from the desktop app, the bridge simply shares it. If it is something else, stop that program |
| A stuck or half-started MSW engine                    | `msw-engine stop` (an engine the bridge started) or `msw-engine stop --force` (also one started by MSW Agent or an IDE). Only processes whose command line is an MSW engine piece are touched                 |
| `msw-acp` is not found in a terminal                  | Add `~/.msw-orca/bin` to `PATH` (see above). Orca itself does not need this                                                                                                                                   |
| "no usable Node.js found"                             | Install MSW Agent (it bundles Node.js) or Node.js 20.11+                                                                                                                                                      |
| `msw-acp login` says there is no display              | Sign in from a desktop session (`msw-agent`); over SSH there is nothing to open                                                                                                                               |

Logs:

- engine supervisor: `~/.msw-agent-v2/logs/msw-orca-supervisor.log` (`msw-engine logs [N]` prints the tail);
- per-service logs next to it: `~/.msw-agent-v2/logs/desktop-*.log`;
- the bridge itself writes to stderr; Orca keeps that in its own log.

Environment variables the bridge reads: `MSW_AGENT_RESOURCES` (install location), `MSW_ENGINE_READY_TIMEOUT_SEC` (readiness wait), `MSW_BRIDGE_DIR` (for `install-linux.sh`), `MSW_PYTHON_RUNTIME` (MSW's own override for the Python runtime folder; the bridge passes it through unchanged).

## Update

- **MSW Agent:** install the new `.deb` with `sudo apt install ./msw-agent_amd64.deb`. The engine keeps running the old code until it restarts: `msw-engine stop`, then use Orca again.
- **Orca MSW AppImage:** updates itself from `https://github.com/nhatnam201104/suagent` via `latest-linux.yml`. If a release also updates the bridge, re-extract `resources/msw-agent` and re-run `install-linux.sh --appimage`.
- **Orca MSW `.deb`:** does not self-update; download the new `orca-msw_<version>_amd64.deb` and run `sudo apt install ./orca-msw_<version>_amd64.deb`. The shim already points into `/opt/Orca MSW/resources/msw-agent/bridge/`, so it picks up bridge updates automatically.
- After moving or re-cloning the bridge, run `install-linux.sh` again.

## Uninstall

```sh
msw-engine stop                       # stop the engine the bridge started
rm -rf ~/.msw-orca                    # the shim folder (msw-acp, msw-engine)
```

Then remove Orca MSW:

- **`.deb`:** `sudo apt remove orca-msw` (this also unloads and deletes `/etc/apparmor.d/orca-msw` via `postrm`).
- **AppImage:** delete `orca-msw-linux.AppImage` and `~/.local/share/orca-msw` (if extracted). If you added a manual AppArmor profile: `sudo apparmor_parser -R /etc/apparmor.d/orca-msw-appimage && sudo rm /etc/apparmor.d/orca-msw-appimage` (unload it first, while the file still exists).

MSW Agent itself is separate: `sudo apt remove msw-agent` removes it. `~/.msw-agent-v2` holds MSW's own state and your sign-in and is shared with MSW Agent; delete it only if you are removing MSW Agent too. The Python that `uv` downloaded lives in `uv`'s cache (`~/.local/share/uv/python` by default; unverified for MSW's bundled `uv`).

## Not verified yet

- Launching the Orca MSW AppImage or `.deb` GUI on a real Ubuntu 22.04/24.04 desktop (including live AppArmor profile enforcement on Ubuntu 24.04 and live AppImage self-update against `suagent`).
- Installing and running `orca-msw_<version>_amd64.deb` via `apt` on a live Ubuntu host (`postinst`/`postrm` execution with `apparmor_parser`).
- The MSW Agent **2.0.63** Linux layout. The code reads `resources/app/scripts/dev-with-automation.mjs`, `resources/app/scripts/msw-gateway.mjs`, `resources/app/lib/engine-ports.mjs`, `resources/node/bin/node`, `resources/bin/` and an optional `resources/python-runtime/manifest.json`, as seen in 2.0.50.
- That MSW's `isMswEngineCommand` matches the `uv`-installed `agent-server` process on Linux (it is written to), so `msw-engine stop` frees ports 28000/28001.
- How `uv` caches Python and whether the first download needs more than GitHub access.
