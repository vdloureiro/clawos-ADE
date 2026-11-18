/** Onde a regra fica gravada, como no `/permissions` do Claude Code. */
export type PermissionScope = 'local' | 'project' | 'user'

export type PermissionBehavior = 'allow' | 'ask' | 'deny'

export const PERMISSION_BEHAVIORS: PermissionBehavior[] = ['allow', 'ask', 'deny']

export type PermissionRules = Record<PermissionBehavior, string[]>

/** Um arquivo de configurações do Claude e as regras de permissão dele. */
export interface PermissionFile {
  scope: PermissionScope
  path: string
  rules: PermissionRules
  /** JSON inválido: as regras não são exibidas e o arquivo não é alterado. */
  error: string | null
  /** O Claude desta conversa lê este arquivo (o global só se o projeto herdar ~/.claude). */
  active: boolean
}

export const SCOPE_META: Record<PermissionScope, { label: string; file: string }> = {
  local: { label: 'Este projeto, só no meu computador', file: '.claude/settings.local.json' },
  project: { label: 'Este projeto, compartilhado no git', file: '.claude/settings.json' },
  user: { label: 'Todos os projetos', file: '~/.claude/settings.json' },
}

/**
 * Formato das regras do Claude Code: a ferramenta, com ou sem especificador.
 * Ex.: `Edit`, `Bash(npm run test:*)`, `Read(./.env)`, `WebFetch(domain:github.com)`,
 * `mcp__github` ou `mcp__github__create_issue`.
 */
export function isValidRule(rule: string): boolean {
  return /^[A-Za-z][\w-]*(\(.+\))?$/.test(rule.trim())
}
