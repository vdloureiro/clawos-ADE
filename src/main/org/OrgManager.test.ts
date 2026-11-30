import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAESTRO_PROJECT } from '@shared/org'
import type { StatusReport } from '@shared/chat'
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
  const working = new Set<string>()
  const cancelled: string[] = []
  const cleared: string[] = []
  const flushes: number[] = []
  const delivered: { id: string; report: StatusReport }[] = []
  const created: { name: string; gitUrl?: string }[] = []
  const clock = { now: 1_000_000, timers: [] as { at: number; fn: () => void }[] }
  let n = 0
  // Sessões de mentira: criam a linha no banco e registram o que foi entregue.
  const sessions = {
    create: (
      projectId: string,
      agent: 'claude' | 'codex' | undefined,
      _mode: string,
      options: { title?: string; role?: SessionRole; roleName?: string },
    ) => {
      const id = `s${++n}`
      repo.create({
        id,
        projectId,
        agentId: agent ?? 'claude',
        title: options.title ?? 'x',
        ...options,
      })
      return Promise.resolve(repo.get(id).summary)
    },
    enqueue: (id: string, text: string) => void sent.push({ to: id, text }),
    statusOf: (id: string) => ({
      status: working.has(id) ? ('working' as const) : ('ready' as const),
      live: true,
      report: null,
    }),
    cancel: (id: string) => {
      cancelled.push(id)
      working.delete(id)
      return Promise.resolve()
    },
    clearInbox: (id: string) => void cleared.push(id),
    setReport: (id: string, report: StatusReport) => void delivered.push({ id, report }),
    flushInboxes: () => void flushes.push(1),
  } as unknown as SessionManager
  const org = new OrgManager({
    projects,
    sessions,
    repo,
    dataDir: mkdtempSync(join(tmpdir(), 'clawos-data-')),
    createFolder: (name, gitUrl) => {
      created.push({ name, gitUrl })
      return Promise.resolve(mkdtempSync(join(tmpdir(), 'clawos-novo-')))
    },
    now: () => clock.now,
    schedule: (fn, ms) => {
      const timer = { at: clock.now + ms, fn }
      clock.timers.push(timer)
      return { cancel: () => void clock.timers.splice(clock.timers.indexOf(timer), 1) }
    },
  })
  const name = (sessionId: string) => {
    const { summary } = repo.get(sessionId)
    return `${projects.get(summary.projectId).name}/${summary.roleName}`
  }
  return {
    org,
    projects,
    repo,
    sent,
    name,
    loja,
    blog,
    working,
    cancelled,
    cleared,
    flushes,
    clock,
    created,
    delivered,
  }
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
    const { org, sent, name, loja, delivered } = setup()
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
    // O relato do gerente é publicado pelo organograma: caixa de decisões e maestro.
    expect(org.report(manager.id, { status: 'blocked', summary: 'Sem acesso ao banco' })).toBe(
      'internal',
    )
    expect(delivered.at(-1)).toMatchObject({ id: manager.id, report: { status: 'blocked' } })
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
    expect(org.brief(await org.agent(loja.id, 'Testes'))).toContain('agente de Testes')
  })
})

