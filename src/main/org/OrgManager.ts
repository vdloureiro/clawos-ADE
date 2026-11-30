import { join } from 'node:path'
import type { StatusReport } from '@shared/chat'
import type { McpServerConfig } from '@shared/project'
import {
  agentBrief,
  maestroBrief,
  MAESTRO_PROJECT,
  MANAGER_NAME,
  managerBrief,
  MAX_REVIEW_ROUNDS,
  reportMessage,
  REVIEWER_NAME,
  reviewerBrief,
  reviewRequest,
  type OrgAgent,
  type OrgOverview,
  type OrgState,
} from '@shared/org'
import { reviewEnabled } from '@shared/autonomy'
import { PROJECT_COLORS, type AgentId, type Project, type SessionSummary } from '@shared/types'
import type { ProjectManager } from '../projects/ProjectManager'
import type { SessionManager } from '../sessions/SessionManager'
import type { SessionRepo } from '../sessions/SessionRepo'

export interface OrgDeps {
  projects: ProjectManager
  sessions: SessionManager
  repo: SessionRepo
  /** Pasta de dados do app (a sala do maestro fica dentro dela). */
  dataDir: string
  /** Avisa as telas que as pausas mudaram. */
  changed?: () => void
  /** Cria a pasta de um projeto novo (pelo nome ou clonando) e devolve o caminho. */
  createFolder?: (name: string, gitUrl?: string) => Promise<string>
  /** Avisa as telas que a lista de projetos mudou. */
  projectsChanged?: () => void
  /** Entrega final de um projeto: devolve o título da rotina que a gerou, se foi uma. */
  onDeliver?: (projectId: string, report: StatusReport) => string | undefined
  /** Relógio e agendador (trocados nos testes). */
  now?: () => number
  schedule?: (fn: () => void, ms: number) => { cancel: () => void }
}

/** Tempo máximo esperando o parecer do Revisor antes de liberar a entrega sem ele. */
const REVIEW_TIMEOUT_MS = 15 * 60_000

const RESUME =
  'Mensagem automática do Clawos: o trabalho foi retomado. Continue de onde parou; se já tinha terminado, apenas confirme com report_status.'

/**
 * O organograma do Clawos: um maestro acima de todos os projetos, um gerente por projeto
 * e agentes fixos por função. Cria as sessões de cada papel quando são necessárias,
 * entrega pedidos de cima para baixo e encaminha os relatos de baixo para cima.
 */
export class OrgManager {
  constructor(private readonly deps: OrgDeps) {}

  // -------------------------------------------------------------------------
  // Pausas, limite da assinatura e teto do time

  private pausedAll = false
  private readonly pausedProjects = new Set<string>()
  private limitUntil: number | null = null
  private limitTimer: { cancel: () => void } | null = null
  /** Sessões interrompidas no meio de um turno (pausa ou limite): recebem "continue". */
  private readonly interrupted = new Set<string>()
  /** Funções aprovadas no plano em andamento de cada projeto (em minúsculas). */
  private readonly approvedTeam = new Map<string, Set<string>>()
  /** Funções chamadas sem plano, por projeto (uma é livre). */
  private readonly unplanned = new Map<string, Set<string>>()

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  state(): OrgState {
    return {
      pausedAll: this.pausedAll,
      pausedProjects: [...this.pausedProjects],
      limitUntil: this.limitUntil,
    }
  }

  /** A fila desta sessão está segurada? Vale só para o organograma (não para conversas avulsas). */
  held(sessionId: string): boolean {
    let summary: SessionSummary
    try {
      summary = this.deps.repo.get(sessionId).summary
    } catch {
      return false
    }
    if (!summary.role) return false
    if (this.limitUntil !== null && this.now() < this.limitUntil) return true
    // O maestro continua atendendo: é por ele que o usuário manda retomar.
    if (summary.role === 'maestro') return false
    return this.pausedAll || this.pausedProjects.has(summary.projectId)
  }

