import { describe, expect, it } from 'vitest'
import type { SessionEvent } from '@shared/types'
import { applyEvent, createChatState, needsUser, type ChatState } from './chat'

const info = {
  id: 's1',
  projectId: 'p1',
  agentId: 'claude' as const,
  cwd: '/w',
  title: 'Nova conversa',
}

function run(...events: SessionEvent[]): ChatState {
  return events.reduce(applyEvent, createChatState(info))
}

describe('applyEvent', () => {
  it('concatena deltas da mesma mensagem e separa mensagens diferentes', () => {
    const state = run(
      { type: 'text_delta', messageId: 'm1', text: 'Olá' },
      { type: 'text_delta', messageId: 'm1', text: ', mundo' },
      { type: 'text_delta', messageId: 'm2', text: 'Outra' },
    )
    expect(state.items).toEqual([
      { kind: 'assistant', id: 'm1', text: 'Olá, mundo' },
      { kind: 'assistant', id: 'm2', text: 'Outra' },
    ])
  })

  it('pensamento intercalado não mistura com texto', () => {
    const state = run(
      { type: 'thought_delta', messageId: 'm1', text: 'pensando' },
      { type: 'text_delta', messageId: 'm1', text: 'resposta' },
    )
    expect(state.items.map((i) => i.kind)).toEqual(['thought', 'assistant'])
  })

  it('cria e atualiza tool calls no lugar', () => {
    const state = run(
      {
        type: 'tool_call_start',
        toolCall: {
          id: 't1',
          title: 'Preparing file…',
          kind: 'edit',
          status: 'pending',
          content: [],
          locations: [],
        },
      },
      { type: 'text_delta', messageId: 'm1', text: 'x' },
      {
        type: 'tool_call_update',
        toolCallId: 't1',
        patch: { title: 'Write hello.ts', status: 'completed' },
      },
    )
    expect(state.items[0]).toMatchObject({
      kind: 'tool',
      toolCall: { title: 'Write hello.ts', status: 'completed', kind: 'edit' },
    })
    expect(state.items).toHaveLength(2)
  })

  it('registra o pedido de permissão e sua resolução', () => {
    const state = run(
      {
        type: 'permission_request',
        requestId: 'p1',
        toolCallId: 't1',
        title: 'Write hello.ts',
        options: [{ id: 'allow', name: 'Yes', kind: 'allow_once' }],
      },
      { type: 'permission_resolved', requestId: 'p1', optionId: 'allow' },
    )
    expect(state.items[0]).toMatchObject({ kind: 'permission', resolution: 'allow' })
  })

  it('pedido de chave guarda só o nome e registra o desfecho', () => {
    const pending = run({
      type: 'secret_request',
      requestId: 'k1',
      name: 'API_KEY',
      reason: 'Enviar e-mails',
    })
    expect(pending.items[0]).toEqual({
      kind: 'secret',
      id: 'k1',
      name: 'API_KEY',
      reason: 'Enviar e-mails',
      where: undefined,
    })
    const saved = applyEvent(pending, {
      type: 'secret_resolved',
      requestId: 'k1',
      outcome: 'saved',
      scope: 'global',
    })
    expect(saved.items[0]).toMatchObject({ kind: 'secret', outcome: 'saved', scope: 'global' })
  })

  it('pergunta do agente guarda as opções e a resposta', () => {
    const asked = run({
      type: 'question_request',
      requestId: 'q1',
      question: 'Qual banco usar?',
      options: ['Postgres', 'SQLite'],
    })
    expect(asked.items[0]).toEqual({
      kind: 'question',
      id: 'q1',
      question: 'Qual banco usar?',
      options: ['Postgres', 'SQLite'],
    })
    const answered = applyEvent(asked, {
      type: 'question_resolved',
      requestId: 'q1',
      answer: 'SQLite',
    })
    expect(answered.items[0]).toMatchObject({ answer: 'SQLite' })
  })

  it('só o que trava o agente conta como pendente; entrega pronta não', () => {
    const base = {
      id: 'x',
      sessionId: 's',
      projectId: 'p',
      sessionTitle: 't',
      agentId: 'claude' as const,
      at: 1,
    }
    expect(needsUser({ ...base, report: { status: 'done', summary: 'feito' } })).toBe(false)
    expect(needsUser({ ...base, report: { status: 'blocked', summary: 'sem acesso' } })).toBe(true)
    expect(
      needsUser({ ...base, item: { kind: 'question', id: 'q', question: '?', options: [] } }),
    ).toBe(true)
  })

  it('mantém um único plano atualizado', () => {
    const state = run(
      { type: 'plan', entries: [{ content: 'a', status: 'pending', priority: 'high' }] },
      { type: 'plan', entries: [{ content: 'a', status: 'completed', priority: 'high' }] },
    )
    expect(state.items).toHaveLength(1)
    expect(state.items[0]).toMatchObject({ kind: 'plan', entries: [{ status: 'completed' }] })
  })

  it('mostra aviso ao interromper, mas não ao terminar normalmente', () => {
    expect(run({ type: 'turn_end', stopReason: 'end_turn' }).items).toHaveLength(0)
    expect(run({ type: 'turn_end', stopReason: 'cancelled' }).items[0]).toMatchObject({
      kind: 'notice',
      text: 'Interrompido.',
    })
  })

  it('status_change só altera o status', () => {
    expect(run({ type: 'status_change', status: 'working' }).status).toBe('working')
  })
})
