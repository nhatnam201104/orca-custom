#!/usr/bin/env node
/**
 * Report whether an MSW Agent install the bridge can use is present (used by
 * install-linux.sh / setup.sh).
 *
 *   node scripts/check-install.mjs
 *
 * stdout: key=value lines for scripts (version, resources, node, python = bundled|uv-download).
 * stderr: the human-readable report, including warnings.
 * Exit code 0 when an install resolves; 1 when it does not, after listing every path tried
 * and the files an install must contain.
 */
import {
  candidateResourceDirs,
  requiredInstallFiles,
  resolveMswInstall
} from '../src/msw-install.mjs'

try {
  const install = resolveMswInstall()
  console.log(`version=${install.version}`)
  console.log(`resources=${install.resourcesDir}`)
  console.log(`node=${install.nodeExe ?? ''}`)
  console.log(`python=${install.pythonRuntimeDir ? 'bundled' : 'uv-download'}`)
  console.error(`MSW Agent ${install.version} at ${install.resourcesDir}`)
  for (const warning of install.warnings) {
    console.error(`warning: ${warning}`)
  }
} catch (err) {
  console.error(err.message)
  console.error('Paths tried (in order):')
  for (const dir of candidateResourceDirs()) {
    console.error(`  ${dir}`)
  }
  console.error('An MSW Agent install must contain, under its resources/ folder:')
  for (const file of requiredInstallFiles()) {
    console.error(`  ${file}`)
  }
  console.error(
    'Set MSW_AGENT_RESOURCES to the resources/ folder if MSW Agent is installed elsewhere.'
  )
  process.exitCode = 1
}
