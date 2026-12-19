import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as GitExecFile from '../../command-runner/git-exec-file'
import type { GitExecOptions } from '../../command-runner/git-exec-options'

const gitCalls = vi.hoisted((): { args: string[]; cwd: string }[] => [])
const oldGitMode = vi.hoisted((): { failOrphanAdds: boolean } => ({ failOrphanAdds: false }))

vi.mock('../../command-runner/git-exec-file', async (importOriginal) => {
  const actual = await importOriginal<typeof GitExecFile>()
  return {
    ...actual,
    gitExecFileAsync: (args: string[], options: GitExecOptions) => {
      gitCalls.push({ args, cwd: options.cwd })
      if (oldGitMode.failOrphanAdds && args.includes('--orphan')) {
        throw Object.assign(new Error('git exited with code 129'), {
          code: 129,
          stderr: "error: unknown option `orphan'"
        })
      }
      return actual.gitExecFileAsync(args, options)
    }
  }
})

import { removeTree } from '../../../../shared/file-write/windows-transient-lock-removal'
import { addWorktree } from './worktree-add'

describe('addWorktree orphan and base arg selection', () => {
  let root: string
  let repo: string

  beforeEach(() => {
    gitCalls.length = 0
    oldGitMode.failOrphanAdds = false
  })

  afterEach(async () => {
    await removeTree(root)
  })

  function git(...args: string[]): void {
    execFileSync('git', args, { cwd: repo })
  }

  function worktreeAddCalls(): string[][] {
    return gitCalls
      .filter((call) => call.cwd === repo && call.args.includes('worktree'))
      .map((call) => call.args)
  }

  it('creates an orphan worktree without a base in a repo with no commits', async () => {
    root = await mkdtemp(join(tmpdir(), 'orca-orphan-add-'))
    repo = join(root, 'repo')
    await mkdir(repo)
    git('init', '--quiet')
    const worktreePath = join(root, 'orphan-wt')

    await addWorktree(repo, worktreePath, 'feature', undefined, false, false, { orphan: true })

    const addArgs = worktreeAddCalls().find((args) => args.includes('--orphan'))
    expect(addArgs).toBeDefined()
    expect(addArgs).toContain('-b')
    expect(addArgs).not.toContain('--no-track')
    expect(addArgs?.at(-1)).toBe(worktreePath)
    // The option order Git requires: --orphan immediately before the -b branch it starts.
    expect(
      (addArgs?.indexOf('--orphan') ?? -1) < (addArgs?.indexOf('-b') ?? -1) &&
        (addArgs?.indexOf('-b') ?? -1) < (addArgs?.indexOf(worktreePath) ?? -1)
    ).toBe(true)
    expect(existsSync(worktreePath)).toBe(true)
    expect(
      execFileSync('git', ['symbolic-ref', '--quiet', 'HEAD'], { cwd: worktreePath })
        .toString()
        .trim()
    ).toBe('refs/heads/feature')
    // The branch is unborn: no commit yet, no base lineage, but first-push auto-setup applies.
    expect(() =>
      execFileSync('git', ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], {
        cwd: worktreePath
      })
    ).toThrow()
    expect(
      execFileSync('git', ['config', '--local', '--get', 'push.autoSetupRemote'], {
        cwd: worktreePath
      })
        .toString()
        .trim()
    ).toBe('true')
    expect(() =>
      execFileSync('git', ['config', '--local', '--get', 'branch.feature.base'], {
        cwd: worktreePath
      })
    ).toThrow()
  })

  it('keeps --no-track with the resolved base for repos with commits', async () => {
    root = await mkdtemp(join(tmpdir(), 'orca-born-add-'))
    repo = join(root, 'repo')
    await mkdir(repo)
    git('init', '--quiet', '-b', 'main')
    git('config', 'user.email', 'test@example.com')
    git('config', 'user.name', 'Test')
    await writeFile(join(repo, 'README.md'), 'init\n')
    git('add', 'README.md')
    git('commit', '--quiet', '-m', 'init')
    const worktreePath = join(root, 'born-wt')

    const mainOid = execFileSync('git', ['rev-parse', 'main'], { cwd: repo }).toString().trim()
    await addWorktree(repo, worktreePath, 'feature', 'main')

    const addArgs = worktreeAddCalls().find((args) => args.includes('-b'))
    expect(addArgs).toBeDefined()
    expect(addArgs).toContain('--no-track')
    expect(addArgs).not.toContain('--orphan')
    expect(addArgs?.at(-1)).toBe(`${mainOid}^{commit}`)
    expect(existsSync(join(worktreePath, 'README.md'))).toBe(true)
  })

  it('explains old Git versions rejecting --orphan', async () => {
    root = await mkdtemp(join(tmpdir(), 'orca-old-git-'))
    repo = join(root, 'repo')
    await mkdir(repo)
    git('init', '--quiet')
    oldGitMode.failOrphanAdds = true

    await expect(
      addWorktree(repo, join(root, 'old-git-wt'), 'feature', undefined, false, false, {
        orphan: true
      })
    ).rejects.toThrow(/no commits yet[\s\S]*update Git to 2\.42\+/)
  })

  it('rejects orphan creation combined with a base branch', async () => {
    root = await mkdtemp(join(tmpdir(), 'orca-orphan-base-'))
    repo = join(root, 'repo')
    await mkdir(repo)
    git('init', '--quiet')

    await expect(
      addWorktree(repo, join(root, 'orphan-base-wt'), 'feature', 'main', false, false, {
        orphan: true
      })
    ).rejects.toThrow(/cannot start from a base branch/)
  })
})
