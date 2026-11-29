import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  resolveRuntimeLocalWorktreeCreateBase,
  type RuntimeLocalWorktreeCreateBase
} from './runtime-local-worktree-create-base'
import type { RemoteFetchResult } from '../../repositories/runtime-remote-fetch-controller'
import type { WorktreeCreateTimingRecorder } from '../../../workspaces/creation/worktree-create-timing'

describe('runtime local worktree create base with unborn HEAD', () => {
  let root: string
  let repoPath: string
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the timing recorder only wraps awaited phases.
  const timing = {
    time: (_phase: string, run: () => Promise<unknown>) => run()
  } as unknown as WorktreeCreateTimingRecorder

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'orca-runtime-unborn-'))
    repoPath = join(root, 'repo')
    await mkdir(repoPath)
    execFileSync('git', ['init', '--quiet'], { cwd: repoPath })
  })

  afterEach(async () => {
    const { removeTree } =
      await import('../../../../shared/file-write/windows-transient-lock-removal')
    await removeTree(root)
  })

  function resolveBase(baseBranch: string): Promise<RuntimeLocalWorktreeCreateBase> {
    return resolveRuntimeLocalWorktreeCreateBase({
      repoPath,
      baseBranch,
      localWorktreeGitOptions: {},
      allowLocalBaseFallback: false,
      resolveRemoteTrackingBase: vi.fn(async () => null),
      hasRemoteTrackingRef: vi.fn(async () => false),
      refreshRemoteTrackingBase: vi.fn(
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the orphan path never reaches the refresh; the ok shape satisfies its consumer.
        async () => ({ ok: true }) as RemoteFetchResult
      ),
      timing
    })
  }

  it('falls back to an orphan base when the unborn repo has no resolvable base', async () => {
    const defaultBranch = execFileSync('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], {
      cwd: repoPath
    })
      .toString()
      .trim()

    expect(await resolveBase(defaultBranch)).toEqual({
      baseBranch: defaultBranch,
      remoteTrackingBase: null,
      deferredRefresh: null,
      orphan: true
    })
  })

  it('keeps the origin refresh for born repos without the base', async () => {
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoPath })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoPath })
    execFileSync('git', ['commit', '--quiet', '--allow-empty', '-m', 'init'], { cwd: repoPath })

    expect(await resolveBase('missing-branch')).toEqual({
      baseBranch: 'missing-branch',
      remoteTrackingBase: null,
      deferredRefresh: 'origin'
    })
  })
})
