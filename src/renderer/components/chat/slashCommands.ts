import type { AgentId, SlashCommand } from '@shared/types'

type ClawosCommand = SlashCommand & { clawos: true; agents?: AgentId[] }

/**
 * Comandos que o próprio Clawos atende (abrem uma tela em vez de ir para o agente): são
 * telas interativas do terminal que não existem dentro de uma conversa ACP.
 */
export const CLAWOS_COMMANDS: ClawosCommand[] = [
  {
    name: 'mcp',
    description: 'Ver os MCPs desta conversa: status, login e reconectar',
    clawos: true,
  },
  {
    name: 'permissions',
    description: 'Ver e editar as permissões do Claude: permitir, perguntar e negar',
    clawos: true,
    agents: ['claude'],
  },
]

const ownCommands = (agentId?: AgentId) =>
  CLAWOS_COMMANDS.filter((c) => !c.agents || (agentId && c.agents.includes(agentId)))

/** Mensagem que é só um comando do Clawos (ex.: "/permissions"): o nome dele, ou null. */
export function clawosCommand(text: string, agentId?: AgentId): string | null {
  const match = /^\/(\S+)$/.exec(text.trim())
  return ownCommands(agentId).find((c) => c.name === match?.[1])?.name ?? null
}

export type MenuCommand = SlashCommand & { clawos?: boolean }

/** Como o comando é digitado: skills do Codex são "$nome"; o resto é "/nome". */
export function commandText(command: SlashCommand): string {
  return command.name.startsWith('$') ? command.name : `/${command.name}`
}

/** Texto digitado é só "/algo" (ainda sem espaço): mostra o menu filtrado por "algo". */
export function slashQuery(text: string): string | null {
  const match = /^\/([^\s/]*)$/.exec(text)
  return match ? match[1]!.toLowerCase() : null
}

/** Comandos do Clawos + os do agente, filtrados: quem começa com o termo vem primeiro. */
export function filterCommands(
  agent: SlashCommand[],
  query: string,
  agentId?: AgentId,
): MenuCommand[] {
  const own = ownCommands(agentId)
  const ours = new Set(own.map((c) => c.name))
  const all: MenuCommand[] = [...own, ...agent.filter((c) => !ours.has(c.name))]
  const key = (c: SlashCommand) => c.name.replace(/^\$/, '').toLowerCase()
  const starts = all.filter((c) => key(c).startsWith(query))
  const contains = all.filter((c) => !key(c).startsWith(query) && key(c).includes(query))
  return [...starts, ...contains].slice(0, 50)
}
