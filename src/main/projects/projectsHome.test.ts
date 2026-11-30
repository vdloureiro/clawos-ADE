import { existsSync, lstatSync, mkdirSync, mkdtempSync, readlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  cloneProject,
  createProjectFolder,
  defaultProjectsHome,
  ensureProjectsHome,
  folderName,
  freePath,
  isInsideHome,
  isRepoUrl,
  moveIntoHome,
  repoName,
} from './projectsHome'

const tmp = () => mkdtempSync(join(tmpdir(), 'clawos-home-'))

describe('pasta padrão dos projetos', () => {
  it('no macOS fica fora do iCloud (.nosync), com o atalho de nome simples', () => {
    expect(defaultProjectsHome('darwin', '/Users/a')).toBe('/Users/a/Documents/Clawos.nosync')
    expect(defaultProjectsHome('win32', '/Users/a')).toBe('/Users/a/Documents/Clawos')
    const home = join(tmp(), 'Clawos.nosync')
    ensureProjectsHome(home)
    ensureProjectsHome(home) // de novo não quebra
    const alias = join(home, '..', 'Clawos')
    expect(lstatSync(alias).isSymbolicLink()).toBe(true)
    expect(readlinkSync(alias)).toBe('Clawos.nosync')
  })

  it('não troca por atalho uma pasta que já existe com o nome simples', () => {
    const base = tmp()
    mkdirSync(join(base, 'Clawos'))
    ensureProjectsHome(join(base, 'Clawos.nosync'))
    expect(lstatSync(join(base, 'Clawos')).isDirectory()).toBe(true)
  })

  it('limpa o nome da pasta e acha um caminho livre', () => {
    expect(folderName('  Loja: Nova/2026?  ')).toBe('Loja Nova 2026')
    expect(folderName('..oculto..')).toBe('oculto')
    expect(() => folderName(' / ')).toThrow(/nome/)
    const home = tmp()
    expect(freePath(home, 'Loja')).toBe(join(home, 'Loja'))
    mkdirSync(join(home, 'Loja'))
    expect(freePath(home, 'Loja')).toBe(join(home, 'Loja 2'))
  })

  it('cria a pasta do projeto novo com git', async () => {
    const home = join(tmp(), 'Clawos')
    const path = await createProjectFolder(home, 'Site da Clínica')
    expect(path).toBe(join(home, 'Site da Clínica'))
    expect(existsSync(join(path, '.git'))).toBe(true)
    expect(await createProjectFolder(home, 'Site da Clínica')).toBe(join(home, 'Site da Clínica 2'))
  })

  it('reconhece links de repositório e tira o nome do projeto deles', () => {
    expect(isRepoUrl('https://github.com/a/loja.git')).toBe(true)
    expect(isRepoUrl('git@github.com:a/loja.git')).toBe(true)
    expect(isRepoUrl('--upload-pack=x')).toBe(false)
    expect(isRepoUrl('minha loja')).toBe(false)
    expect(repoName('https://github.com/a/loja.git')).toBe('loja')
    expect(repoName('git@github.com:a/Meu-App/')).toBe('Meu-App')
  })

  it('clona um repositório para a pasta padrão e explica quando falha', async () => {
    const origin = tmp()
    const home = join(tmp(), 'Clawos')
    await createProjectFolder(origin, 'origem')
    const source = join(origin, 'origem')
    writeFileSync(join(source, 'a.txt'), 'oi')
    const { execFileSync } = await import('node:child_process')
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: source })
    git('add', '.')
    git('commit', '-qm', 'início')
    const path = await cloneProject(home, `file://${source}`, 'copia')
    expect(path).toBe(join(home, 'copia'))
    expect(existsSync(join(path, 'a.txt'))).toBe(true)
    await expect(cloneProject(home, 'file:///nao/existe/repo.git')).rejects.toThrow(/clonar/)
    await expect(cloneProject(home, 'nada disso')).rejects.toThrow(/inválido/)
  })

  it('move a pasta para a pasta padrão sem sobrescrever nada', () => {
    const outside = tmp()
    const home = join(tmp(), 'Clawos')
    mkdirSync(join(outside, 'Blog'))
    writeFileSync(join(outside, 'Blog', 'x.txt'), '1')
    const moved = moveIntoHome(home, join(outside, 'Blog'))
    expect(moved).toBe(join(home, 'Blog'))
    expect(existsSync(join(moved, 'x.txt'))).toBe(true)
    expect(existsSync(join(outside, 'Blog'))).toBe(false)
    // Já está lá: não mexe.
    expect(moveIntoHome(home, moved)).toBe(moved)
    expect(isInsideHome(home, join(home, 'Cliente', 'site'))).toBe(true)
    mkdirSync(join(outside, 'Blog'))
    expect(() => moveIntoHome(home, join(outside, 'Blog'))).toThrow(/Já existe/)
  })
})
