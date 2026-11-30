import { execFile } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

/**
 * Pasta padrão dos projetos do Clawos: todo projeto novo nasce dentro dela, então o
 * usuário só dá o nome (ou o link do repositório) e o Clawos cuida da pasta.
 *
 * No macOS o padrão é `Documentos/Clawos.nosync`, com um atalho `Documentos/Clawos`:
 * quem usa o iCloud em "Mesa e Documentos" teria os projetos sincronizados (arquivos só
 * na nuvem travam agentes e MCPs); o sufixo `.nosync` tira a pasta da sincronização e o
 * atalho mantém o nome que a pessoa espera ver.
 */
export function defaultProjectsHome(platform = process.platform, home = homedir()): string {
  return join(home, 'Documents', platform === 'darwin' ? 'Clawos.nosync' : 'Clawos')
}

/** Cria a pasta padrão (e o atalho sem `.nosync`, se couber). Nunca apaga nem sobrescreve. */
export function ensureProjectsHome(path: string): void {
  mkdirSync(path, { recursive: true })
  if (!path.endsWith('.nosync')) return
  const alias = path.slice(0, -'.nosync'.length)
  try {
    // Só cria o atalho se não houver nada com esse nome (lstat também vê atalho quebrado).
    lstatSync(alias)
  } catch {
    try {
      symlinkSync(basename(path), alias)
    } catch {
      // Sem o atalho, a pasta continua funcionando pelo nome completo.
    }
  }
}

/** Nome de pasta seguro a partir do nome do projeto (sem barras nem caracteres proibidos). */
export function folderName(name: string): string {
  const clean = name
    .normalize('NFC')
    // Barras, caracteres que o Windows e o macOS não aceitam em nomes, e os de controle.
    .replace(/[/\\:*?"<>|]/g, ' ')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 80)
  if (!clean) throw new Error('Informe um nome para o projeto.')
  return clean
}

/** Caminho livre dentro da pasta padrão: "Loja", depois "Loja 2", "Loja 3"… */
export function freePath(home: string, name: string): string {
  const base = folderName(name)
  for (let n = 1; n < 1000; n++) {
    const candidate = join(home, n === 1 ? base : `${base} ${n}`)
    if (!existsSync(candidate)) return candidate
  }
  throw new Error(`Não foi possível achar um nome livre para "${base}".`)
}

function run(command: string, args: string[], cwd: string, timeout: number): Promise<void> {
  return new Promise((done, fail) => {
    execFile(
      command,
      args,
      { cwd, timeout, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
      (error, _stdout, stderr) => {
        if (!error) return done()
        fail(new Error(String(stderr).trim().split('\n').slice(-3).join(' ') || error.message))
      },
    )
  })
}

/** Cria a pasta de um projeto novo na pasta padrão, já com um repositório git. */
export async function createProjectFolder(home: string, name: string): Promise<string> {
  ensureProjectsHome(home)
  const path = freePath(home, name)
  mkdirSync(path)
  // Sem git instalado o projeto funciona do mesmo jeito (só sem worktrees isoladas).
  await run('git', ['init', '--quiet'], path, 30_000).catch(() => {})
  return path
}

/** Nome do repositório a partir do link: `https://github.com/a/loja.git` → `loja`. */
export function repoName(url: string): string {
  const clean = url
    .trim()
    .replace(/[/\\]+$/, '')
    .replace(/\.git$/i, '')
  const name = clean.split(/[/:]/).pop() ?? ''
  if (!name) throw new Error('Não foi possível tirar o nome do projeto do link do repositório.')
  return name
}

/** Link de repositório aceito: https, ssh, file ou o formato `git@host:dono/repo`. */
export function isRepoUrl(url: string): boolean {
  return /^(https?:\/\/|ssh:\/\/|git:\/\/|file:\/\/)[^\s]+$|^[\w.-]+@[\w.-]+:[^\s]+$/.test(
    url.trim(),
  )
}

/** Clona um repositório para dentro da pasta padrão e devolve a pasta criada. */
export async function cloneProject(home: string, url: string, name?: string): Promise<string> {
  const clean = url.trim()
  if (!isRepoUrl(clean))
    throw new Error('Link de repositório inválido. Use o endereço https ou ssh do repositório.')
  ensureProjectsHome(home)
  const path = freePath(home, name?.trim() || repoName(clean))
  try {
    // `--` impede que um "link" começando com hífen vire opção do git.
    await run('git', ['clone', '--', clean, path], home, 10 * 60_000)
  } catch (error) {
    throw new Error(`Não foi possível clonar o repositório: ${(error as Error).message}`, {
      cause: error,
    })
  }
  return path
}

/** A pasta já fica dentro da pasta padrão? */
export function isInsideHome(home: string, path: string): boolean {
  const root = resolve(home)
  return resolve(path).startsWith(`${root}/`) || resolve(dirname(path)) === root
}

/**
 * Move a pasta de um projeto para dentro da pasta padrão (mesmo disco: é só um rename,
 * nada é copiado). Devolve o novo caminho; não mexe se a pasta já está lá.
 */
export function moveIntoHome(home: string, path: string): string {
  const source = resolve(path)
  if (isInsideHome(home, source)) return source
  if (!existsSync(source)) throw new Error(`Pasta não encontrada: ${source}`)
  ensureProjectsHome(home)
  const target = join(home, basename(source))
  if (existsSync(target))
    throw new Error(`Já existe uma pasta "${basename(source)}" na pasta do Clawos.`)
  try {
    renameSync(source, target)
  } catch (error) {
    throw new Error(
      `Não foi possível mover ${source}: ${(error as Error).message}. Mover entre discos diferentes não é feito automaticamente.`,
      { cause: error },
    )
  }
  return target
}

/** Itens visíveis da pasta padrão (para a tela mostrar se ela já tem projetos). */
export function homeEntries(home: string): string[] {
  try {
    return readdirSync(home).filter((name) => !name.startsWith('.'))
  } catch {
    return []
  }
}