  private roleSessions(projectId: string | null): SessionSummary[] {
    const projects = projectId ? [projectId] : this.deps.projects.list().map((p) => p.id)
    return projects.flatMap((id) =>
      this.deps.repo
        .list(id)
        .map((s) => s.summary)
        .filter((s) => s.role === 'manager' || s.role === 'agent'),
    )
  }

  /** Interrompe quem está no meio de um turno e lembra de mandar continuar depois. */
  private interrupt(sessions: SessionSummary[]): void {
    for (const session of sessions) {
      const { status, live } = this.deps.sessions.statusOf(session.id)
      if (!live || status !== 'working') continue
      this.interrupted.add(session.id)
      void this.deps.sessions.cancel(session.id).catch(() => {})
    }
  }

  private resume(sessions: SessionSummary[]): void {
    for (const session of sessions) {
      if (!this.interrupted.delete(session.id)) continue
      this.deps.sessions.enqueue(session.id, RESUME)
    }
    this.deps.sessions.flushInboxes()
  }

  /** Pausa ou retoma um projeto (ou tudo, com `null`). Pausar para os turnos em curso. */
  pause(projectId: string | null, paused: boolean): void {
    if (projectId) {
      if (paused) this.pausedProjects.add(projectId)
      else this.pausedProjects.delete(projectId)
    } else {
      this.pausedAll = paused
      if (!paused) this.pausedProjects.clear()
    }
    const scope = this.roleSessions(projectId)
    if (paused) this.interrupt(scope)
    else this.resume(scope)
    this.deps.changed?.()
  }

  /** Encerra o trabalho em curso de um projeto: para os agentes e esvazia as filas. */
  stop(projectId: string): void {
    for (const session of this.roleSessions(projectId)) {
      const { status, live } = this.deps.sessions.statusOf(session.id)
      this.deps.sessions.clearInbox(session.id)
      this.interrupted.delete(session.id)
      if (live && status === 'working') void this.deps.sessions.cancel(session.id).catch(() => {})
    }
    this.reviews.get(projectId)?.timer?.cancel()
    this.reviews.delete(projectId)
    this.touched.delete(projectId)
    this.pausedProjects.delete(projectId)
    this.approvedTeam.delete(projectId)
    this.unplanned.delete(projectId)
    this.deps.changed?.()
  }

  /**
   * Um agente bateu no limite da assinatura: segura as filas de todo o time até `until` e
   * retoma sozinho. Chamadas repetidas só estendem a espera.
   */
  limitHit(sessionId: string, until: number): void {
    try {
      if (this.deps.repo.get(sessionId).summary.role) this.interrupted.add(sessionId)
    } catch {
      // Sessão apagada no meio do caminho: só registra a espera.
    }
    if (this.limitUntil !== null && until <= this.limitUntil) return
    this.limitUntil = until
    this.limitTimer?.cancel()
    const schedule =
      this.deps.schedule ??
      ((fn, ms) => {
        const timer = setTimeout(fn, ms)
        return { cancel: () => clearTimeout(timer) }
      })
    this.limitTimer = schedule(() => this.resumeLimit(), Math.max(0, until - this.now()))
    this.deps.changed?.()
  }

  /** Fim da espera do limite (na hora marcada, ou antes, a pedido do usuário). */
  resumeLimit(): void {
    this.limitTimer?.cancel()
    this.limitTimer = null
    if (this.limitUntil === null) return
    this.limitUntil = null
    // Quem está em projeto pausado continua esperando a retomada do projeto.
    this.resume(this.roleSessions(null).filter((s) => !this.held(s.id)))
    this.deps.changed?.()
  }

  /** O plano de um pedido foi aprovado com estas funções: é o time que o gerente pode chamar. */
  approveTeam(projectId: string, roles: string[]): void {
    this.approvedTeam.set(projectId, new Set(roles.map((r) => r.trim().toLowerCase())))
    this.unplanned.delete(projectId)
  }

