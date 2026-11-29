#!/usr/bin/env node
// Picks the newest stable upstream release tag from `git ls-remote --tags` output on stdin.
//
//   git ls-remote --tags https://github.com/stablyai/orca.git 'refs/tags/v*' | node upstream-tags.mjs latest
//   node upstream-tags.mjs newer v1.4.282 v1.4.281      # exit 0 when the first is newer than the second

import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseStableVersion } from './msw-version.mjs'

function compareStable(left, right) {
  const a = parseStableVersion(left)
  const b = parseStableVersion(right)
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch
}

export function isNewerTag(candidate, base) {
  return compareStable(candidate, base) > 0
}

/** Stable vX.Y.Z tags only: release candidates, hourly/daily/adhoc and android-v tags are never a base. */
export function latestStableTag(lsRemoteOutput) {
  const tags = new Set()
  for (const line of lsRemoteOutput.split(/\r?\n/)) {
    const ref = line.split(/\s+/)[1]?.replace(/\^\{\}$/, '')
    const name = ref?.replace(/^refs\/tags\//, '')
    if (name && /^v\d+\.\d+\.\d+$/.test(name)) {
      tags.add(name)
    }
  }
  const sorted = [...tags].sort(compareStable)
  return sorted.at(-1) ?? null
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'latest') {
    const latest = latestStableTag(readFileSync(0, 'utf8'))
    if (!latest) {
      console.error('no stable upstream tag found')
      process.exitCode = 1
    } else {
      console.log(latest)
    }
  } else if (command === 'newer') {
    process.exitCode = isNewerTag(args[0], args[1]) ? 0 : 1
  } else {
    console.error('usage: upstream-tags.mjs <latest|newer> ...')
    process.exitCode = 2
  }
}
