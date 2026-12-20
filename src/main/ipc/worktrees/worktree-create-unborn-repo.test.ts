import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as GitExecFile from '../../git/command-runner/git-exec-file'
import type { GitExecOptions } from '../../git/command-runner/git-exec-options'
import type { BrowserWindow } from 'electron'
import type { Repo } from '../../../shared/repository/repo-types'
import type { Store } from '../../persistence/loading-store/store'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { CreateWorktreeArgsWithSystemProvenance } from './ipc-context-schemas'
import type { WorktreeMeta } from '../../../shared/worktree/meta-types'
import { removeTree } from '../../../shared/file-write/windows-transient-lock-removal'

const gitCalls = vi.hoisted((): { args: string[]; cwd: string }[] => [])

vi.mock('../../git/command-runner/git-exec-file', async (importOriginal) => {
  const actual = await importOriginal<typeof GitExecFile>()
  return {
    ...actual,
    gitExecFileAsync: (args: string[], options: GitExecOptions) => {
      gitCalls.push({ args, cwd: options.cwd })
      return actual.gitExecFileAsync(args, options)
    }
  }
})

import { createLocalWorktree } from './worktree-remote'

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', args, { cwd })
}

describe('local worktree create in repos without commits', () => {
  let root: string
  let repoPath: string
  let repo: Repo
  let setWorktreeMetaUpdates: Partial<WorktreeMeta>[]
  let store: Store
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the create path only checks destroyed state and forwards progress events.
  const mainWindow = {
    isDestroyed: () => false,
    webContents: { send: vi.fn() }
  } as unknown as BrowserWindow
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stubbed read-only probes and cache invalidation cover every runtime call this create path makes.
  const runtime = {
    resolveLineageForWorktreeCreate: vi.fn(async () => undefined),
    resolveRemoteTrackingBase: vi.fn(async () => null),
    hasRemoteTrackingRef: vi.fn(async () => false),
    getOrStartRemoteTrackingBaseRefresh: vi.fn(async () => ({ ok: true })),
    fetchRemoteWithCache: vi.fn(async () => undefined),
    invalidateWorktreeCatalog: vi.fn(),
    notifyWorktreesChangedForRemoteClients: vi.fn(),
    provisionManagedWorktreeTerminals: vi.fn(async () => undefined)
  } as unknown as OrcaRuntimeService

  beforeEach(async () => {
    gitCalls.length = 0
    root = await mkdtemp(join(tmpdir(), 'orca-unborn-create-'))
    repoPath = join(root, 'repo')
    await mkdir(repoPath)
    git(repoPath, 'init', '--quiet')
    repo = {
      id: 'repo-1',
      path: repoPath,
      displayName: 'repo',
      badgeColor: '#000000',
      addedAt: 0,
      kind: 'git'
    }
    setWorktreeMetaUpdates = []
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the create path only reads settings/repos/meta and writes worktree metadata through these stubs.
    store = {
      getSettings: () => ({
        branchPrefix: 'none',
        nestWorkspaces: false,
        workspaceDir: join(repoPath, 'worktrees'),
        refreshLocalBaseRefOnWorktreeCreate: false,
        localBaseRefSuggestionDismissed: true
      }),
      getProjects: () => [],
      getRepos: () => [repo],
      getRepo: () => repo,
      getAllWorktreeMeta: () => ({}),
      setWorktreeMeta: (_target: unknown, updates: Partial<WorktreeMeta>) => {
        setWorktreeMetaUpdates.push(updates)
        return updates
      }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the create path only reads settings/repos/meta and writes worktree metadata through these stubs.
    } as unknown as Store
  })

  afterEach(async () => {
    await removeTree(root)
  })

  function createArgs(
    overrides: Record<string, unknown> = {}
  ): CreateWorktreeArgsWithSystemProvenance {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only fields the create path reads are provided.
    return {
      repoId: repo.id,
      name: 'feature',
      creationId: 'creation-1',
      ...overrides
    } as unknown as CreateWorktreeArgsWithSystemProvenance
  }

  it('creates an orphan worktree when no base resolves in an unborn repo', async () => {
    const result = await createLocalWorktree(createArgs(), repo, store, mainWindow, runtime)

    expect(existsSync(result.worktree.path)).toBe(true)
    expect(result.worktree.branch).toBe('refs/heads/feature')
    expect(
      execFileSync('git', ['symbolic-ref', '--quiet', 'HEAD'], { cwd: result.worktree.path })
        .toString()
        .trim()
    ).toBe('refs/heads/feature')
    // The add started an empty branch rather than resolving any base.
    expect(gitCalls.some((call) => call.args.includes('--orphan'))).toBe(true)
    expect(gitCalls.some((call) => call.args.includes('--no-track'))).toBe(false)
    expect(gitCalls.some((call) => call.args[0] === 'fetch')).toBe(false)
    // No commit exists to record as a base ref.
    expect(setWorktreeMetaUpdates).toHaveLength(1)
    expect(setWorktreeMetaUpdates[0].baseRef).toBeUndefined()
  })

  it('creates an orphan worktree when the requested base cannot resolve in an unborn repo', async () => {
    const defaultBranch = execFileSync('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], {
      cwd: repoPath
    })
      .toString()
      .trim()

    const result = await createLocalWorktree(
      createArgs({ baseBranch: defaultBranch }),
      repo,
      store,
      mainWindow,
      runtime
    )

    expect(existsSync(result.worktree.path)).toBe(true)
    expect(gitCalls.some((call) => call.args.includes('--orphan'))).toBe(true)
    expect(gitCalls.some((call) => call.args[0] === 'fetch')).toBe(false)
    expect(setWorktreeMetaUpdates[0].baseRef).toBeUndefined()
  })

  it('keeps the born create path unchanged when a base resolves', async () => {
    git(repoPath, 'config', 'user.email', 'test@example.com')
    git(repoPath, 'config', 'user.name', 'Test')
    await writeFile(join(repoPath, 'README.md'), 'init\n')
    git(repoPath, 'add', 'README.md')
    git(repoPath, 'commit', '--quiet', '-m', 'init')

    const result = await createLocalWorktree(createArgs(), repo, store, mainWindow, runtime)

    expect(existsSync(result.worktree.path)).toBe(true)
    expect(existsSync(join(result.worktree.path, 'README.md'))).toBe(true)
    expect(gitCalls.some((call) => call.args.includes('--orphan'))).toBe(false)
    expect(gitCalls.some((call) => call.args.includes('--no-track'))).toBe(true)
    // The common path adds no HEAD-state probes: only branch bases are verified, never HEAD itself.
    expect(gitCalls.some((call) => call.args.includes('HEAD^{commit}'))).toBe(false)
    expect(gitCalls.some((call) => call.args.includes('--short'))).toBe(false)
    expect(setWorktreeMetaUpdates[0].baseRef).toBeDefined()
  })
})
