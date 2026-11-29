import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Repo } from '../../../shared/repository/repo-types'
import type { Store } from '../../persistence/loading-store/store'

const { probeGitRepoAsync, gitRefusedNotARepository } = vi.hoisted(() => ({
  probeGitRepoAsync: vi.fn(),
  gitRefusedNotARepository: vi.fn()
}))

vi.mock('../../git/repositories/discovery/repo-detection', () => ({
  probeGitRepoAsync
}))

vi.mock('../../git/repositories/discovery/repo-not-a-repository-refusal', () => ({
  gitRefusedNotARepository
}))

import { downgradeLocalGitProjectWithoutRepo } from './git-repo-folder-downgrade'

describe('downgrading stored Git projects whose folder stopped being a repo', () => {
  let root: string
  let updateRepo: ReturnType<typeof vi.fn>
  let store: Pick<Store, 'updateRepo'>

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'orca-git-downgrade-'))
    await mkdir(join(root, 'project'), { recursive: true })
    probeGitRepoAsync.mockReset()
    gitRefusedNotARepository.mockReset().mockResolvedValue(false)
    updateRepo = vi.fn((_target: unknown, updates: Partial<Repo>) => ({
      kind: 'folder',
      ...updates
    }))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the downgrade only calls updateRepo with a kind change.
    store = { updateRepo } as unknown as Pick<Store, 'updateRepo'>
  })

  afterEach(async () => {
    const { removeTree } = await import('../../../shared/file-write/windows-transient-lock-removal')
    await removeTree(root)
  })

  function gitRepo(overrides: Record<string, unknown> = {}): Repo {
    return {
      id: 'repo-1',
      path: join(root, 'project'),
      displayName: 'project',
      badgeColor: '#000000',
      addedAt: 0,
      kind: 'git',
      ...overrides
    }
  }

  it('downgrades a clean not-repo probe to a folder project', async () => {
    const repo = gitRepo()
    probeGitRepoAsync.mockResolvedValue({ result: 'not-repo', insideWorkTree: false })

    const downgraded = await downgradeLocalGitProjectWithoutRepo(store, repo)

    expect(downgraded).toMatchObject({ kind: 'folder' })
    expect(updateRepo).toHaveBeenCalledWith(repo, {
      kind: 'folder',
      folderUpgradeGitRootPath: undefined
    })
  })

  it('keeps the Git kind for indeterminate probes Git has not refused', async () => {
    probeGitRepoAsync.mockResolvedValue({ result: 'indeterminate' })

    expect(await downgradeLocalGitProjectWithoutRepo(store, gitRepo())).toBeNull()
    expect(gitRefusedNotARepository).toHaveBeenCalledWith(join(root, 'project'))
    expect(updateRepo).not.toHaveBeenCalled()
  })

  it('downgrades an indeterminate probe when Git itself refuses the folder', async () => {
    probeGitRepoAsync.mockResolvedValue({ result: 'indeterminate' })
    gitRefusedNotARepository.mockResolvedValue(true)

    const repo = gitRepo()

    const downgraded = await downgradeLocalGitProjectWithoutRepo(store, repo)

    expect(downgraded).toMatchObject({ kind: 'folder' })
    expect(updateRepo).toHaveBeenCalledWith(repo, {
      kind: 'folder',
      folderUpgradeGitRootPath: undefined
    })
  })

  it('keeps the Git kind when the refusal read times out or fails', async () => {
    probeGitRepoAsync.mockResolvedValue({ result: 'indeterminate' })
    gitRefusedNotARepository.mockResolvedValue(false)

    expect(await downgradeLocalGitProjectWithoutRepo(store, gitRepo())).toBeNull()
    expect(updateRepo).not.toHaveBeenCalled()
  })

  it('keeps the Git kind when the path sits inside a repository', async () => {
    probeGitRepoAsync.mockResolvedValue({ result: 'repo', insideWorkTree: true })
    gitRefusedNotARepository.mockResolvedValue(true)

    expect(await downgradeLocalGitProjectWithoutRepo(store, gitRepo())).toBeNull()
    expect(gitRefusedNotARepository).not.toHaveBeenCalled()
    expect(updateRepo).not.toHaveBeenCalled()
  })

  it('keeps the Git kind when the probe reports an ownership error', async () => {
    probeGitRepoAsync.mockResolvedValue({
      result: 'not-repo',
      ownershipError: 'Git detected dubious ownership in repository'
    })

    expect(await downgradeLocalGitProjectWithoutRepo(store, gitRepo())).toBeNull()
    expect(updateRepo).not.toHaveBeenCalled()
  })

  it('keeps the Git kind for missing paths without probing Git', async () => {
    expect(
      await downgradeLocalGitProjectWithoutRepo(store, gitRepo({ path: join(root, 'gone') }))
    ).toBeNull()
    expect(probeGitRepoAsync).not.toHaveBeenCalled()
  })

  it('keeps the Git kind when the path is a file', async () => {
    const filePath = join(root, 'file.txt')
    await writeFile(filePath, 'x')

    expect(await downgradeLocalGitProjectWithoutRepo(store, gitRepo({ path: filePath }))).toBeNull()
    expect(probeGitRepoAsync).not.toHaveBeenCalled()
  })

  it('skips the Git probe entirely while a .git marker exists', async () => {
    await mkdir(join(root, 'project', '.git'), { recursive: true })

    expect(await downgradeLocalGitProjectWithoutRepo(store, gitRepo())).toBeNull()
    expect(probeGitRepoAsync).not.toHaveBeenCalled()
  })

  it('never downgrades folder, SSH, remote-host, or WSL projects', async () => {
    await mkdir(join(root, 'project'), { recursive: true })
    probeGitRepoAsync.mockResolvedValue({ result: 'not-repo' })

    expect(await downgradeLocalGitProjectWithoutRepo(store, gitRepo({ kind: 'folder' }))).toBeNull()
    expect(
      await downgradeLocalGitProjectWithoutRepo(store, gitRepo({ connectionId: 'ssh-1' }))
    ).toBeNull()
    expect(
      await downgradeLocalGitProjectWithoutRepo(
        store,
        gitRepo({ executionHostId: 'runtime:env-1' })
      )
    ).toBeNull()
    expect(
      await downgradeLocalGitProjectWithoutRepo(
        store,
        gitRepo({ path: '\\\\wsl$\\Ubuntu\\home\\user\\project' })
      )
    ).toBeNull()
    expect(updateRepo).not.toHaveBeenCalled()
  })
})
