import { createRequire } from 'node:module'
import { resolveBuildSourceCommit } from '../scripts/build-identity/build-source-commit.mjs'

const requireFromHere = createRequire(import.meta.url)

// Official CI alone injects ORCA_BUILD_IDENTITY (stable|rc) and ORCA_POSTHOG_WRITE_KEY secrets; other builds substitute literal null.
// Compile-time substitution gates telemetry at module load without runtime env fallback; declarations live in src/types/build-constants.d.ts.
export const orcaBuildIdentity = process.env.ORCA_BUILD_IDENTITY
const ORCA_BUILD_IDENTITY_LITERAL =
  orcaBuildIdentity === 'stable' || orcaBuildIdentity === 'rc'
    ? JSON.stringify(orcaBuildIdentity)
    : 'null'

// The self-managed MSW build (ORCA_MSW_BUILD=1) follows its own releases repo instead of stablyai/orca;
// every other build substitutes null. See config/msw-build-identity.cjs.
const {
  mswUpdateRepo,
  isMswBuild
}: { mswUpdateRepo: () => string | null; isMswBuild: () => boolean } = requireFromHere(
  '../msw-build-identity.cjs'
)
const ORCA_UPDATE_REPO_LITERAL = JSON.stringify(mswUpdateRepo())
// Runtime identity (app name, AUMID, per-user folders, orca:// and CLI registration) of the MSW build.
const ORCA_MSW_BUILD_LITERAL = JSON.stringify(isMswBuild())

const orcaPostHogWriteKey = process.env.ORCA_POSTHOG_WRITE_KEY
const ORCA_POSTHOG_WRITE_KEY_LITERAL =
  typeof orcaPostHogWriteKey === 'string' && orcaPostHogWriteKey.length > 0
    ? JSON.stringify(orcaPostHogWriteKey)
    : 'null'
const orcaDiagnosticsTokenUrl = process.env.ORCA_DIAGNOSTICS_TOKEN_URL
const ORCA_DIAGNOSTICS_TOKEN_URL_LITERAL =
  typeof orcaDiagnosticsTokenUrl === 'string' && orcaDiagnosticsTokenUrl.length > 0
    ? JSON.stringify(orcaDiagnosticsTokenUrl)
    : 'null'

const { darkBuildDefines }: { darkBuildDefines: () => Record<string, string> } = requireFromHere(
  '../dark-build-switches.cjs'
)
const DARK_BUILD_DEFINES = darkBuildDefines()

// Pin official skill installs to the bundled commit on every channel; main installs, renderer prints the command.
const ORCA_BUILD_COMMIT_LITERAL = JSON.stringify(resolveBuildSourceCommit())

export const MAIN_BUILD_DEFINES: Record<string, string> = {
  ORCA_BUILD_IDENTITY: ORCA_BUILD_IDENTITY_LITERAL,
  ORCA_UPDATE_REPO: ORCA_UPDATE_REPO_LITERAL,
  ORCA_MSW_BUILD: ORCA_MSW_BUILD_LITERAL,
  ORCA_POSTHOG_WRITE_KEY: ORCA_POSTHOG_WRITE_KEY_LITERAL,
  ORCA_DIAGNOSTICS_TOKEN_URL: ORCA_DIAGNOSTICS_TOKEN_URL_LITERAL,
  ORCA_BUILD_COMMIT: ORCA_BUILD_COMMIT_LITERAL,
  ...DARK_BUILD_DEFINES
}

export const PRELOAD_BUILD_DEFINES: Record<string, string> = DARK_BUILD_DEFINES

export const RENDERER_BUILD_DEFINES: Record<string, string> = {
  ORCA_BUILD_COMMIT: ORCA_BUILD_COMMIT_LITERAL,
  ORCA_UPDATE_REPO: ORCA_UPDATE_REPO_LITERAL,
  ORCA_MSW_BUILD: ORCA_MSW_BUILD_LITERAL,
  ...DARK_BUILD_DEFINES
}
