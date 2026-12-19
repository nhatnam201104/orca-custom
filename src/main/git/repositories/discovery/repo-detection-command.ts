import { gitExecFileAsync } from '../../command-runner/git-exec-file'

type GitRepoCommand = { args: string[]; cwd: string }
export type GitRepoCommands<T> = Generator<GitRepoCommand, T, string>

export function* gitRepoOutput(args: string[], options: { cwd: string }): GitRepoCommands<string> {
  return yield { args, cwd: options.cwd }
}

export function readGitPathOutput(output: string): string {
  return output.endsWith('\n') ? output.slice(0, -1) : output
}

export function* readGitWorktreeRootCommands(path: string): GitRepoCommands<string | null> {
  const output = yield* gitRepoOutput(['rev-parse', '--is-inside-work-tree', '--show-toplevel'], {
    cwd: path
  })
  const firstNewline = output.indexOf('\n')
  if (firstNewline === -1 || output.slice(0, firstNewline).trim() !== 'true') {
    return null
  }
  return readGitPathOutput(output.slice(firstNewline + 1)) || null
}

// One decision tree keeps Git failures and marker fallbacks identical across both callers.
export async function runGitRepoCommands<T>(commands: GitRepoCommands<T>): Promise<T> {
  let step = commands.next()
  while (!step.done) {
    const command = step.value
    try {
      const { stdout } = await gitExecFileAsync(command.args, {
        cwd: command.cwd,
        // Host Git on purpose: read-only detection of whether and where a folder is a repo.
        hostGit: true,
        timeout: 15_000
      })
      step = commands.next(stdout)
    } catch (error) {
      step = commands.throw(error)
    }
  }
  return step.value
}
export function readExecExitCode(error: unknown): unknown {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: reading the optional exit-code field of an unknown exec failure.
  return (error as { code?: unknown } | null)?.code
}

export function readExecStderrText(error: unknown): string {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: reading the optional stderr field of an unknown exec failure without falling back to its message.
  const stderr = (error as { stderr?: unknown } | null)?.stderr
  if (typeof stderr === 'string') {
    return stderr
  }
  return Buffer.isBuffer(stderr) ? stderr.toString('utf-8') : ''
}
