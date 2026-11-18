import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { permissionPaths, readPermissions, savePermissions } from './claudePermissions'

const temp = () => mkdtempSync(join(tmpdir(), 'clawos-perms-'))

describe('permissões do Claude', () => {
  it('lê as regras dos três arquivos; o global só vale se o projeto herdar ~/.claude', () => {
    const cwd = temp()
    const config = temp()
    mkdirSync(join(cwd, '.claude'))
    writeFileSync(
      join(cwd, '.claude', 'settings.local.json'),
      JSON.stringify({ permissions: { allow: ['Bash(npm test)'], deny: ['Read(./.env)'] } }),
    )
    writeFileSync(join(config, 'settings.json'), '{ quebrado')

    const files = readPermissions(cwd, false, config)
    expect(files.map((f) => f.scope)).toEqual(['local', 'project', 'user'])
    expect(files[0]!.rules).toEqual({ allow: ['Bash(npm test)'], ask: [], deny: ['Read(./.env)'] })
    expect(files[1]!.rules.allow).toEqual([])
    expect(files[2]).toMatchObject({ active: false, error: expect.stringMatching(/JSON inválido/) })
    expect(readPermissions(cwd, true, config)[2]!.active).toBe(true)
  })

  it('grava as regras mantendo o resto das configurações', () => {
    const cwd = temp()
    const file = permissionPaths(cwd).project
    mkdirSync(join(cwd, '.claude'))
    writeFileSync(
      file,
      JSON.stringify({ model: 'opus', permissions: { defaultMode: 'plan', allow: ['Edit'] } }),
    )

    savePermissions(cwd, 'project', {
      allow: ['Edit', ' Bash(git status) ', 'Edit'],
      ask: [],
      deny: [],
    })
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      model: 'opus',
      permissions: { defaultMode: 'plan', allow: ['Edit', 'Bash(git status)'] },
    })

    savePermissions(cwd, 'local', { allow: [], ask: ['mcp__github'], deny: [] })
    expect(JSON.parse(readFileSync(permissionPaths(cwd).local, 'utf8'))).toEqual({
      permissions: { ask: ['mcp__github'] },
    })
    expect(() => savePermissions(cwd, 'local', { allow: ['rm -rf'], ask: [], deny: [] })).toThrow(
      /Regra inválida/,
    )
  })

  it('não mexe num arquivo com JSON inválido', () => {
    const cwd = temp()
    const file = permissionPaths(cwd).local
    mkdirSync(join(cwd, '.claude'))
    writeFileSync(file, '{ quebrado')
    expect(() => savePermissions(cwd, 'local', { allow: ['Edit'], ask: [], deny: [] })).toThrow(
      /JSON inválido/,
    )
    expect(readFileSync(file, 'utf8')).toBe('{ quebrado')
  })
})
