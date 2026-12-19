// The skill folders a chat loads beside the agent's own: Orca's visuals skill, then each linked project's.

/** One skills folder, in the shapes the agents take it. */
export type NativeChatSkillRoot = {
  /** Holds <skill>/SKILL.md; Codex and OpenCode take this. */
  skillsRoot: string
  /** A folder whose skills/ is skillsRoot; Grok and OMP plugin folders take this. */
  pluginDir: string
  /** Its skills are links, which Grok plugin folders skip. */
  linksOut?: true
}

export type LinkedProjectSkill = {
  name: string
  description: string
  /** The SKILL.md with links resolved, so an agent that reads it from the index finds it. */
  skillFile: string
}

/** A project a bot links for skills, as a chat about to start loads it. */
export type LinkedSkillProject = {
  name: string
  repoPath: string
  skills: readonly LinkedProjectSkill[]
}

/** A bot chat's linked skills: the bot's one folder of links to every linked project's admitted
 *  skills (skills/ for plugin-folder agents and Codex, .claude/skills for Claude as an added
 *  directory), which Orca keeps current so a running Claude or Codex picks changes up; null for a
 *  chat that isn't a bot's. */
export type LinkedSkills = {
  root: (NativeChatSkillRoot & { linksOut: true }) | null
  projects: readonly LinkedSkillProject[]
}

export const NO_LINKED_SKILLS: LinkedSkills = { root: null, projects: [] }

/** A linked project's skills as a list names them. */
export type LinkedSkillListing = Pick<LinkedSkillProject, 'name' | 'skills'>

// Codex budgets its skill list at 2% of context; keep the index compact (~2.5k chars).
const INDEX_MAX_CHARS = 2_500
const DESCRIPTION_MAX_CHARS = 64

function compactDescription(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > DESCRIPTION_MAX_CHARS
    ? `${clean.slice(0, DESCRIPTION_MAX_CHARS - 1)}…`
    : clean
}

function skillIndex(projects: readonly LinkedSkillListing[], maxChars = INDEX_MAX_CHARS): string[] {
  const lines = [
    'These are not loaded as your skills. Read the matching project skill SKILL.md when relevant:'
  ]
  const footerReserve = 36
  let size = lines[0]!.length
  const fits = (line: string): boolean => size + line.length + 1 + footerReserve <= maxChars
  for (const [projectIndex, project] of projects.entries()) {
    const header = `- ${project.name}:`
    if (!fits(header)) {
      lines.push(`- ${projects.length - projectIndex} more projects not listed`)
      break
    }
    lines.push(header)
    size += header.length + 1
    for (const [index, skill] of project.skills.entries()) {
      const desc = compactDescription(skill.description)
      const line = desc ? `  - ${skill.name}: ${desc}` : `  - ${skill.name}`
      if (!fits(line)) {
        lines.push(`  - ${project.skills.length - index} more not listed`)
        size += 30
        break
      }
      lines.push(line)
      size += line.length + 1
    }
  }
  return lines
}

/** How the bot uses linked skills, with an index of those its agent didn't load (or, `named`, the
 *  names of those it did, which a running agent's own list may not show yet); null without any. */
export function linkedSkillsSection(
  projects: readonly LinkedSkillListing[],
  unloaded: readonly LinkedSkillListing[],
  named = false
): string | null {
  if (projects.length === 0) {
    return null
  }
  const names = projects.map((project) => project.name).join(', ')
  const header = [
    '## Skills from linked projects',
    '',
    `Skills from ${names}: use them to plan/drive project work (code work goes to a worker).`
  ]
  const namedLines: string[] = []
  if (named) {
    let size = header.join('\n').length
    for (const project of projects.filter((p) => !unloaded.includes(p))) {
      const line = `- ${project.name}: ${project.skills.map((s) => s.name).join(', ')}`
      if (size + line.length + 1 > INDEX_MAX_CHARS) {
        const room = Math.max(0, INDEX_MAX_CHARS - size - 16)
        if (room > 0) {
          namedLines.push(`${line.slice(0, room)}… (more omitted)`)
        }
        break
      }
      namedLines.push(line)
      size += line.length + 1
    }
  }
  const prefix = [...header, ...(namedLines.length > 0 ? ['', ...namedLines] : [])]
  const remainingBudget = Math.max(400, INDEX_MAX_CHARS - prefix.join('\n').length - 1)
  return [
    ...prefix,
    ...(unloaded.length > 0 ? ['', ...skillIndex(unloaded, remainingBudget)] : [])
  ].join('\n')
}