describe('pausas e limites', () => {
  it('pausar um projeto interrompe quem trabalha e segura só a fila dele', async () => {
    const { org, sent, loja, blog, working, cancelled, flushes } = setup()
    const lojaMgr = await org.manager(loja.id)
    const blogMgr = await org.manager(blog.id)
    const maestro = await org.maestro()
    working.add(lojaMgr.id)

    org.pause(loja.id, true)
    expect(cancelled).toEqual([lojaMgr.id])
    expect(org.held(lojaMgr.id)).toBe(true)
    expect(org.held(blogMgr.id)).toBe(false)
    // O maestro nunca fica segurado por pausa: é por ele que se manda retomar.
    expect(org.held(maestro.id)).toBe(false)
    expect(org.state()).toEqual({ pausedAll: false, pausedProjects: [loja.id], limitUntil: null })

    sent.length = 0
    org.pause(loja.id, false)
    expect(org.held(lojaMgr.id)).toBe(false)
    // Quem foi interrompido no meio recebe o "continue"; as filas voltam a andar.
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ to: lojaMgr.id })
    expect(sent[0]!.text).toContain('Continue de onde parou')
    expect(flushes).toHaveLength(1)
  })

  it('pausar tudo vale para todos os projetos; encerrar para e esvazia as filas', async () => {
    const { org, loja, blog, working, cancelled, cleared, sent } = setup()
    const lojaMgr = await org.manager(loja.id)
    const blogMgr = await org.manager(blog.id)
    await org.assign(lojaMgr.id, 'Front-end', 'x')
    const front = sent.at(-1)!.to
    org.pause(null, true)
    expect([lojaMgr.id, blogMgr.id, front].map((id) => org.held(id))).toEqual([true, true, true])
    org.pause(null, false)
    expect(org.held(blogMgr.id)).toBe(false)

    working.add(front)
    sent.length = 0
    org.stop(loja.id)
    expect(cancelled).toContain(front)
    expect(cleared.sort()).toEqual([front, lojaMgr.id].sort())
    // Encerrar não manda ninguém continuar.
    expect(sent).toEqual([])
  })

  it('limite da assinatura segura todo o time, inclusive o maestro, e retoma na hora marcada', async () => {
    const { org, loja, sent, flushes, clock } = setup()
    const maestro = await org.maestro()
    const mgr = await org.manager(loja.id)
    const until = clock.now + 30 * 60_000

    org.limitHit(mgr.id, until)
    expect(org.state().limitUntil).toBe(until)
    expect(org.held(mgr.id)).toBe(true)
    expect(org.held(maestro.id)).toBe(true)
    // Um segundo aviso com horário anterior não encurta a espera.
    org.limitHit(mgr.id, until - 60_000)
    expect(clock.timers).toHaveLength(1)

    sent.length = 0
    clock.now = until
    clock.timers[0]!.fn()
    expect(org.state().limitUntil).toBeNull()
    expect(org.held(mgr.id)).toBe(false)
    expect(sent.map((m) => m.to)).toEqual([mgr.id])
    expect(flushes.length).toBeGreaterThan(0)
  })

  it('retomar o limite antes da hora funciona e conversas avulsas nunca são seguradas', async () => {
    const { org, repo, loja, clock } = setup()
    const mgr = await org.manager(loja.id)
    repo.create({ id: 'avulsa', projectId: loja.id, agentId: 'claude', title: 'Conversa' })
    org.limitHit(mgr.id, clock.now + 60_000)
    org.pause(null, true)
    expect(org.held('avulsa')).toBe(false)
    org.resumeLimit()
    expect(org.state().limitUntil).toBeNull()
    // O projeto continua pausado pelo usuário.
    expect(org.held(mgr.id)).toBe(true)
  })
})

describe('teto do time', () => {
  it('sem plano, um agente é livre; o segundo precisa de aprovação', () => {
    const { org, loja } = setup()
    expect(org.teamAllows(loja.id, 'Front-end')).toBe(true)
    expect(org.teamAllows(loja.id, 'front-end')).toBe(true)
    expect(org.teamAllows(loja.id, 'Back-end')).toBe(false)
    org.extendTeam(loja.id, 'Back-end')
    expect(org.teamAllows(loja.id, 'Back-end')).toBe(true)
    expect(org.teamSize(loja.id)).toBe(2)
  })

  it('com plano aprovado, só as funções dele; o pedido concluído zera o time', async () => {
    const { org, loja } = setup()
    const mgr = await org.manager(loja.id)
    org.approveTeam(loja.id, ['Front-end', 'Testes'])
    expect(org.teamAllows(loja.id, 'testes')).toBe(true)
    expect(org.teamAllows(loja.id, 'Revisor')).toBe(false)
    org.report(mgr.id, { status: 'done', summary: 'feito' })
    expect(org.teamSize(loja.id)).toBe(0)
    expect(org.teamAllows(loja.id, 'Revisor')).toBe(true)
  })

  it('assign fora do time pergunta ao usuário e respeita a resposta', async () => {
    const { org, loja, sent } = setup()
    const mgr = await org.manager(loja.id)
    let answer: string | null = 'Não acrescentar'
    const asked: string[] = []
    const tools = orgTools({
      org,
      caller: () => ({ role: 'manager', projectId: loja.id }),
      askUser: (_id, q) => {
        asked.push(q.question)
        return Promise.resolve(answer)
      },
    })
    const assign = tools.manager.find((t) => t.name === 'assign')!
    const run = (role: string) =>
      Promise.resolve(assign.run({ role, task: 'x' }, { sessionId: mgr.id }))
    org.approveTeam(loja.id, ['Front-end'])
    expect(await run('Front-end')).toMatch(/Tarefa entregue/)
    expect(asked).toEqual([])
    sent.length = 0
    expect(await run('Revisor')).toMatch(/não liberou/)
    expect(asked).toEqual(['Acrescentar o agente de Revisor ao time?'])
    expect(sent).toEqual([])
    answer = 'Permitir'
    expect(await run('Revisor')).toMatch(/Tarefa entregue/)
    expect(sent).toHaveLength(1)
  })
})