  /**
   * A função cabe no time aprovado? Sem plano, o gerente pode chamar um agente; com
   * plano, só as funções dele. Fora disso, é o usuário quem libera.
   */
  teamAllows(projectId: string, roleName: string): boolean {
    const role = roleName.trim().toLowerCase()
    const approved = this.approvedTeam.get(projectId)
    if (approved) return approved.has(role)
    const used = this.unplanned.get(projectId) ?? new Set<string>()
    if (used.has(role) || used.size === 0) {
      this.unplanned.set(projectId, used.add(role))
      return true
    }
    return false
  }

  /** O usuário liberou uma função a mais no time em andamento. */
  extendTeam(projectId: string, roleName: string): void {
    const role = roleName.trim().toLowerCase()
    const approved = this.approvedTeam.get(projectId)
    if (approved) approved.add(role)
    else this.unplanned.set(projectId, (this.unplanned.get(projectId) ?? new Set()).add(role))
  }

  /** Quantas funções o time em andamento do projeto tem. */
  teamSize(projectId: string): number {
    return (this.approvedTeam.get(projectId) ?? this.unplanned.get(projectId))?.size ?? 0
  }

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
  async agent(projectId: string, roleName: string, agentId?: AgentId): Promise<SessionSummary> {
    const name = roleName.trim().replace(/\s+/g, ' ').slice(0, 40)
    if (!name) throw new Error('Informe o nome da função do agente.')
    if (name.toLowerCase() === MANAGER_NAME.toLowerCase()) return this.manager(projectId)
    const existing = this.deps.repo.findByRole(projectId, 'agent', name)
    if (existing) return existing.summary
    return this.deps.sessions.create(projectId, agentId, 'shared', {
      title: name,
      role: 'agent',
      roleName: name,
    })
  }

  // -------------------------------------------------------------------------
  // Revisão antes da entrega

  /** Entregas retidas esperando o parecer do Revisor, por projeto. */
  private readonly reviews = new Map<
    string,
    { managerId: string; report: StatusReport; round: number; timer: { cancel: () => void } | null }
  >()
  /** Projetos em que houve trabalho de verdade desde a última entrega (há o que revisar). */
  private readonly touched = new Set<string>()

  private autonomy(projectId: string) {
    try {
      return this.deps.projects.readConfig(this.deps.projects.get(projectId).path).config.autonomy
    } catch {
      return undefined
    }
  }

  private scheduleTimer(fn: () => void, ms: number): { cancel: () => void } {
    if (this.deps.schedule) return this.deps.schedule(fn, ms)
    const timer = setTimeout(fn, ms)
    return { cancel: () => clearTimeout(timer) }
  }

  /** Manda a entrega do gerente para o Revisor e a retém até o parecer. */
  private async startReview(managerId: string, projectId: string, report: StatusReport) {
    const previous = this.reviews.get(projectId)
    previous?.timer?.cancel()
    const round = (previous?.round ?? 0) + 1
    const entry = { managerId, report, round, timer: null as { cancel: () => void } | null }
    this.reviews.set(projectId, entry)
    try {
      const autonomy = this.autonomy(projectId)
      const reviewer = await this.agent(projectId, REVIEWER_NAME, autonomy?.reviewer)
      this.deps.sessions.enqueue(
        reviewer.id,
        reviewRequest(
          report,
          (autonomy?.done ?? []).filter((d) => d.trim()),
          round,
        ),
      )
      // Revisor que não responde (travou, sem login) não pode segurar a entrega para sempre.
      entry.timer = this.scheduleTimer(
        () => this.releaseUnreviewed(projectId, 'O Revisor não respondeu a tempo.'),
        REVIEW_TIMEOUT_MS,
      )
    } catch (error) {
      this.releaseUnreviewed(
        projectId,
        `Não foi possível chamar o Revisor: ${String((error as Error)?.message ?? error)}`,
      )
    }
  }

