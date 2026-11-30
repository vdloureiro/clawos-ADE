import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAESTRO_PROJECT } from '@shared/org'
import type { SessionRole } from '@shared/types'
import { openDatabase } from '../db'
import { ProjectManager } from '../projects/ProjectManager'
import type { SessionManager } from '../sessions/SessionManager'
import { SessionRepo } from '../sessions/SessionRepo'
import { OrgManager } from './OrgManager'
import { orgTools } from './orgTools'

function setup() {
  const db = openDatabase(':memory:')
  const projects = new ProjectManager(db)
  const repo = new SessionRepo(db)
  const loja = projects.add(mkdtempSync(join(tmpdir(), 'clawos-loja-')))
  const blog = projects.add(mkdtempSync(join(tmpdir(), 'clawos-blog-')))
  projects.update(loja.id, { name: 'Loja' })
  projects.update(blog.id, { name: 'Blog' })
  const sent: { to: string; text: string }[] = []
  let n = 0
  // Sessões de mentira: criam a linha no banco e registram o que foi entregue.
  const sessions = {
    create: (
      projectId: string,
      _agent: undefined,
      _mode: string,
      options: { title?: string; role?: SessionRole; roleName?: string },
    ) => {
      const id = `s${++n}`
      repo.create({ id, projectId, agentId: 'claude', title: options.title ?? 'x', ...options })
      return Promise.resolve(repo.get(id).summary)
    },
    enqueue: (id: string, text: string) => void sent.push({ to: id, text }),
    statusOf: () => ({ status: 'ready' as const, live: true, report: null }),
  } as unknown as SessionManager
  const org = new OrgManager({
    projects,
    sessions,
    repo,
    dataDir: mkdtempSync(join(tmpdir(), 'clawos-data-')),
  })
  const name = (sessionId: string) => {
    const { summary } = repo.get(sessionId)
    return `${projects.get(summary.projectId).name}/${summary.roleName}`
  }
  return { org, projects, repo, sent, name, loja, blog }
}

describe('OrgManager', () => {
  it('o maestro vive num projeto interno, fora da lista do usuário, e é um só', async () => {
    const { org, projects } = setup()
    const first = await org.maestro()
    expect(first).toMatchObject({ projectId: MAESTRO_PROJECT, role: 'maestro' })
    expect((await org.maestro()).id).toBe(first.id)
    expect(projects.list().map((p) => p.name)).toEqual(['Loja', 'Blog'])
    expect(org.overview().maestroSessionId).toBe(first.id)
  })

  it('delegar cria o gerente uma vez e entrega pedidos de projetos diferentes sem esperar', async () => {
    const { org, sent, name } = setup()
    await org.delegate('loja', 'Adicionar cupom de desconto')
    await org.delegate('Blog', 'Publicar o post de dezembro')
    await org.delegate('Loja', 'Corrigir o frete')
    expect(sent.map((m) => `${name(m.to)}: ${m.text.split('\n')[1]}`)).toEqual([
      'Loja/Gerente: Adicionar cupom de desconto',
      'Blog/Gerente: Publicar o post de dezembro',
      'Loja/Gerente: Corrigir o frete',
    ])
    expect(sent[0]!.to).toBe(sent[2]!.to)
    await expect(org.delegate('Inexistente', 'x')).rejects.toThrow(/Projetos: Loja, Blog/)
  })

  it('o gerente distribui para agentes fixos por função, reaproveitando quem já existe', async () => {
    const { org, sent, loja } = setup()
    const manager = await org.manager(loja.id)
    await org.assign(manager.id, 'Front-end', 'Criar o campo de cupom')
    await org.assign(manager.id, 'front-end ', 'Ajustar o espaçamento')
    await org.assign(manager.id, 'Back-end', 'Validar o cupom')
    expect(new Set(sent.map((m) => m.to)).size).toBe(2)
    expect(org.team(loja.id).map((a) => a.name)).toEqual(['Gerente', 'Front-end', 'Back-end'])
    // "Gerente" como função cai no próprio gerente, não cria outro.
    expect((await org.agent(loja.id, 'gerente')).id).toBe(manager.id)
  })

  it('relato do agente sobe só para o gerente; o do gerente vai ao maestro e ao usuário', async () => {
    const { org, sent, name, loja } = setup()
    const maestro = await org.maestro()
    const manager = await org.manager(loja.id)
    await org.assign(manager.id, 'Testes', 'Rodar a suíte')
    const tester = sent.at(-1)!.to
    sent.length = 0

    expect(org.report(tester, { status: 'done', summary: '42 testes passam' })).toBe('internal')
    expect(sent).toEqual([
      { to: manager.id, text: 'Relato de agente de Testes: concluiu.\n42 testes passam' },
    ])

    sent.length = 0
    expect(org.report(manager.id, { status: 'blocked', summary: 'Sem acesso ao banco' })).toBe(
      'user',
    )
    expect(sent[0]!.to).toBe(maestro.id)
    expect(sent[0]!.text).toContain('Gerente do projeto "Loja": está travado')
    expect(name(manager.id)).toBe('Loja/Gerente')
    // Conversa avulsa e o próprio maestro não sobem para ninguém.
    expect(org.report(maestro.id, { status: 'done', summary: 'x' })).toBe('user')
  })

  it('cada papel recebe as instruções dele', async () => {
    const { org, loja } = setup()
    expect(org.brief(await org.maestro())).toContain('despachar, não executar')
    expect(org.brief(await org.manager(loja.id))).toContain('Gerente do projeto "Loja"')
    expect(org.brief(await org.agent(loja.id, 'Revisor'))).toContain('agente de Revisor')
  })
})

describe('ferramentas do organograma', () => {
  it('propose_plan devolve aprovação, recusa ou os ajustes pedidos', async () => {
    const { org, loja } = setup()
    let answer: string | null = 'Aprovar o plano'
    const asked: unknown[] = []
    const tools = orgTools({
      org,
      caller: () => ({ role: 'manager', projectId: loja.id }),
      askUser: (_id, question) => {
        asked.push(question)
        return Promise.resolve(answer)
      },
    })
    const propose = tools.manager.find((t) => t.name === 'propose_plan')!
    const run = () =>
      propose.run({ request: 'Cupom', plan: '1. Front\n2. Back' }, { sessionId: 'm' })
    expect(await run()).toMatch(/Plano aprovado/)
    expect(asked[0]).toMatchObject({
      context: '1. Front\n2. Back',
      options: ['Aprovar o plano', 'Não fazer'],
    })
    answer = 'Não fazer'
    expect(await run()).toMatch(/decidiu não fazer/)
    answer = 'Sem o back-end por enquanto'
    expect(await run()).toMatch(/ajustes no plano: Sem o back-end/)
  })

  it('o maestro vê o organograma em texto', async () => {
    const { org, loja } = setup()
    const manager = await org.manager(loja.id)
    await org.assign(manager.id, 'Front-end', 'x')
    const tools = orgTools({
      org,
      caller: () => ({ role: 'maestro', projectId: MAESTRO_PROJECT }),
      askUser: () => Promise.resolve(null),
    })
    const text = await tools.maestro
      .find((t) => t.name === 'org_overview')!
      .run({}, { sessionId: 'x' })
    expect(text).toContain('Projeto "Loja":\n- Gerente: livre\n- Front-end: livre')
    expect(text).toContain('Projeto "Blog":\n- (nenhum agente ainda')
  })
})
