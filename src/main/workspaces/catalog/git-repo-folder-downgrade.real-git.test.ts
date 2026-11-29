import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as GitExecFile from '../../git/command-runner/git-exec-file'
import type { GitExecOptions } from '../../git/command-runner/git-exec-options'
import type { Repo } from '../../../shared/repository/repo-types'
import type { Store } from '../../persistence/loading-store/store'
import { removeTree } from '../../../shared/file-write/windows-transient-lock-removal'

const refusalReadMode = vi.hoisted((): { mode: 'none' | 'timeout' | 'other-stderr' } => ({
  mode: 'none'
}))

vi.mock('../../git/command-runner/git-exec-file', async (importOriginal) => {
  const actual = await importOriginal<typeof GitExecFile>()
  return {
    ...actual,
    gitExecFileAsync: (args: string[], options: GitExecOptions) => {
      if (refusalReadMode.mode !== 'none' && args.join(' ') === 'rev-parse --git-dir') {
        if (refusalReadMode.mode === 'timeout') {
          throw Object.assign(new Error('git timed out'), { killed: true, signal: 'SIGTERM' })
        }
        throw Object.assign(new Error('git exited with code 128'), {
          code: 128,
          stderr: 'fatal: unable to access repository metadata'
        })
      }
      return actual.gitExecFileAsync(args, options)
    }
  }
})

import { probeGitRepoAsync } from '../../git/repositories/discovery/repo-detection'
import { gitRefusedNotARepository } from '../../git/repositories/discovery/repo-not-a-repository-refusal'
import { downgradeLocalGitProjectWithoutRepo } from './git-repo-folder-downgrade'

describe('downgrading Git projects without a repository, against real Git', () => {
  let root: string
  let updateRepo: ReturnType<typeof vi.fn>
  let store: Pick<Store, 'updateRepo'>

  beforeEach(async () => {
    refusalReadMode.mode = 'none'
    root = await mkdtemp(join(tmpdir(), 'orca-downgrade-real-'))
    // Why: stop repo discovery above the sandbox so a stray parent .git can never satisfy the probe.
    vi.stubEnv('GIT_CEILING_DIRECTORIES', root)
    updateRepo = vi.fn((_target: unknown, updates: Partial<Repo>) => ({
      kind: 'folder',
      ...updates
    }))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the downgrade only calls updateRepo with a kind change.
    store = { updateRepo } as unknown as Pick<Store, 'updateRepo'>
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await removeTree(root)
  })

  function gitRepo(path: string): Repo {
    return {
      id: 'repo-1',
      path,
      displayName: 'project',
      badgeColor: '#000000',
      addedAt: 0,
      kind: 'git'
    }
  }

  it('downgrades a stored Git project whose folder has no repository at all', async () => {
    const project = join(root, 'project')
    await mkdir(project)
    // Git 2.49 answers the probe indeterminately here but refuses the folder explicitly.
    expect(await gitRefusedNotARepository(project)).toBe(true)

    const repo = gitRepo(project)

    expect(await downgradeLocalGitProjectWithoutRepo(store, repo)).toMatchObject({ kind: 'folder' })
    expect(updateRepo).toHaveBeenCalledWith(repo, {
      kind: 'folder',
      folderUpgradeGitRootPath: undefined
    })
  })

  it('keeps the Git kind when the path sits inside a parent repository', async () => {
    const parentRepo = join(root, 'parent-repo')
    const project = join(parentRepo, 'subfolder')
    await mkdir(project, { recursive: true })
    execFileSync('git', ['init', '--quiet', parentRepo], { cwd: root })

    expect(await gitRefusedNotARepository(project)).toBe(false)
    expect(await downgradeLocalGitProjectWithoutRepo(store, gitRepo(project))).toBeNull()
    expect(updateRepo).not.toHaveBeenCalled()
  })

  it('does not count an ownership refusal as a not-a-repository answer', async () => {
    const parentRepo = join(root, 'parent-repo')
    // Why: the folder lost its own .git but sits in a repository Git refuses to operate on.
    const project = join(parentRepo, 'subfolder')
    await mkdir(project, { recursive: true })
    execFileSync('git', ['init', '--quiet', parentRepo], { cwd: root })
    // A missing global config keeps safe.directory empty so the refusal actually fires.
    vi.stubEnv('GIT_TEST_ASSUME_DIFFERENT_OWNER', '1')
    vi.stubEnv('GIT_CONFIG_GLOBAL', join(root, 'gitconfig'))
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')

    // Why: an ownership refusal also exits 128, so it must really fire for this proof to hold.
    expect(await probeGitRepoAsync(project)).toMatchObject({
      ownershipError: expect.stringContaining('safe.directory')
    })

    expect(await gitRefusedNotARepository(project)).toBe(false)
    expect(await downgradeLocalGitProjectWithoutRepo(store, gitRepo(project))).toBeNull()
    expect(updateRepo).not.toHaveBeenCalled()
  })

  it('does not count timeouts or unrelated exit-128 stderr as the refusal', async () => {
    const project = join(root, 'project')
    await mkdir(project)

    refusalReadMode.mode = 'timeout'
    expect(await gitRefusedNotARepository(project)).toBe(false)
    expect(await downgradeLocalGitProjectWithoutRepo(store, gitRepo(project))).toBeNull()

    refusalReadMode.mode = 'other-stderr'
    expect(await gitRefusedNotARepository(project)).toBe(false)
    expect(await downgradeLocalGitProjectWithoutRepo(store, gitRepo(project))).toBeNull()
    expect(updateRepo).not.toHaveBeenCalled()
  })
})
