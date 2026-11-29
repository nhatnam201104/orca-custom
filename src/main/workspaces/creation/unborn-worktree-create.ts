import {
  readGitHeadBranch,
  readGitHeadState
} from '../../git/repositories/discovery/repo-detection'

/**
 * A repo whose HEAD is unborn (no commits yet) can never resolve a base ref. Desktop and
 * runtime creates share this probe to fall back to an orphan branch instead of failing.
 * Returns the unborn HEAD branch name, or null when HEAD is born or unreadable.
 */
export async function readUnbornHeadBranchName(repoPath: string): Promise<string | null> {
  if ((await readGitHeadState(repoPath)) !== 'unborn') {
    return null
  }
  return readGitHeadBranch(repoPath)
}