describe('criar projetos', () => {
  it('o maestro cria o projeto só com a autorização do usuário', async () => {
    const { org, projects, created } = setup()
    let answer: string | null = 'Não criar'
    const asked: { question: string; context?: string }[] = []
    const tools = orgTools({
      org,
      caller: () => ({ role: 'maestro', projectId: MAESTRO_PROJECT }),
      askUser: (_id, q) => {
        asked.push(q)
        return Promise.resolve(answer)
      },
    })
    const create = tools.maestro.find((t) => t.name === 'create_project')!
    const run = (args: Record<string, unknown>) =>
      Promise.resolve(create.run(args, { sessionId: 'm' }))

    expect(await run({ name: 'Site Novo', reason: 'Pedido não cabe em nenhum projeto' })).toMatch(
      /não autorizou/,
    )
    expect(created).toEqual([])
    expect(asked[0]!.question).toBe('Criar o projeto "Site Novo"?')

    answer = 'Criar projeto'
    const text = await run({
      name: 'Site Novo',
      git_url: 'https://github.com/a/site.git',
      reason: 'x',
    })
    expect(text).toMatch(/Projeto "Site Novo" criado/)
    expect(created).toEqual([{ name: 'Site Novo', gitUrl: 'https://github.com/a/site.git' }])
    expect(asked[1]!.context).toContain('clone de https://github.com/a/site.git')
    const project = projects.list().find((p) => p.name === 'Site Novo')!
    // Nasce autônomo com limites, pronto para o gerente trabalhar sem pedir a cada passo.
    expect(projects.readConfig(project.path).config.autonomy).toEqual({ level: 'limited' })
    // E já dá para delegar.
    expect(await org.delegate('Site Novo', 'Montar a home')).toMatch(
      /Gerente do projeto "Site Novo"/,
    )
  })

  it('uma autorização monta o projeto inteiro: conexões, subdomínio, e-mail e o primeiro pedido', async () => {
    const { org, projects, sent, name } = setup()
    const asked: { question: string; context?: string }[] = []
    const hosting: string[] = []
    const tools = orgTools({
      org,
      caller: () => ({ role: 'maestro', projectId: MAESTRO_PROJECT }),
      askUser: (_id, q) => {
        asked.push(q)
        return Promise.resolve('Criar projeto')
      },
      setup: {
        connections: () => [
          { id: 'github', name: 'GitHub', description: 'Repositórios', global: true },
          { id: 'playwright', name: 'Playwright', description: 'Navegador', global: false },
          { id: 'vercel', name: 'Vercel', description: 'Deploys', global: false },
        ],
        buildConnection: (id) => ({ name: id, server: { command: 'npx', args: ['-y', id] } }),
        hosting: () => Promise.resolve({ domains: ['exemplo.com', 'outro.com.br'] }),
        createSubdomain: (label, domain) => {
          hosting.push(`sub:${label}.${domain}`)
          return Promise.resolve(`Subdomínio ${label}.${domain} criado.`)
        },
        createEmail: (projectId, email) => {
          hosting.push(`email:${email}:${projects.get(projectId).name}`)
          return email.startsWith('falha')
            ? Promise.reject(new Error('cota de e-mails esgotada'))
            : Promise.resolve(`Caixa ${email} criada.`)
        },
      },
    })
    const tool = (n: string) => tools.maestro.find((t) => t.name === n)!
    const create = (args: Record<string, unknown>) =>
      Promise.resolve(tool('create_project').run(args, { sessionId: 'm' }))

    const options = await tool('project_options').run({}, { sessionId: 'm' })
    expect(options).toContain('- playwright: Navegador')
    expect(options).toContain('exemplo.com, outro.com.br')

    // Proposta impossível é recusada antes de incomodar o usuário.
    expect(await create({ name: 'X', reason: 'r', connections: ['supabase'] })).toMatch(
      /indisponíveis: supabase/,
    )
    expect(await create({ name: 'X', reason: 'r', connections: ['github'] })).toMatch(
      /indisponíveis: github/,
    )
    expect(await create({ name: 'X', reason: 'r', subdomain: 'app.naoexiste.com' })).toMatch(
      /não é de nenhum domínio/,
    )
    expect(asked).toEqual([])

    sent.length = 0
    const text = await create({
      name: 'Clínica Sorriso',
      reason: 'Site institucional da clínica.',
      connections: ['playwright', 'vercel'],
      subdomain: 'sorriso.exemplo.com',
      email: 'contato@exemplo.com',
      first_request: 'Monte a página inicial em Next.js com formulário de contato.',
    })
    // Uma pergunta só, com a proposta inteira.
    expect(asked).toHaveLength(1)
    for (const part of [
      'Playwright, Vercel',
      'sorriso.exemplo.com',
      'contato@exemplo.com',
      'Next.js',
    ])
      expect(asked[0]!.context).toContain(part)
    const project = projects.list().find((p) => p.name === 'Clínica Sorriso')!
    expect(Object.keys(projects.readConfig(project.path).config.mcpServers ?? {})).toEqual([
      'playwright',
      'vercel',
    ])
    expect(hosting).toEqual([
      'sub:sorriso.exemplo.com',
      'email:contato@exemplo.com:Clínica Sorriso',
    ])
    // O primeiro pedido já foi entregue ao gerente do projeto novo.
    expect(sent).toHaveLength(1)
    expect(name(sent[0]!.to)).toBe('Clínica Sorriso/Gerente')
    expect(sent[0]!.text).toContain('Next.js')
    expect(text).toContain('Conexões ligadas: playwright, vercel.')

    // Falha na hospedagem não desfaz o projeto: é relatada e o resto segue.
    const partial = await create({
      name: 'Outro Site',
      reason: 'r',
      email: 'falha@exemplo.com',
      first_request: 'Comece.',
    })
    expect(partial).toContain('FALHOU criar o e-mail: cota de e-mails esgotada')
    expect(partial).toContain('Projeto "Outro Site" criado')
    expect(name(sent.at(-1)!.to)).toBe('Outro Site/Gerente')
  })

  it('não cria projeto com nome repetido', async () => {
    const { org } = setup()
    await expect(org.createProject('loja')).rejects.toThrow(/Já existe um projeto chamado "Loja"/)
  })
})

