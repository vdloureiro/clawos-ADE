import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ChatItem } from '@shared/chat'
import { openDatabase } from '../db'
import { ProjectManager } from '../projects/ProjectManager'
import { SessionRepo } from './SessionRepo'

describe('SessionRepo', () => {
  it('cria, lista, atualiza e persiste o histórico', () => {
    const db = openDatabase(':memory:')
    const project = new ProjectManager(db).add(mkdtempSync(join(tmpdir(), 'clawos-test-')))
    const repo = new SessionRepo(db)

    repo.create({ id: 's1', projectId: project.id, agentId: 'claude', title: 'Nova conversa' })
    repo.update('s1', { title: 'Criar hello.ts', acpSessionId: 'acp-1' })

    const items: ChatItem[] = [
      { kind: 'user', id: 'u1', text: 'oi' },
      {
        kind: 'tool',
        id: 't1',
        toolCall: {
          id: 't1',
          title: 'Write a.ts',
          kind: 'edit',
          status: 'completed',
          content: [],
          locations: [],
        },
      },
      { kind: 'assistant', id: 'm1', text: 'feito' },
    ]
    repo.saveItems('s1', items)
    repo.saveItems('s1', items) // regravar não duplica

    expect(repo.loadItems('s1')).toEqual(items)
    const kinds = db.prepare('SELECT kind, role FROM messages ORDER BY seq').all()
    expect(kinds).toEqual([
      { kind: 'text', role: 'user' },
      { kind: 'tool_call', role: 'assistant' },
      { kind: 'text', role: 'assistant' },
    ])

    const stored = repo.get('s1')
    expect(stored.acpSessionId).toBe('acp-1')
    expect(stored.summary).toMatchObject({
      title: 'Criar hello.ts',
      cwd: project.path,
      live: false,
    })
    expect(repo.list(project.id)).toHaveLength(1)

    repo.delete('s1')
    expect(repo.list(project.id)).toHaveLength(0)
    expect(repo.loadItems('s1')).toEqual([])
  })

  it('grava só o que mudou durante o streaming, sem perder nada', () => {
    const db = openDatabase(':memory:')
    const project = new ProjectManager(db).add(mkdtempSync(join(tmpdir(), 'clawos-test-')))
    const repo = new SessionRepo(db)
    repo.create({ id: 's1', projectId: project.id, agentId: 'claude', title: 'Nova conversa' })
    const changes = () => (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n

    const user: ChatItem = { kind: 'user', id: 'u1', text: 'oi' }
    let items: ChatItem[] = [user, { kind: 'assistant', id: 'm1', text: 'Ol' }]
    repo.saveItems('s1', items)

    // Só a última mensagem cresceu: uma linha gravada, não a conversa inteira.
    let before = changes()
    items = [user, { kind: 'assistant', id: 'm1', text: 'Olá!' }]
    repo.saveItems('s1', items)
    expect(changes() - before).toBe(1)
    expect(repo.loadItems('s1')).toEqual(items)

    // Item novo no fim + troca no meio.
    before = changes()
    items = [
      { kind: 'user', id: 'u1', text: 'oi (editado)' },
      items[1]!,
      { kind: 'notice', id: 'n1', text: 'aviso' },
    ]
    repo.saveItems('s1', items)
    expect(changes() - before).toBe(2)
    expect(repo.loadItems('s1')).toEqual(items)

    // Conversa encolheu: as posições que sobraram somem do banco.
    items = [items[0]!]
    repo.saveItems('s1', items)
    expect(repo.loadItems('s1')).toEqual(items)

    // Outra instância (app reaberto) não conhece o estado e regrava tudo corretamente.
    const fresh: ChatItem[] = [{ kind: 'user', id: 'u9', text: 'novo começo' }]
    new SessionRepo(db).saveItems('s1', fresh)
    expect(repo.loadItems('s1')).toEqual(fresh)
  })
})
