import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { gitConfigWrite } from './worktree-config-write'
import { parseRemoteTrackingLocalBaseRef } from './remote-tracking-local-base-ref'
import type { AddWorktreeOptions, GitWorktreeExecOptions } from '../worktree-operation-options'
import { gitExecOptions } from '../worktree-operation-options'

export async function persistWorktreeCreationBase(
  worktreePath: string,
  branch: string,
  effectiveBase: string,
  options: GitWorktreeExecOptions = {}
): Promise<void> {
  const configKey = `branch.${branch}.base`
  try {
    await gitConfigWrite(
      ['config', '--local', '--replace-all', configKey, effectiveBase],
      worktreePath,
      options
    )
  } catch (error) {
    console.warn(`addWorktree: failed to set ${configKey} for ${worktreePath}`, error)
    try {
      // Clear stale lineage if replacing reused branch metadata fails.
      await gitConfigWrite(['config', '--local', '--unset-all', configKey], worktreePath, options)
    } catch (unsetError) {
      console.warn(
        `addWorktree: failed to unset stale ${configKey} for ${worktreePath}`,
        unsetError
      )
    }
  }
}

export async function configurePushAutoSetupRemote(
  worktreePath: string,
  options: GitWorktreeExecOptions
): Promise<void> {
  try {
    // Honor explicit config at any scope.
    let alreadySet = false
    try {
      await gitExecFileAsync(['config', '--get', 'push.autoSetupRemote'], {
        ...gitExecOptions(worktreePath, options)
      })
      alreadySet = true
    } catch (readError) {
      // Why: exit 1 means unset; other codes are real read failures and must not overwrite config.
      const code =
        typeof readError === 'object' && readError !== null && 'code' in readError
          ? readError.code
          : undefined
      if (code !== 1) {
        throw readError
      }
    }
    if (!alreadySet) {
      await gitConfigWrite(
        ['config', '--local', 'push.autoSetupRemote', 'true'],
        worktreePath,
        options
      )
    }
  } catch (error) {
    console.warn(`addWorktree: failed to set push.autoSetupRemote for ${worktreePath}`, error)
  }
}

/** Track a same-name remote base; other newly created branches stay untracked. */
export async function trackSameNameRemoteBase(
  worktreePath: string,
  branch: string,
  baseBranch: string,
  effectiveBase: string,
  options: AddWorktreeOptions
): Promise<boolean> {
  if (!effectiveBase.startsWith('refs/remotes/')) {
    return false
  }
  const parsed = parseRemoteTrackingLocalBaseRef(
    baseBranch,
    effectiveBase,
    options.remoteTrackingBase
  )
  if (parsed?.localBranch !== branch) {
    return false
  }
  try {
    // Git 1.8+ resolves slash-containing remote names via fetch refspecs without another probe.
    await gitConfigWrite(
      ['branch', '--set-upstream-to', effectiveBase, branch],
      worktreePath,
      options
    )
    return true
  } catch (error) {
    console.warn(`addWorktree: failed to track ${effectiveBase} for ${branch}`, error)
    return false
  }
}
