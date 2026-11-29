import {
  gitRepoOutput,
  readExecExitCode,
  readExecStderrText,
  runGitRepoCommands,
  type GitRepoCommands
} from './repo-detection-command'

function* gitRefusedNotARepositoryCommands(path: string): GitRepoCommands<boolean> {
  try {
    // Success means the path is a repository or sits inside a parent one; both stay Git projects.
    yield* gitRepoOutput(['rev-parse', '--git-dir'], { cwd: path })
    return false
  } catch (error) {
    // Why: only Git's own not-a-repository refusal is definitive; ownership refusals share exit 128.
    return (
      readExecExitCode(error) === 128 && /not a git repository/i.test(readExecStderrText(error))
    )
  }
}

/** Whether Git itself refused the folder as not a repository; timeouts, spawn failures and other stderr never count. */
export function gitRefusedNotARepository(path: string): Promise<boolean> {
  return runGitRepoCommands(gitRefusedNotARepositoryCommands(path))
}
