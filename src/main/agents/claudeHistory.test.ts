import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { carryClaudeHistory, claudeProjectDir } from './claudeHistory'

describe('carryClaudeHistory', () => {
  it('codifica o caminho como o Claude Code', () => {
    expect(claudeProjectDir('/Users/a/Projetos.nosync/My App', '/c')).toBe(
      '/c/projects/-Users-a-Projetos-nosync-My-App',
    )
  })

  it('copia as conversas para a pasta nova sem sobrescrever as que já existem', () => {
    const config = mkdtempSync(join(tmpdir(), 'clawos-claude-'))
    const from = claudeProjectDir('/velho/app', config)
    const to = claudeProjectDir('/novo/app', config)
    mkdirSync(from, { recursive: true })
    mkdirSync(to, { recursive: true })
    writeFileSync(join(from, 'a.jsonl'), 'antigo')
    writeFileSync(join(from, 'b.jsonl'), 'antigo')
    writeFileSync(join(to, 'b.jsonl'), 'novo')

    carryClaudeHistory('/velho/app', '/novo/app', config)
    expect(readFileSync(join(to, 'a.jsonl'), 'utf8')).toBe('antigo')
    expect(readFileSync(join(to, 'b.jsonl'), 'utf8')).toBe('novo')
    expect(readFileSync(join(from, 'a.jsonl'), 'utf8')).toBe('antigo')
    carryClaudeHistory('/sem/historico', '/novo/app', config)
  })
})
