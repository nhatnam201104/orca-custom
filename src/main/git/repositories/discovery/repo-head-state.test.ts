import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readGitHeadBranch, readGitHeadState } from './repo-detection'
import { readUnbornHeadBranchName } from '../../../workspaces/creation/unborn-worktree-create'

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'orca-head-state-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('git HEAD state probe', () => {
  it('reports unborn before the first commit and born after it', async () => {
    const repo = join(root, 'repo')
    execFileSync('git', ['init', '--quiet', repo], { cwd: root })
    const initialBranch = execFileSync('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], {
      cwd: repo
    })
      .toString()
      .trim()

    expect(await readGitHeadState(repo)).toBe('unborn')
    expect(await readGitHeadBranch(repo)).toBe(initialBranch)
    expect(await readUnbornHeadBranchName(repo)).toBe(initialBranch)

    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo })
    execFileSync('git', ['commit', '--quiet', '--allow-empty', '-m', 'init'], { cwd: repo })

    expect(await readGitHeadState(repo)).toBe('born')
    expect(await readUnbornHeadBranchName(repo)).toBeNull()
  })

  it('reports unknown for folders Git cannot probe as repositories', async () => {
    const plain = join(root, 'plain')
    execFileSync('git', ['init', '--quiet', plain], { cwd: root })
    rmSync(join(plain, '.git'), { recursive: true, force: true })

    expect(await readGitHeadState(plain)).toBe('unknown')
    expect(await readGitHeadBranch(plain)).toBeNull()
    expect(await readUnbornHeadBranchName(plain)).toBeNull()
  })
})
