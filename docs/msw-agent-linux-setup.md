# MSW Agent in Orca on Ubuntu Linux

Orca can chat with the [MSW Agent](https://msoftware.net) desktop app's engine through an ACP bridge (`msw-acp`). This page covers **Ubuntu 22.04 and 24.04 on x64 (amd64)**. The Windows equivalent is `docs/msw-agent-windows-setup.md`.

> **Status:** written against the 2.0.50 MSW Agent `.deb` layout and checked with unit tests only. It has not been run on a Linux machine yet, and the 2.0.63 Linux package layout has not been inspected. Where this page says "unverified", expect to adjust.

## What you install

| Piece                      | What it is                                                                                           | How                                                    |
| -------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| MSW Agent **2.0.63+**      | The MSW desktop app. It owns the engine, Python (via `uv`) and your sign-in                           | `sudo apt install ./msw-agent_amd64.deb`               |
| Orca MSW                   | Orca with the MSW Agent chat                                                                         | AppImage or `.deb` from the releases page (see below)  |
| The bridge (`msw-acp`)     | Lets Orca talk to the MSW engine. A small Node.js program, installed by `install-linux.sh`           | `install-linux.sh`                                     |

## Install

1. **Install MSW Agent 2.0.63 or newer for Linux.**

   ```sh
   sudo apt install ./msw-agent_amd64.deb
   ```

   It installs to `/opt/MSW Agent/` and links `/usr/bin/msw-agent`. `apt` also pulls its dependencies (`libgtk-3-0 libnotify4 libnss3 libxss1 libxtst6 xdg-utils libatspi2.0-0 libuuid1 libsecret-1-0`; on Ubuntu 24.04 two of them have a `t64` suffix, which `apt` resolves by itself). MSW Agent older than 2.0.63 still works with the bridge but prints a warning.

2. **Install Orca MSW** from <https://github.com/nhatnam201104/suagent/releases/latest>. Pick one:

   - **AppImage** (`<TODO: Orca MSW AppImage asset name>`; self-updating):

     ```sh
     chmod +x <TODO: Orca MSW AppImage asset name>
     ./<TODO: Orca MSW AppImage asset name>
     ```

     An AppImage needs FUSE 2: `sudo apt install libfuse2` on Ubuntu 22.04, `sudo apt install libfuse2t64` on 24.04. Without FUSE, run it extracted instead: `./<TODO: Orca MSW AppImage asset name> --appimage-extract-and-run`.

   - **`.deb`** (`<TODO: Orca MSW .deb asset name>`, package `<TODO: Orca MSW .deb package name>`; does **not** update itself, install each new release by hand):

     ```sh
     sudo apt install ./<TODO: Orca MSW .deb asset name>
     ```

   Ubuntu 24.04 blocks the AppImage's sandbox by default; if it does not start, read [Ubuntu 24.04: AppArmor and the sandbox](#ubuntu-2404-apparmor-and-the-sandbox).

3. **Set up the bridge.** Run the helper that ships with the Orca MSW package, or from a clone of the source repo:

   ```sh
   sh install-linux.sh          # TODO: path of install-linux.sh inside the Orca MSW package
   # or, from a clone of the source repo:
   sh config/scripts/msw-agent/setup.sh
   ```

   Both do the same checks and steps (`setup.sh` also runs the bridge unit tests). They never run `sudo`; when a system package is missing they print the exact `sudo apt install ...` line. They:

   1. check you are on Ubuntu/Debian x64;
   2. check the MSW Agent runtime packages above (plus `libfuse2` with `--appimage`);
   3. find Node.js: the one bundled with MSW Agent (`/opt/MSW Agent/resources/node/bin/node`, or `$MSW_AGENT_RESOURCES/node/bin/node`), else `node` 20.11 or newer on `PATH`;
   4. find the MSW Agent install, and if it is missing list every path tried and the files it must contain;
   5. check that `github.com` is reachable (the first start downloads Python from there, see [First run](#first-run-python-download));
   6. install the bridge's one dependency with `npm ci` (skipped when already installed), write the shim, then run `msw-acp --version` and `msw-engine status`.

   Options: `--prewarm` starts the engine once now so the Python download happens here; `--offline` skips the network check; `--appimage` also checks `libfuse2`; `--bridge-dir DIR` points at the bridge folder. Running it again is safe.

4. **Sign in to MSW once.** Start MSW Agent (`msw-agent` or the application menu), sign in, and leave it. The sign-in is stored in `~/.msw-agent-v2/msw-token.txt`. (`msw-acp login` opens MSW Agent for you when a display is available.)

5. **Open Orca MSW** and choose **MSW Agent** in the chat agent picker.

The shim is `~/.msw-orca/bin/msw-acp` (and `msw-engine`), a small `sh` script with absolute paths to Node.js and the bridge. Orca adds `~/.msw-orca/bin` to its search path itself, so you do not need to edit `PATH`. To use the commands in a terminal: `export PATH="$HOME/.msw-orca/bin:$PATH"`.

Keep the bridge folder where it was when you ran the helper: the shim points into it. If you move it, run the helper again.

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
- **The Orca MSW `.deb`** is the recommended install on 24.04. It `<TODO: confirm the .deb installs an AppArmor profile for Orca MSW (electron-builder ships one in resources/apparmor-profile); remove this line if it does not>`.
- **The Orca MSW AppImage** has no profile. The supported remedy is the one Ubuntu documents: give *this one app* an AppArmor profile that allows user namespaces. Replace `/home/you/Apps/<TODO: Orca MSW AppImage asset name>` with the real path, save as `/etc/apparmor.d/orca-msw`, then load it:

  ```text
  abi <abi/4.0>,
  include <tunables/global>

  profile orca-msw /home/you/Apps/<TODO: Orca MSW AppImage asset name> flags=(unconfined) {
    userns,

    include if exists <local/orca-msw>
  }
  ```

  ```sh
  sudo apparmor_parser -r /etc/apparmor.d/orca-msw
  ```

  Unverified here: the profile syntax follows Ubuntu's published pattern for unprofiled Electron apps; check it against your 24.04 point release.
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

| Problem                                                | What to do                                                                                                                                                                                                           |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "MSW Agent is not installed (looked in: ...)"          | Install MSW Agent, or set `MSW_AGENT_RESOURCES=/path/to/resources` (the folder that contains `app/`, `bin/`, `node/`). The error lists every path tried                                                              |
| "install ... is incomplete or incompatible"            | The package is not the layout the bridge expects (unverified for 2.0.63). The error names the missing file; send it with `ls "/opt/MSW Agent/resources"`                                                             |
| "Authentication required: sign in to MSW Agent first"  | Start `msw-agent`, sign in, retry                                                                                                                                                                                    |
| First chat seems stuck                                 | Probably the Python download: `msw-engine logs 50`, or `tail -f ~/.msw-agent-v2/logs/msw-orca-supervisor.log`. Raise `MSW_ENGINE_READY_TIMEOUT_SEC` on a slow link                                                    |
| "MSW engine did not become ready within N s"           | Same log. If it shows a network error, fix the proxy/mirror settings above and run `msw-engine start`                                                                                                                |
| Port 28080 is in use                                   | `msw-engine status` lists `hubOwnerPids`; `ss -ltnp 'sport = :28080'` shows the program. If it is an MSW engine from the desktop app, the bridge simply shares it. If it is something else, stop that program      |
| A stuck or half-started MSW engine                     | `msw-engine stop` (an engine the bridge started) or `msw-engine stop --force` (also one started by MSW Agent or an IDE). Only processes whose command line is an MSW engine piece are touched                        |
| `msw-acp` is not found in a terminal                   | Add `~/.msw-orca/bin` to `PATH` (see above). Orca itself does not need this                                                                                                                                          |
| "no usable Node.js found"                              | Install MSW Agent (it bundles Node.js) or Node.js 20.11+                                                                                                                                                             |
| `msw-acp login` says there is no display               | Sign in from a desktop session (`msw-agent`); over SSH there is nothing to open                                                                                                                                      |

Logs:

- engine supervisor: `~/.msw-agent-v2/logs/msw-orca-supervisor.log` (`msw-engine logs [N]` prints the tail);
- per-service logs next to it: `~/.msw-agent-v2/logs/desktop-*.log`;
- the bridge itself writes to stderr; Orca keeps that in its own log.

Environment variables the bridge reads: `MSW_AGENT_RESOURCES` (install location), `MSW_ENGINE_READY_TIMEOUT_SEC` (readiness wait), `MSW_BRIDGE_DIR` (for `install-linux.sh`), `MSW_PYTHON_RUNTIME` (MSW's own override for the Python runtime folder; the bridge passes it through unchanged).

## Update

- **MSW Agent:** install the new `.deb` with `sudo apt install ./msw-agent_amd64.deb`. The engine keeps running the old code until it restarts: `msw-engine stop`, then use Orca again.
- **Orca MSW AppImage:** updates itself from the releases page. **`.deb`:** download the new file and `sudo apt install ./<file>.deb`.
- After moving or re-cloning the bridge, run `install-linux.sh` again.

## Uninstall

```sh
msw-engine stop                       # stop the engine the bridge started
rm -rf ~/.msw-orca                    # the shim folder (msw-acp, msw-engine)
```

Then remove Orca MSW: delete the AppImage file, or `sudo apt remove <TODO: Orca MSW .deb package name>` for the `.deb`. If you added the AppArmor profile: `sudo apparmor_parser -R /etc/apparmor.d/orca-msw && sudo rm /etc/apparmor.d/orca-msw` (unload it first, while the file still exists).

MSW Agent itself is separate: `sudo apt remove msw-agent` removes it. `~/.msw-agent-v2` holds MSW's own state and your sign-in and is shared with MSW Agent; delete it only if you are removing MSW Agent too. The Python that `uv` downloaded lives in `uv`'s cache (`~/.local/share/uv/python` by default; unverified for MSW's bundled `uv`).

## Not verified yet

- Everything on a real Linux machine: the bridge, the setup scripts and the launchers are exercised by unit tests and by running the `sh` scripts under Git Bash on Windows.
- The MSW Agent **2.0.63** Linux layout. The code reads `resources/app/scripts/dev-with-automation.mjs`, `resources/app/scripts/msw-gateway.mjs`, `resources/app/lib/engine-ports.mjs`, `resources/node/bin/node`, `resources/bin/` and an optional `resources/python-runtime/manifest.json`, as seen in 2.0.50.
- That MSW's `isMswEngineCommand` matches the `uv`-installed `agent-server` process on Linux (it is written to), so `msw-engine stop` frees ports 28000/28001.
- How `uv` caches Python and whether the first download needs more than GitHub access.
