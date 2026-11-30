import { join } from 'node:path'
import type { StatusReport } from '@shared/chat'
import {
  agentBrief,
  maestroBrief,
  MAESTRO_PROJECT,
  MANAGER_NAME,
  managerBrief,
  reportMessage,
  type OrgAgent,
  type OrgOverview,
} from '@shared/org'
import type { Project, SessionSummary } from '@shared/types'
import type { ProjectManager } from '../projects/ProjectManager'
import type { SessionManager } from '../sessions/SessionManager'
import type { SessionRepo } from '../sessions/SessionRepo'

export interface OrgDeps {
  projects: ProjectManager
  sessions: SessionManager
  repo: SessionRepo
  /** Pasta de dados do app (a sala do maestro fica dentro dela). */
  dataDir: string
}

/**
 * O organograma do Clawos: um maestro acima de todos os projetos, um gerente por projeto
 * e agentes fixos por função. Cria as sessões de cada papel quando são necessárias,
 * entrega pedidos de cima para baixo e encaminha os relatos de baixo para cima.
 */
export class OrgManager {
  constructor(private readonly deps: OrgDeps) {}

  /** A sessão do maestro (criada na primeira vez). */
  async maestro(): Promise<SessionSummary> {
    this.deps.projects.ensureInternal(
      MAESTRO_PROJECT,
      'Maestro',
      join(this.deps.dataDir, 'maestro'),
    )
    const existing = this.deps.repo.findByRole(MAESTRO_PROJECT, 'maestro')
    if (existing) return existing.summary
    return this.deps.sessions.create(MAESTRO_PROJECT, undefined, 'shared', {
      title: 'Maestro',
      role: 'maestro',
      roleName: 'Maestro',
    })
  }

  /** O gerente do projeto (criado na primeira vez). */
  async manager(projectId: string): Promise<SessionSummary> {
    const project = this.deps.projects.get(projectId)
    const existing = this.deps.repo.findByRole(project.id, 'manager')
    if (existing) return existing.summary
    return this.deps.sessions.create(project.id, undefined, 'shared', {
      title: MANAGER_NAME,
      role: 'manager',
      roleName: MANAGER_NAME,
    })
  }

  /** O agente fixo de uma função no projeto (criado na primeira vez). */
  async agent(projectId: string, roleName: string): Promise<SessionSummary> {
    const name = roleName.trim().replace(/\s+/g, ' ').slice(0, 40)
    if (!name) throw new Error('Informe o nome da função do agente.')
    if (name.toLowerCase() === MANAGER_NAME.toLowerCase()) return this.manager(projectId)
    const existing = this.deps.repo.findByRole(projectId, 'agent', name)
    if (existing) return existing.summary
    return this.deps.sessions.create(projectId, undefined, 'shared', {
      title: name,
      role: 'agent',
      roleName: name,
    })
  }

  /** Projeto pelo id ou pelo nome (como o maestro o chama). */
  findProject(ref: string): Project {
    const projects = this.deps.projects.list()
    const wanted = ref.trim().toLowerCase()
    const found =
      projects.find((p) => p.id === ref) ??
      projects.find((p) => p.name.toLowerCase() === wanted) ??
      projects.find((p) => p.name.toLowerCase().includes(wanted))
    if (!found)
      throw new Error(
        `Projeto não encontrado: "${ref}". Projetos: ${projects.map((p) => p.name).join(', ') || 'nenhum'}.`,
      )
    return found
  }

  private toAgent(summary: SessionSummary): OrgAgent {
    const state = this.deps.sessions.statusOf(summary.id)
    return {
      sessionId: summary.id,
      projectId: summary.projectId,
      role: summary.role!,
      name: summary.roleName ?? summary.title,
      agentId: summary.agentId,
      ...state,
    }
  }

  /** Agentes de um projeto: o gerente primeiro, depois as funções por ordem de criação. */
  team(projectId: string): OrgAgent[] {
    return this.deps.repo
      .list(projectId)
      .map((s) => s.summary)
      .filter((s) => s.role === 'manager' || s.role === 'agent')
      .sort(
        (a, b) =>
          Number(b.role === 'manager') - Number(a.role === 'manager') || a.createdAt - b.createdAt,
      )
      .map((s) => this.toAgent(s))
  }

  overview(): OrgOverview {
    const maestro = this.deps.repo.findByRole(MAESTRO_PROJECT, 'maestro')
    return {
      maestroSessionId: maestro?.summary.id ?? null,
      projects: this.deps.projects.list().map((p) => ({
        projectId: p.id,
        name: p.name,
        agents: this.team(p.id),
      })),
    }
  }

  /** Maestro → gerente: entrega o pedido e volta na hora. */
  async delegate(projectRef: string, request: string): Promise<string> {
    const project = this.findProject(projectRef)
    const manager = await this.manager(project.id)
    this.deps.sessions.enqueue(manager.id, `Pedido do Maestro:\n${request.trim()}`)
    return `Pedido entregue ao Gerente do projeto "${project.name}". Ele avisa quando concluir.`
  }

  /** Gerente → agente de função: entrega a tarefa e volta na hora. */
  async assign(managerSessionId: string, roleName: string, task: string): Promise<string> {
    const { projectId } = this.deps.repo.get(managerSessionId).summary
    const agent = await this.agent(projectId, roleName)
    this.deps.sessions.enqueue(agent.id, `Tarefa do Gerente:\n${task.trim()}`)
    return `Tarefa entregue ao agente de ${agent.roleName}. O relato dele chega quando terminar; encerre o turno.`
  }

  /** Mensagem do maestro para um agente de um projeto (o gerente, se não disser qual). */
  async message(projectRef: string, roleName: string | undefined, text: string): Promise<string> {
    const project = this.findProject(projectRef)
    const target = roleName
      ? await this.agent(project.id, roleName)
      : await this.manager(project.id)
    this.deps.sessions.enqueue(target.id, `Mensagem do Maestro:\n${text.trim()}`)
    return `Mensagem entregue a ${target.roleName} do projeto "${project.name}".`
  }

  /**
   * Relato de uma sessão: sobe para quem está acima. O de um agente de função vai só para
   * o gerente (`internal`); o do gerente vai para o maestro e também para o usuário.
   */
  report(sessionId: string, report: StatusReport): 'internal' | 'user' {
    const { summary } = this.deps.repo.get(sessionId)
    if (summary.role === 'agent') {
      const manager = this.deps.repo.findByRole(summary.projectId, 'manager')
      if (!manager) return 'user'
      this.deps.sessions.enqueue(
        manager.summary.id,
        reportMessage(`agente de ${summary.roleName ?? summary.title}`, report),
      )
      return 'internal'
    }
    if (summary.role === 'manager') {
      const maestro = this.deps.repo.findByRole(MAESTRO_PROJECT, 'maestro')
      if (maestro) {
        const project = this.deps.projects.get(summary.projectId)
        this.deps.sessions.enqueue(
          maestro.summary.id,
          reportMessage(`Gerente do projeto "${project.name}"`, report),
        )
      }
    }
    return 'user'
  }

  /** Instruções do papel, para a instrução de sistema da sessão. */
  brief(summary: SessionSummary): string | undefined {
    if (summary.role === 'maestro') return maestroBrief()
    if (!summary.role) return undefined
    const project = this.deps.projects.get(summary.projectId)
    return summary.role === 'manager'
      ? managerBrief(project.name)
      : agentBrief(project.name, summary.roleName ?? summary.title)
  }
}