  /** Entrega final de um gerente: vai para o maestro e para a caixa de decisões do usuário. */
  private deliver(managerId: string, projectId: string, report: StatusReport): void {
    this.touched.delete(projectId)
    if (report.status === 'done') {
      this.approvedTeam.delete(projectId)
      this.unplanned.delete(projectId)
    }
    const routine = this.deps.onDeliver?.(projectId, report)
    if (routine) report = { ...report, routine }
    this.deps.sessions.setReport(managerId, report)
    const maestro = this.deps.repo.findByRole(MAESTRO_PROJECT, 'maestro')
    if (maestro) {
      const project = this.deps.projects.get(projectId)
      this.deps.sessions.enqueue(
        maestro.summary.id,
        reportMessage(`Gerente do projeto "${project.name}"`, report),
      )
    }
  }

  /** Libera a entrega sem parecer (revisor indisponível), deixando isso claro para o usuário. */
  private releaseUnreviewed(projectId: string, reason: string): void {
    const review = this.reviews.get(projectId)
    if (!review) return
    review.timer?.cancel()
    this.reviews.delete(projectId)
    this.deliver(review.managerId, projectId, {
      ...review.report,
      review: `não revisada. ${reason}`,
    })
  }

  /** Parecer do Revisor sobre a entrega retida do projeto dele. */
  reviewVerdict(reviewerSessionId: string, verdict: 'approved' | 'changes', notes: string): string {
    const { projectId } = this.deps.repo.get(reviewerSessionId).summary
    const review = this.reviews.get(projectId)
    if (!review) return 'Não há entrega esperando revisão neste projeto.'
    review.timer?.cancel()
    review.timer = null
    const text = notes.trim()
    if (verdict === 'approved') {
      this.reviews.delete(projectId)
      this.deliver(review.managerId, projectId, {
        ...review.report,
        review: `aprovada${review.round > 1 ? ` na rodada ${review.round}` : ''}. ${text}`.trim(),
      })
      return 'Parecer registrado: entrega aprovada e liberada para o usuário.'
    }
    if (review.round >= MAX_REVIEW_ROUNDS) {
      // Já voltou o máximo de vezes: quem decide agora é o usuário.
      this.reviews.delete(projectId)
      this.deliver(review.managerId, projectId, {
        status: 'need_user',
        summary: review.report.summary,
        question: `A revisão não aprovou a entrega depois de ${review.round} rodadas. Como seguir?`,
        review: `pede ajustes. ${text}`,
      })
      return 'Parecer registrado. O limite de rodadas foi atingido e a decisão foi para o usuário.'
    }
    this.deps.sessions.enqueue(
      review.managerId,
      `Relato de Revisor: a entrega ainda não está pronta (rodada ${review.round} de ${MAX_REVIEW_ROUNDS}).\n${text}\nCorrija os pontos (você mesmo ou com os agentes) e chame report_status de novo quando terminar.`,
    )
    return 'Parecer registrado: os pontos foram enviados ao Gerente para correção.'
  }

  /** Uma sessão deu erro: se era o Revisor de uma entrega retida, libera sem parecer. */
  sessionError(sessionId: string): void {
    let summary: SessionSummary
    try {
      summary = this.deps.repo.get(sessionId).summary
    } catch {
      return
    }
    if (summary.role !== 'agent' || summary.roleName !== REVIEWER_NAME) return
    this.releaseUnreviewed(summary.projectId, 'O Revisor encontrou um erro e não concluiu.')
  }

