export type BotTurnContextPersistedState = {
  soul?: string | null
  memory?: string | null
  skills?: string | null
  recentChats?: string | null
  compacted?: boolean
  updatedAt: number
}
