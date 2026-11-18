import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  isValidRule,
  PERMISSION_BEHAVIORS,
  type PermissionFile,
  type PermissionRules,
  type PermissionScope,
} from '@shared/permissions'
import { readFileRetrying } from '../fs/readRetry'

const defaultConfigDir = () => process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude')

/** Arquivos que o Claude lê para a pasta de trabalho, na ordem do `/permissions`. */
export function permissionPaths(
  cwd: string,
  configDir = defaultConfigDir(),
): Record<PermissionScope, string> {
  return {
    local: join(cwd, '.claude', 'settings.local.json'),
    project: join(cwd, '.claude', 'settings.json'),
    user: join(configDir, 'settings.json'),
  }
}

function readJson(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {}
  const text = readFileRetrying(path, 'utf8')
  if (!text.trim()) return {}
  const parsed: unknown = JSON.parse(text)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error('o arquivo não contém um objeto JSON')
  return parsed as Record<string, unknown>
}

function rulesOf(settings: Record<string, unknown>): PermissionRules {
  const permissions = (settings['permissions'] ?? {}) as Record<string, unknown>
  const list = (value: unknown) =>
    Array.isArray(value) ? value.filter((r): r is string => typeof r === 'string') : []
  return {
    allow: list(permissions['allow']),
    ask: list(permissions['ask']),
    deny: list(permissions['deny']),
  }
}

export function readPermissions(
  cwd: string,
  inheritUser: boolean,
  configDir = defaultConfigDir(),
): PermissionFile[] {
  const paths = permissionPaths(cwd, configDir)
  return (Object.keys(paths) as PermissionScope[]).map((scope) => {
    const path = paths[scope]
    const active = scope !== 'user' || inheritUser
    try {
      return { scope, path, rules: rulesOf(readJson(path)), error: null, active }
    } catch (error) {
      const rules = { allow: [], ask: [], deny: [] }
      return { scope, path, rules, error: `JSON inválido: ${(error as Error).message}`, active }
    }
  })
}

/**
 * Grava as regras de permissão de um arquivo, mantendo todo o resto das configurações.
 * O Claude percebe a mudança no arquivo e passa a usar as regras novas.
 */
export function savePermissions(
  cwd: string,
  scope: PermissionScope,
  rules: PermissionRules,
  configDir = defaultConfigDir(),
): void {
  const path = permissionPaths(cwd, configDir)[scope]
  let settings: Record<string, unknown>
  try {
    settings = readJson(path)
  } catch (error) {
    throw new Error(`${path} tem JSON inválido (${(error as Error).message}); corrija antes.`, {
      cause: error,
    })
  }
  const permissions = { ...((settings['permissions'] ?? {}) as Record<string, unknown>) }
  for (const behavior of PERMISSION_BEHAVIORS) {
    const clean = [...new Set(rules[behavior].map((r) => r.trim()).filter(Boolean))]
    const invalid = clean.find((r) => !isValidRule(r))
    if (invalid) throw new Error(`Regra inválida: "${invalid}".`)
    if (clean.length > 0) permissions[behavior] = clean
    else delete permissions[behavior]
  }
  if (Object.keys(permissions).length > 0) settings['permissions'] = permissions
  else delete settings['permissions']
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(settings, null, 2)}\n`)
}
