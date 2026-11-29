#!/usr/bin/env node
// Version scheme for the self-managed "Orca MSW" build.
//
// electron-updater only offers a strictly increasing semver without a prerelease tag, and an MSW rebuild of
// the same upstream release must still count as an update. So the upstream patch number is scaled by 100 and
// the low two digits carry the MSW revision:
//
//   upstream v1.4.281 -> 1.4.28100, an MSW-only rebuild -> 1.4.28101, ... up to 1.4.28199
//   next upstream v1.4.282 -> 1.4.28200 (always above every 1.4.281xx)
//
//   node msw-version.mjs encode --upstream v1.4.281 [--rev 1]
//   node msw-version.mjs next   --upstream v1.4.281 --existing "v1.4.28100,v1.4.28101"
//   node msw-version.mjs decode 1.4.28101

import { pathToFileURL } from 'node:url'

export const REVISIONS_PER_UPSTREAM_PATCH = 100
const STABLE_TAG = /^v?(\d+)\.(\d+)\.(\d+)$/

export function parseStableVersion(text) {
  const match = STABLE_TAG.exec(String(text).trim())
  if (!match) {
    throw new Error(`"${text}" is not a stable x.y.z version (prerelease tags are never a base)`)
  }
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) }
}

export function encodeVersion(upstream, revision = 0) {
  const { major, minor, patch } = parseStableVersion(upstream)
  if (!Number.isInteger(revision) || revision < 0 || revision >= REVISIONS_PER_UPSTREAM_PATCH) {
    throw new Error(`MSW revision must be 0-${REVISIONS_PER_UPSTREAM_PATCH - 1}, got ${revision}`)
  }
  return `${major}.${minor}.${patch * REVISIONS_PER_UPSTREAM_PATCH + revision}`
}

export function decodeVersion(version) {
  const { major, minor, patch } = parseStableVersion(version)
  const upstreamPatch = Math.floor(patch / REVISIONS_PER_UPSTREAM_PATCH)
  return {
    upstream: `${major}.${minor}.${upstreamPatch}`,
    revision: patch % REVISIONS_PER_UPSTREAM_PATCH
  }
}

/** Lowest unused revision above every existing release of this upstream version (0 when there is none). */
export function nextRevision(upstream, existingTags) {
  const wanted = parseStableVersion(upstream)
  let highest = -1
  for (const tag of existingTags) {
    let decoded
    try {
      decoded = decodeVersion(tag)
    } catch {
      continue
    }
    const seen = parseStableVersion(decoded.upstream)
    if (seen.major === wanted.major && seen.minor === wanted.minor && seen.patch === wanted.patch) {
      highest = Math.max(highest, decoded.revision)
    }
  }
  return highest + 1
}

export function nextVersion(upstream, existingTags) {
  return encodeVersion(upstream, nextRevision(upstream, existingTags))
}

function readOption(args, name) {
  const index = args.indexOf(`--${name}`)
  return index === -1 ? undefined : args[index + 1]
}

function splitList(text) {
  return String(text ?? '')
    .split(/[\s,]+/)
    .filter(Boolean)
}

export function runCli(args) {
  const [command, ...rest] = args
  if (command === 'encode') {
    const revision = readOption(rest, 'rev')
    return encodeVersion(
      readOption(rest, 'upstream'),
      revision === undefined ? 0 : Number(revision)
    )
  }
  if (command === 'next') {
    return nextVersion(readOption(rest, 'upstream'), splitList(readOption(rest, 'existing')))
  }
  if (command === 'decode') {
    const { upstream, revision } = decodeVersion(rest[0])
    return `${upstream} rev ${revision}`
  }
  throw new Error('usage: msw-version.mjs <encode|next|decode> ...')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(runCli(process.argv.slice(2)))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
