import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

/** Nome de variável de ambiente válido (`API_KEY`, `NEXT_PUBLIC_URL`). */
export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/** Valor no formato do .env: entre aspas quando tem espaço, `#`, aspas ou quebra de linha. */
export function quoteEnvValue(value: string): string {
  if (/^[^\s#"'`$\\]+$/.test(value)) return value
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/\n/g, '\\n')}"`
}

/**
 * Atualiza o conteúdo de um .env: troca o valor das variáveis que já existem (mantendo a
 * posição) e acrescenta as novas no fim. Comentários e outras variáveis ficam intactos.
 */
export function mergeEnv(content: string, values: Record<string, string>): string {
  const pending = new Map(Object.entries(values))
  const lines = content.split('\n').map((line) => {
    const name = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1]
    if (name === undefined || !pending.has(name)) return line
    const next = `${name}=${quoteEnvValue(pending.get(name)!)}`
    pending.delete(name)
    return next
  })
  if (pending.size === 0) return lines.join('\n')
  while (lines.length > 0 && lines.at(-1) === '') lines.pop()
  for (const [name, value] of pending) lines.push(`${name}=${quoteEnvValue(value)}`)
  return lines.join('\n') + '\n'
}

/** Caminho dentro de `root`, ou erro (o agente não escolhe onde o Clawos escreve chaves). */
export function resolveInside(root: string, file: string): string {
  const target = isAbsolute(file) ? resolve(file) : resolve(root, file)
  const rel = relative(resolve(root), target)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel))
    throw new Error(`O arquivo precisa ficar dentro da pasta da conversa: ${file}`)
  return target
}

/** Garante que o arquivo de chaves não vai para o git. Retorna true se alterou o .gitignore. */
export function ensureIgnored(root: string, target: string): boolean {
  const rel = relative(resolve(root), target).split(sep).join('/')
  const path = join(root, '.gitignore')
  const current = existsSync(path) ? readFileSync(path, 'utf8') : ''
  const entries = current.split('\n').map((l) => l.trim())
  const name = rel.split('/').pop()!
  // Já coberto por uma regra comum (`.env`, `/.env`, `.env*`, `*.env`, o caminho exato).
  const covered = entries.some(
    (e) =>
      e === rel ||
      e === `/${rel}` ||
      e === name ||
      (e === '.env*' && name.startsWith('.env')) ||
      (e === '.env.*' && name.startsWith('.env.')) ||
      (e === '*.env' && name.endsWith('.env')),
  )
  if (covered) return false
  const prefix = current === '' || current.endsWith('\n') ? current : `${current}\n`
  writeFileSync(path, `${prefix}# Chaves gravadas pelo Clawos\n/${rel}\n`)
  return true
}

/**
 * Grava variáveis num arquivo .env dentro de `root`, mesclando com o que já existe, e
 * protege o arquivo no .gitignore. Só os nomes voltam para quem chamou.
 */
export function writeEnvFile(
  root: string,
  file: string,
  values: Record<string, string>,
): { path: string; written: string[]; gitignoreUpdated: boolean } {
  for (const name of Object.keys(values))
    if (!ENV_NAME.test(name)) throw new Error(`Nome de variável inválido: ${name}`)
  const target = resolveInside(root, file)
  mkdirSync(dirname(target), { recursive: true })
  const current = existsSync(target) ? readFileSync(target, 'utf8') : ''
  writeFileSync(target, mergeEnv(current, values), { mode: 0o600 })
  return {
    path: relative(resolve(root), target),
    written: Object.keys(values),
    gitignoreUpdated: ensureIgnored(root, target),
  }
}
