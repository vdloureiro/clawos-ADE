import { cpSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Pasta onde o Claude Code guarda as conversas de um diretório de trabalho. */
export function claudeProjectDir(cwd: string, configDir: string): string {
  return join(configDir, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
}

/**
 * O Claude Code procura a conversa a retomar pela pasta de trabalho. Quando o projeto muda
 * de lugar, copia as conversas da pasta antiga para a nova, para o chat continuar com o
 * contexto. Copia (não move) e nunca sobrescreve: nada se perde se algo der errado.
 */
export function carryClaudeHistory(
  from: string,
  to: string,
  configDir = process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude'),
): void {
  const source = claudeProjectDir(from, configDir)
  if (!existsSync(source)) return
  try {
    cpSync(source, claudeProjectDir(to, configDir), {
      recursive: true,
      force: false,
      errorOnExist: false,
    })
  } catch {
    // Sem as conversas copiadas, o chat só continua numa sessão nova do agente.
  }
}
