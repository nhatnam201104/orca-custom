import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../shared/execution-host/execution-host'
import { isWslUncPath } from '../../../shared/file-access/wsl-paths'
import { isGitRepoKind } from '../../../shared/repository/repo-kind'
import type { Repo } from '../../../shared/repository/repo-types'
import type { Store } from '../../persistence/loading-store/store'
import { probeGitRepoAsync } from '../../git/repositories/discovery/repo-detection'
import { gitRefusedNotARepository } from '../../git/repositories/discovery/repo-not-a-repository-refusal'

/**
 * A stored Git project whose folder definitively stopped being a repository downgrades to a
 * folder project, so creation uses the folder flow instead of failing Git probes. Only clean
 * local answers downgrade: a definitive not-repo probe, Git's own not-a-repository refusal,
 * or both. Ownership refusals, timeouts, paths inside a parent repository, missing paths,
 * and SSH/WSL/remote-hosted projects are left untouched.
 */
export async function downgradeLocalGitProjectWithoutRepo(
  store: Pick<Store, 'updateRepo'>,
  repo: Repo
): Promise<Repo | null> {
  if (
    !isGitRepoKind(repo) ||
    repo.connectionId ||
    getRepoExecutionHostId(repo) !== LOCAL_EXECUTION_HOST_ID ||
    isWslUncPath(repo.path)
  ) {
    return null
  }
  // The .git marker short-circuits the common path; only marker-less folders pay for the Git probe.
  if (existsSync(join(repo.path, '.git'))) {
    return null
  }
  try {
    if (!(await stat(repo.path)).isDirectory()) {
      return null
    }
  } catch {
    return null
  }
  const probe = await probeGitRepoAsync(repo.path)
  if (probe.ownershipError) {
    return null
  }
  if (probe.result === 'repo') {
    return null
  }
  // Why: a deleted .git makes modern Git answer the probe indeterminately while still refusing the folder explicitly.
  if (probe.result !== 'not-repo' && !(await gitRefusedNotARepository(repo.path))) {
    return null
  }
  return store.updateRepo(repo, { kind: 'folder', folderUpgradeGitRootPath: undefined })
}