describe('revisão antes da entrega', () => {
  const autonomous = (projects: ReturnType<typeof setup>['projects'], id: string, extra = {}) =>
    projects.writeConfig(id, {
      autonomy: { level: 'limited', done: ['Os testes passam'], ...extra },
    })
  const tick = async () => {
    await Promise.resolve()
    await Promise.resolve()
  }

  it('entrega com trabalho feito fica retida até o Revisor aprovar', async () => {
    const { org, projects, sent, name, loja, delivered } = setup()
    autonomous(projects, loja.id)
    const maestro = await org.maestro()
    const manager = await org.manager(loja.id)
    sent.length = 0

    expect(org.report(manager.id, { status: 'done', summary: 'Cupom implementado' }, true)).toBe(
      'internal',
    )
    await tick()
    // Nada chegou ao usuário nem ao maestro: o pedido foi para o Revisor.
    expect(delivered).toEqual([])
    expect(sent).toHaveLength(1)
    const reviewer = sent[0]!.to
    expect(name(reviewer)).toBe('Loja/Revisor')
    expect(sent[0]!.text).toContain('Cupom implementado')
    expect(sent[0]!.text).toContain('- Os testes passam')
    expect(org.reviewing(loja.id)).toBe(true)

    org.reviewVerdict(reviewer, 'approved', 'Rodei os 42 testes.')
    expect(delivered).toEqual([
      {
        id: manager.id,
        report: {
          status: 'done',
          summary: 'Cupom implementado',
          review: 'aprovada. Rodei os 42 testes.',
        },
      },
    ])
    expect(sent.at(-1)!.to).toBe(maestro.id)
    expect(sent.at(-1)!.text).toContain('Revisão: aprovada. Rodei os 42 testes.')
    expect(org.reviewing(loja.id)).toBe(false)
  })

  it('ajustes voltam para o gerente; depois do limite de rodadas, a decisão é do usuário', async () => {
    const { org, projects, sent, loja, delivered } = setup()
    autonomous(projects, loja.id)
    const manager = await org.manager(loja.id)
    org.report(manager.id, { status: 'done', summary: 'v1' }, true)
    await tick()
    const reviewer = (await org.agent(loja.id, 'Revisor')).id

    sent.length = 0
    org.reviewVerdict(reviewer, 'changes', 'O teste de frete quebra.')
    expect(delivered).toEqual([])
    expect(sent[0]).toMatchObject({ to: manager.id })
    expect(sent[0]!.text).toContain('rodada 1 de 2')
    expect(sent[0]!.text).toContain('O teste de frete quebra.')

    // O gerente corrige e avisa de novo: volta para o Revisor, mesmo sem trabalho novo marcado.
    sent.length = 0
    org.report(manager.id, { status: 'done', summary: 'v2' })
    await tick()
    expect(sent[0]).toMatchObject({ to: reviewer })
    expect(sent[0]!.text).toContain('rodada 2')

    org.reviewVerdict(reviewer, 'changes', 'Ainda quebra.')
    expect(delivered).toHaveLength(1)
    expect(delivered[0]!.report).toMatchObject({
      status: 'need_user',
      summary: 'v2',
      review: 'pede ajustes. Ainda quebra.',
    })
    expect(delivered[0]!.report.question).toContain('2 rodadas')
  })

  it('não revisa o que não precisa: sem trabalho, desligada, sem autonomia, bloqueio', async () => {
    const { org, projects, loja, blog, delivered } = setup()
    autonomous(projects, loja.id)
    const lojaMgr = await org.manager(loja.id)
    const blogMgr = await org.manager(blog.id)
    // Só respondeu uma pergunta: vai direto.
    org.report(lojaMgr.id, { status: 'done', summary: 'São 3 páginas.' })
    // Bloqueio não é entrega.
    org.report(lojaMgr.id, { status: 'blocked', summary: 'Sem acesso' }, true)
    // Projeto sem política de autonomia.
    org.report(blogMgr.id, { status: 'done', summary: 'Post publicado' }, true)
    // Revisão desligada no projeto.
    autonomous(projects, loja.id, { review: false })
    org.report(lojaMgr.id, { status: 'done', summary: 'Ajuste feito' }, true)
    expect(delivered.map((d) => d.report.summary)).toEqual([
      'São 3 páginas.',
      'Sem acesso',
      'Post publicado',
      'Ajuste feito',
    ])
    expect(delivered.every((d) => d.report.review === undefined)).toBe(true)
  })

  it('trabalho dos agentes conta: a entrega do gerente passa pela revisão', async () => {
    const { org, projects, sent, loja, delivered } = setup()
    autonomous(projects, loja.id)
    const manager = await org.manager(loja.id)
    await org.assign(manager.id, 'Front-end', 'Campo de cupom')
    org.report(manager.id, { status: 'done', summary: 'Entregue pelo time' })
    await tick()
    expect(delivered).toEqual([])
    expect(sent.at(-1)!.text).toContain('Pedido de revisão')
  })

  it('revisor que some ou dá erro não segura a entrega: sai marcada como não revisada', async () => {
    const { org, projects, loja, delivered, clock } = setup()
    autonomous(projects, loja.id)
    const manager = await org.manager(loja.id)
    org.report(manager.id, { status: 'done', summary: 'v1' }, true)
    await tick()
    expect(clock.timers).toHaveLength(1)
    clock.timers[0]!.fn()
    expect(delivered[0]!.report.review).toMatch(/^não revisada\. O Revisor não respondeu/)

    org.report(manager.id, { status: 'done', summary: 'v2' }, true)
    await tick()
    org.sessionError((await org.agent(loja.id, 'Revisor')).id)
    expect(delivered[1]!.report.review).toMatch(/encontrou um erro/)
    // Relato comum do Revisor não vai para ninguém (ele fala pelo parecer).
    expect(
      org.report((await org.agent(loja.id, 'Revisor')).id, { status: 'done', summary: 'x' }),
    ).toBe('internal')
    // Erro de outro agente não libera nada.
    org.sessionError(manager.id)
    expect(delivered).toHaveLength(2)
  })

  it('o Revisor recebe as instruções dele e o agente escolhido no projeto', async () => {
    const { org, projects, loja } = setup()
    autonomous(projects, loja.id, { reviewer: 'codex' })
    const manager = await org.manager(loja.id)
    org.report(manager.id, { status: 'done', summary: 'v1' }, true)
    await tick()
    const reviewer = await org.agent(loja.id, 'Revisor')
    expect(reviewer.agentId).toBe('codex')
    expect(org.brief(reviewer)).toContain('Você é o Revisor')
    expect(org.brief(reviewer)).toContain('Não corrija nada')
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
      propose.run(
        { request: 'Cupom', plan: '1. Front\n2. Back', roles: ['Front-end', 'Back-end'] },
        { sessionId: 'm' },
      )
    expect(await run()).toMatch(/Plano aprovado/)
    // O cartão mostra o plano e o tamanho do time que está sendo aprovado.
    expect(asked[0]).toMatchObject({
      context: '1. Front\n2. Back\n\nTime: Front-end, Back-end (2 agentes).',
      options: ['Aprovar o plano', 'Não fazer'],
    })
    expect(org.teamAllows(loja.id, 'back-end')).toBe(true)
    expect(org.teamAllows(loja.id, 'Revisor')).toBe(false)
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