  /** Há uma entrega do projeto esperando o Revisor? (para as telas) */
  reviewing(projectId: string): boolean {
    return this.reviews.has(projectId)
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

  /**
   * Cria um projeto novo na pasta padrão do Clawos (já autorizado pelo usuário): a pasta,
   * o registro no app e a política "autônomo com limites", pronta para receber pedidos.
   */
  async createProject(
    name: string,
    gitUrl?: string,
    /** Conexões (MCPs) que o projeto já nasce com. */
    mcpServers: Record<string, McpServerConfig> = {},
  ): Promise<Project> {
    if (!this.deps.createFolder) throw new Error('Criar projetos não está disponível.')
    const clean = name.trim()
    if (!clean) throw new Error('Informe o nome do projeto.')
    const existing = this.deps.projects
      .list()
      .find((p) => p.name.toLowerCase() === clean.toLowerCase())
    if (existing) throw new Error(`Já existe um projeto chamado "${existing.name}".`)
    const path = await this.deps.createFolder(clean, gitUrl)
    const { config } = this.deps.projects.readConfig(path)
    const project = this.deps.projects.create(
      {
        path,
        name: clean,
        color: PROJECT_COLORS[this.deps.projects.list().length % PROJECT_COLORS.length]!,
        config: {
          ...config,
          name: clean,
          autonomy: { level: 'limited', ...config.autonomy },
          ...(Object.keys({ ...mcpServers, ...config.mcpServers }).length > 0 && {
            // O que já vier no repositório clonado vence o que o maestro propôs.
            mcpServers: { ...mcpServers, ...config.mcpServers },
          }),
        },
        secrets: {},
        writeConfig: true,
        permissionDefault: 'ask',
      },
      () => {},
    )
    this.deps.projectsChanged?.()
    return project
  }

  /** Maestro → gerente: entrega o pedido e volta na hora. */
  async delegate(projectRef: string, request: string): Promise<string> {
    const project = this.findProject(projectRef)
    const manager = await this.manager(project.id)
    this.deps.sessions.enqueue(manager.id, `Pedido do Maestro:\n${request.trim()}`)
    return `Pedido entregue ao Gerente do projeto "${project.name}". Ele avisa quando concluir.`
  }

  /** Rotina agendada → gerente: o pedido já chega dizendo de onde veio. */
  async routine(projectId: string, request: string): Promise<void> {
    const manager = await this.manager(projectId)
    this.deps.sessions.enqueue(manager.id, request.trim())
  }

  /** Gerente → agente de função: entrega a tarefa e volta na hora. */
  async assign(managerSessionId: string, roleName: string, task: string): Promise<string> {
    const { projectId } = this.deps.repo.get(managerSessionId).summary
    const agent = await this.agent(projectId, roleName)
    this.touched.add(projectId)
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
  report(sessionId: string, report: StatusReport, worked = false): 'internal' | 'user' {
    const { summary } = this.deps.repo.get(sessionId)
    if (worked) this.touched.add(summary.projectId)
    if (summary.role === 'agent') {
      // O Revisor fala pelo parecer (`review_verdict`); um relato comum dele é só ruído.
      if (summary.roleName === REVIEWER_NAME) return 'internal'
      const manager = this.deps.repo.findByRole(summary.projectId, 'manager')
      if (!manager) return 'user'
      this.deps.sessions.enqueue(
        manager.summary.id,
        reportMessage(`agente de ${summary.roleName ?? summary.title}`, report),
      )
      return 'internal'
    }
    if (summary.role === 'manager') {
      // "Pronto" com trabalho feito passa pelo Revisor antes de chegar a quem pediu. Uma
      // entrega já em revisão (o gerente corrigiu e avisou de novo) volta para ele.
      const needsReview =
        report.status === 'done' &&
        reviewEnabled(this.autonomy(summary.projectId)) &&
        (this.touched.has(summary.projectId) || this.reviews.has(summary.projectId))
      if (needsReview) {
        void this.startReview(sessionId, summary.projectId, report)
        return 'internal'
      }
      this.reviews.get(summary.projectId)?.timer?.cancel()
      this.reviews.delete(summary.projectId)
      this.deliver(sessionId, summary.projectId, report)
      return 'internal'
    }
    return 'user'
  }

  /** Instruções do papel, para a instrução de sistema da sessão. */
  brief(summary: SessionSummary): string | undefined {
    if (summary.role === 'maestro') return maestroBrief()
    if (!summary.role) return undefined
    const project = this.deps.projects.get(summary.projectId)
    if (summary.role === 'manager') return managerBrief(project.name)
    return summary.roleName === REVIEWER_NAME
      ? reviewerBrief(project.name)
      : agentBrief(project.name, summary.roleName ?? summary.title)
  }
}
