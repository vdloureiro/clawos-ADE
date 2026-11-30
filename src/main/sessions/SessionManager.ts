import { fastModel, VOICE_NOTE } from '@shared/voice'
import { readFileRetrying } from '../fs/readRetry'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { applyEvent, createChatState, type ChatState, type Decision } from '@shared/chat'
import type {
  AgentId,
  MergeResult,
  Project,
  SessionConfigChoice,
  SessionConfigOption,
  SessionEvent,
  SessionInfo,
  SessionMode,
  SessionSummary,
  WorktreeDiff,
  SecretScope,
  PermissionDefault,
  SessionRole,
  SessionStatus,
} from '@shared/types'
import { AgentSession } from '../agents/AgentSession'
import { carryClaudeHistory } from '../agents/claudeHistory'
import { getAgent, type GlobalMcp } from '../agents/registry'
import {
  classifyAction,
  continuationDecision,
  continuationPrompt,
  type AutonomyConfig,
} from '@shared/autonomy'
import { detectLimit } from '@shared/limits'
import { ENV_NAME, writeEnvFile } from '../clawos/envFile'
import {
  CLAWOS_MCP_NAME,
  type SecretRequest,
  type SecretRequestResult,
  type StatusReport,
} from '../clawos/tools'
import { compile, type CompiledSession } from '../compiler/ConfigCompiler'
import { materialize } from '../compiler/materialize'
import type { McpServerConfig } from '@shared/project'
import type { ProjectManager } from '../projects/ProjectManager'
import type { SharedMcpStore } from '../mcp/SharedMcpStore'
import type { SecretStore } from '../secrets/SecretStore'
import type { WorktreeManager } from '../worktrees/WorktreeManager'
import { EditTracker } from './EditTracker'
import type { SessionRepo } from './SessionRepo'

interface LiveSession {
  agent: AgentSession | null
  chat: ChatState
  saveTimer: NodeJS.Timeout | null
  /** O turno atual mexeu em algo (editou, executou) e informou o estado ao final? */
  turn: { worked: boolean; reported: boolean }
  /** Continuações automáticas seguidas desde a última mensagem do usuário. */
  continuations: number
  /** A próxima mensagem "do usuário" é uma continuação automática do Clawos. */
  autoPrompt: boolean
  /** A próxima mensagem vem de outro agente (pedido, relato), não do usuário. */
  internalPrompt: boolean
  /** Mexeu em algo (editou, executou) desde o último relato? Decide se há o que revisar. */
  workedSinceReport: boolean
  /** Último estado informado pelo agente, até o usuário ver ou responder. */
  report: (StatusReport & { at: number }) | null
}

/** Eventos que mudam a caixa de decisões. */
const DECISION_EVENTS = new Set<SessionEvent['type']>([
  'permission_request',
  'permission_resolved',
  'secret_request',
  'secret_resolved',
  'question_request',
  'question_resolved',
  'user_message',
])

/** Tipos de ferramenta que contam como trabalho (uma pergunta respondida não conta). */
const WORK_KINDS = new Set(['edit', 'execute', 'delete', 'move'])

export interface SessionManagerDeps {
  projects: ProjectManager
  secrets: SecretStore
  repo: SessionRepo
  /** Diretório (fora dos projetos) para arquivos gerados por sessão. */
  generatedRoot: string
  /** Pasta neutra do `npx` dos MCPs. */
  npxPrefix?: string
  /** Envia um evento para o renderer. */
  send: (
    channel: 'session:event' | 'sessions:changed' | 'decisions:changed',
    payload: unknown,
  ) => void
  /** Avisa o usuário (notificação do SO) que uma sessão terminou ou precisa de aprovação. */
  notify: (session: SessionInfo, kind: 'finished' | 'permission', detail: string) => void
  /** Branch git atual da pasta, ou null. */
  branchOf: (cwd: string) => Promise<string | null>
  worktrees: WorktreeManager
  /** MCPs ativos em todos os projetos, configurados no Clawos. */
  sharedMcps: SharedMcpStore
  /** MCPs globais do usuário no agente (o compilador os desliga na sessão). */
  globalMcps: (agentId: AgentId) => Promise<GlobalMcp[]>
  /**
   * Organograma: encaminha o relato de uma sessão para quem está acima dela. Retorna
   * `internal` quando o relato não deve ir para a caixa de decisões do usuário.
   */
  onReport?: (sessionId: string, report: StatusReport, worked: boolean) => 'internal' | 'user'
  /** Uma sessão teve erro (o organograma libera o que dependia dela). */
  onSessionError?: (sessionId: string) => void
  /** A sessão está segurada (projeto pausado ou limite da assinatura)? Fila não anda. */
  heldBack?: (sessionId: string) => boolean
  /** Um agente bateu no limite da assinatura; `until` é quando dá para retomar. */
  onLimit?: (sessionId: string, until: number) => void
  /** Instruções do papel da sessão no organograma (maestro, gerente, agente). */
  roleInstructions?: (summary: SessionSummary) => string | undefined
  /** MCP interno do Clawos (ferramentas do app para o agente), um token por sessão. */
  clawosMcp?: {
    configFor: (sessionId: string) => Promise<McpServerConfig>
    revoke: (sessionId: string) => void
  }
}

const NEW_TITLE = 'Nova conversa'
/** Credenciais de conexões globais do Clawos (cPanel): nunca saem para o projeto. */
const RESERVED_SECRET = /^CPANEL_/
/** Id da opção "Permitir" nas aprovações pedidas pelo Clawos. */
const APPROVE = 'allow'

/**
 * Dono das sessões: cria, compila a configuração do projeto, mantém o estado do chat
 * agregado em memória (para persistir e para o renderer reabrir), e salva no SQLite.
 * Sessões continuam vivas independentemente do projeto que a UI está mostrando.
 */
export class SessionManager {
  private readonly live = new Map<string, LiveSession>()
  private readonly edits = new EditTracker()
  /** Mensagens a enviar assim que a sessão ficar pronta (ex.: tarefa delegada). */
  private readonly pendingPrompts = new Map<string, { text: string; attachments: string[] }>()

  constructor(private readonly deps: SessionManagerDeps) {}

  list(projectId: string): SessionSummary[] {
    return this.deps.repo.list(projectId).map(({ summary }) => this.withLiveStatus(summary))
  }

  listAll(): SessionSummary[] {
    return this.deps.repo.listAll().map(({ summary }) => this.withLiveStatus(summary))
  }

  async create(
    projectId: string,
    agentId?: AgentId,
    mode: SessionMode = 'shared',
    options: {
      title?: string
      initialPrompt?: string
      /** Papel no organograma (maestro, gerente, agente de função). */
      role?: SessionRole
      roleName?: string
    } = {},
  ): Promise<SessionSummary> {
    const project = this.deps.projects.get(projectId)
    const id = randomUUID()
    const worktree =
      mode === 'worktree' ? await this.deps.worktrees.create(project.path, id) : undefined
    this.deps.repo.create({
      id,
      projectId,
      agentId: agentId ?? project.defaultAgent,
      title: options.title?.trim().slice(0, 80) || NEW_TITLE,
      worktree,
      role: options.role,
      roleName: options.roleName,
    })
    if (options.initialPrompt)
      this.pendingPrompts.set(id, { text: options.initialPrompt, attachments: [] })
    this.deps.projects.touch(projectId)
    const { summary } = this.deps.repo.get(id)
    this.startAgent(summary, null, [])
    this.changed(projectId)
    return this.withLiveStatus(summary)
  }

  /** Estado do chat para exibir. Sessões encerradas são retomadas ao abrir. */
  open(id: string): ChatState {
    const existing = this.live.get(id)
    if (existing) return existing.chat
    const { summary, acpSessionId, config } = this.deps.repo.get(id)
    // Pedido de chave que ficou aberto quando o app fechou: ninguém mais espera por ele.
    const items = this.deps.repo
      .loadItems(id)
      .map((item) =>
        item.kind === 'secret' && item.outcome === undefined
          ? { ...item, outcome: 'cancelled' as const }
          : item.kind === 'question' && item.answer === undefined
            ? { ...item, answer: null }
            : item,
      )
    this.startAgent(summary, acpSessionId, items, config)
    this.changed(summary.projectId)
    return this.live.get(id)!.chat
  }

  prompt(id: string, text: string, attachments: string[] = []): void {
    // Conversa que caiu (erro ou encerrada): religa o agente e manda a mensagem quando
    // ele estiver pronto, sem precisar clicar em "Reiniciar sessão".
    const current = this.live.get(id)
    if (!current || current.chat.status === 'error' || current.chat.status === 'closed') {
      this.pendingPrompts.set(id, { text, attachments })
      this.restart(id)
      return
    }
    // Agente ocupado: a mensagem entra na fila e vira o próximo turno (é o que deixa mandar
    // um pedido atrás do outro para o maestro sem esperar ele terminar de despachar).
    if (current.chat.status === 'working' || current.chat.status === 'awaiting_permission') {
      this.inbox.set(id, [...(this.inbox.get(id) ?? []), { text, attachments, internal: false }])
      this.handleEvent(id, {
        type: 'notice',
        text: `Na fila (o agente está ocupado): ${text.replace(/\s+/g, ' ').slice(0, 120)}`,
      })
      return
    }
    const session = this.requireAgent(id)
    const live = this.live.get(id)!
    if (live.chat.info.title === NEW_TITLE) {
      const title = text.replace(/\s+/g, ' ').trim().slice(0, 60)
      live.chat = { ...live.chat, info: { ...live.chat.info, title } }
      this.deps.repo.update(id, { title })
      this.changed(live.chat.info.projectId)
    }
    void session.prompt(text, attachments, this.voice.has(id) ? VOICE_NOTE : undefined)
  }

  /** Sessões em modo voz, com o modelo que usavam antes (para devolver ao sair). */
  private readonly voice = new Map<string, { configId: string; value: string } | null>()

  /**
   * Liga ou desliga o modo voz de uma conversa: respostas curtas, para serem ouvidas, e um
   * modelo mais rápido enquanto durar. A troca de modelo não é salva como preferência.
   */
  async setVoiceMode(id: string, on: boolean): Promise<void> {
    if (on === this.voice.has(id)) return
    const live = this.live.get(id)
    if (!on) {
      const previous = this.voice.get(id)
      this.voice.delete(id)
      if (previous && live?.agent)
        await live.agent.setConfig(previous.configId, previous.value).catch(() => {})
      return
    }
    this.voice.set(id, null)
    const model = live?.chat.configOptions?.find((o) => o.category === 'model')
    const fast = model && fastModel(model.options)
    if (!model || !fast || fast === model.currentValue || !live?.agent) return
    try {
      await live.agent.setConfig(model.id, fast)
      if (this.voice.has(id)) this.voice.set(id, { configId: model.id, value: model.currentValue })
    } catch {
      // Sem troca de modelo: o modo voz funciona, só mais devagar.
    }
  }

  /** Mensagens de outros agentes esperando a sessão ficar livre (uma fila por sessão). */
  private readonly inbox = new Map<
    string,
    { text: string; attachments: string[]; internal: boolean }[]
  >()

  /**
   * Entrega uma mensagem a uma sessão sem esperar: se ela está livre, vira um turno agora;
   * se está trabalhando (ou ainda abrindo), entra na fila e é enviada quando o turno
   * acabar. É assim que maestro, gerentes e agentes conversam sem travar uns aos outros.
   */
  enqueue(id: string, text: string): void {
    const live = this.live.get(id)
    if (!live || live.chat.status === 'error' || live.chat.status === 'closed') {
      // Sessão fechada: religa e manda assim que estiver pronta.
      this.inbox.set(id, [...(this.inbox.get(id) ?? []), { text, attachments: [], internal: true }])
      if (!live) this.open(id)
      else this.restart(id)
      return
    }
    if (
      live.chat.status === 'ready' &&
      live.agent &&
      !this.pendingPrompts.has(id) &&
      !this.deps.heldBack?.(id)
    ) {
      live.internalPrompt = true
      this.prompt(id, text)
      return
    }
    this.inbox.set(id, [...(this.inbox.get(id) ?? []), { text, attachments: [], internal: true }])
  }

  /** Entrega a próxima mensagem da fila, se a sessão está livre e não está segurada. */
  private deliverNext(id: string): void {
    const live = this.live.get(id)
    if (!live?.agent || live.chat.status !== 'ready' || this.deps.heldBack?.(id)) return
    const queue = this.inbox.get(id)
    const next = queue?.shift()
    if (queue?.length === 0) this.inbox.delete(id)
    if (next === undefined) return
    live.internalPrompt = next.internal
    this.prompt(id, next.text, next.attachments)
  }

  /** Retomada (fim da pausa ou do limite): anda com as filas de quem está livre. */
  flushInboxes(): void {
    for (const id of [...this.inbox.keys()]) this.deliverNext(id)
  }

  /** Esvazia a fila de uma sessão (pedido encerrado pelo usuário). */
  clearInbox(id: string): void {
    this.inbox.delete(id)
    this.pendingPrompts.delete(id)
  }

  /** Estado resumido de uma sessão (para o organograma). */
  statusOf(id: string): { status: SessionStatus; live: boolean; report: StatusReport | null } {
    const live = this.live.get(id)
    if (!live) return { status: 'closed', live: false, report: null }
    const report = live.report
      ? {
          status: live.report.status,
          summary: live.report.summary,
          question: live.report.question,
        }
      : null
    return { status: live.chat.status, live: true, report }
  }

  cancel(id: string): Promise<void> {
    return this.requireAgent(id).cancel()
  }

  /**
   * Troca modelo, modo de permissão etc. A escolha fica salva na conversa e vira o
   * padrão das próximas conversas com o mesmo agente.
   */
  async setConfig(id: string, configId: string, value: string): Promise<SessionConfigOption[]> {
    const options = await this.requireAgent(id).setConfig(configId, value)
    const category = options.find((o) => o.id === configId)?.category
    if (category) {
      const stored = this.deps.repo.get(id)
      this.deps.repo.update(id, { config: { ...stored.config, [category]: value } })
      const agentId = stored.summary.agentId
      this.deps.repo.saveAgentPreferences(agentId, {
        ...this.deps.repo.agentPreferences(agentId),
        [category]: value,
      })
    }
    return options
  }

  respondPermission(id: string, requestId: string, optionId: string | null): void {
    // Aprovações pedidas pelo próprio Clawos (ex.: apagar uma caixa de e-mail).
    const approval = this.pendingApprovals.get(requestId)
    if (approval) {
      this.pendingApprovals.delete(requestId)
      if (this.live.has(id)) {
        this.handleEvent(id, { type: 'permission_resolved', requestId, optionId })
        this.handleEvent(id, { type: 'status_change', status: 'working' })
      }
      approval.resolve(optionId === APPROVE)
      return
    }
    this.requireAgent(id).respondPermission(requestId, optionId)
  }

  private readonly pendingApprovals = new Map<
    string,
    { sessionId: string; resolve: (approved: boolean) => void }
  >()

  /**
   * Pede aprovação ao usuário para uma ação sem volta feita por uma ferramenta do Clawos.
   * Usa o mesmo cartão "Permitir?" das permissões do agente.
   */
  requestApproval(id: string, title: string): Promise<boolean> {
    const live = this.live.get(id)
    if (!live) throw new Error('A sessão não está ativa.')
    const requestId = randomUUID()
    return new Promise((resolve) => {
      this.pendingApprovals.set(requestId, { sessionId: id, resolve })
      this.handleEvent(id, {
        type: 'permission_request',
        requestId,
        toolCallId: '',
        title,
        options: [
          { id: APPROVE, name: 'Permitir', kind: 'allow_once' },
          { id: 'deny', name: 'Negar', kind: 'reject_once' },
        ],
      })
      this.handleEvent(id, { type: 'status_change', status: 'awaiting_permission' })
      this.deps.notify(live.chat.info, 'permission', title)
    })
  }

  /** Guarda um valor no cofre do projeto da conversa (ferramentas do Clawos). */
  storeProjectSecret(id: string, name: string, value: string): void {
    this.deps.secrets.set(this.deps.repo.get(id).summary.projectId, name, value)
  }

  rename(id: string, title: string): void {
    const clean = title.trim()
    if (!clean) return
    this.deps.repo.update(id, { title: clean })
    const live = this.live.get(id)
    if (live) live.chat = { ...live.chat, info: { ...live.chat.info, title: clean } }
    this.changed(this.deps.repo.get(id).summary.projectId)
  }

  /** Reinicia o processo do agente (após erro ou queda), retomando a conversa. */
  restart(id: string): ChatState {
    this.stop(id)
    return this.open(id)
  }

  /** Encerra o processo do agente; o histórico fica salvo. */
  stop(id: string): void {
    const live = this.live.get(id)
    if (!live) return
    this.cancelSecrets(id)
    live.agent?.close()
    this.flush(id)
    this.live.delete(id)
    this.edits.forget(id)
    this.deps.clawosMcp?.revoke(id)
    this.changed(live.chat.info.projectId)
  }

  /** Apaga a conversa; numa sessão em worktree, descarta também a worktree e a branch. */
  async delete(id: string): Promise<void> {
    const stored = this.deps.repo.get(id)
    const live = this.live.get(id)
    if (live) {
      this.cancelSecrets(id)
      live.agent?.close()
      if (live.saveTimer) clearTimeout(live.saveTimer)
      this.live.delete(id)
    }
    this.edits.forget(id)
    this.deps.clawosMcp?.revoke(id)
    this.inbox.delete(id)
    this.pendingPrompts.delete(id)
    if (stored.worktree) await this.deps.worktrees.discard(stored.projectPath, stored.worktree)
    this.deps.repo.delete(id)
    this.changed(stored.summary.projectId)
  }

  /**
   * Troca a pasta do projeto (a pessoa a moveu no computador). As conversas abertas são
   * encerradas e religam na pasta nova ao serem reabertas.
   */
  async relocateProject(projectId: string, path: string): Promise<Project> {
    const before = this.deps.projects.get(projectId)
    const project = this.deps.projects.relocate(projectId, path)
    if (project.path === before.path) return project
    const stored = this.deps.repo.list(projectId)
    for (const { summary } of stored) this.stop(summary.id)
    const worktrees = stored.flatMap((s) => (s.worktree ? [s.worktree.path] : []))
    await this.deps.worktrees.repair(project.path, worktrees)
    carryClaudeHistory(before.path, project.path)
    this.changed(projectId)
    return project
  }

  // -------------------------------------------------------------------------
  // Worktrees

  async worktreeDiff(id: string): Promise<WorktreeDiff> {
    return this.deps.worktrees.diff(this.requireWorktree(id).worktree)
  }

  async worktreeMerge(id: string): Promise<MergeResult> {
    const { worktree, projectPath, summary } = this.requireWorktree(id)
    const title = this.live.get(id)?.chat.info.title ?? summary.title
    const result = await this.deps.worktrees.merge(projectPath, worktree, title)
    const conflicts =
      result.conflicts.length > 0 ? ` Arquivos em conflito: ${result.conflicts.join(', ')}.` : ''
    this.handleEvent(id, { type: 'notice', text: `${result.message}${conflicts}` })
    return result
  }

  /** Pasta onde o agente da conversa trabalha (a worktree, nas sessões isoladas). */
  cwdOf(id: string): { cwd: string; projectId: string } {
    const { summary } = this.deps.repo.get(id)
    return { cwd: summary.cwd, projectId: summary.projectId }
  }

  worktreePath(id: string): string {
    return this.requireWorktree(id).worktree.path
  }

  private requireWorktree(id: string) {
    const stored = this.deps.repo.get(id)
    if (!stored.worktree) throw new Error('Esta sessão não usa worktree isolada.')
    return { ...stored, worktree: stored.worktree }
  }

  activeCount(): number {
    return [...this.live.values()].filter((l) => l.agent).length
  }

  /** Grava agora o histórico de todas as conversas abertas (ex.: o Mac vai desligar). */
  flushAll(): void {
    for (const id of this.live.keys()) this.flush(id)
  }

  // -------------------------------------------------------------------------
  // Campo seguro para chaves

  private readonly pendingSecrets = new Map<
    string,
    { sessionId: string; name: string; resolve: (result: SecretRequestResult) => void }
  >()

  /** Valor de uma variável do cofre para a sessão: a do projeto vence a global. */
  private secretFor(projectId: string, name: string): string | null {
    return this.deps.secrets.get(projectId, name) ?? this.deps.sharedMcps.secret(name)
  }

  /**
   * O agente precisa de uma chave: mostra o campo seguro no chat e espera a resposta.
   * O valor vai do campo direto para o cofre — não entra em evento nem no histórico.
   */
  requestSecret(id: string, request: SecretRequest): Promise<SecretRequestResult> {
    const live = this.live.get(id)
    if (!live) throw new Error('A sessão não está ativa.')
    if (!ENV_NAME.test(request.name)) throw new Error(`Nome de variável inválido: ${request.name}`)
    if (!request.replace && this.secretFor(live.chat.info.projectId, request.name) !== null)
      return Promise.resolve({ outcome: 'exists' })
    const requestId = randomUUID()
    return new Promise((resolve) => {
      this.pendingSecrets.set(requestId, { sessionId: id, name: request.name, resolve })
      this.handleEvent(id, {
        type: 'secret_request',
        requestId,
        name: request.name,
        reason: request.reason,
        where: request.where,
      })
      this.handleEvent(id, { type: 'status_change', status: 'awaiting_permission' })
      this.deps.notify(live.chat.info, 'permission', `Chave necessária: ${request.name}`)
    })
  }

  /** Resposta do campo seguro. `value` null = o usuário pulou. */
  provideSecret(id: string, requestId: string, value: string | null, scope: SecretScope): void {
    const pending = this.pendingSecrets.get(requestId)
    const live = this.live.get(id)
    const item = live?.chat.items.find((i) => i.kind === 'secret' && i.id === requestId)
    const name = pending?.name ?? (item?.kind === 'secret' ? item.name : null)
    if (!name) throw new Error('Pedido de chave não encontrado.')
    const clean = value?.trim() ?? ''
    if (clean) {
      const projectId = this.deps.repo.get(id).summary.projectId
      if (scope === 'global') this.deps.sharedMcps.setSecret(name, clean)
      else this.deps.secrets.set(projectId, name, clean)
    }
    const result: SecretRequestResult = clean ? { outcome: 'saved', scope } : { outcome: 'skipped' }
    this.pendingSecrets.delete(requestId)
    if (live) {
      this.handleEvent(id, { type: 'secret_resolved', requestId, ...result })
      // O agente estava parado esperando a ferramenta; volta a trabalhar.
      if (pending && live.chat.status === 'awaiting_permission')
        this.handleEvent(id, { type: 'status_change', status: 'working' })
    }
    pending?.resolve(result)
  }

  /** Conversa fechando: quem esperava uma chave recebe "cancelado". */
  private cancelSecrets(id: string): void {
    for (const [requestId, question] of this.pendingQuestions) {
      if (question.sessionId !== id) continue
      this.pendingQuestions.delete(requestId)
      if (this.live.has(id))
        this.handleEvent(id, { type: 'question_resolved', requestId, answer: null })
      question.resolve(null)
    }
    this.decisionsChanged()
    for (const [requestId, approval] of this.pendingApprovals) {
      if (approval.sessionId !== id) continue
      this.pendingApprovals.delete(requestId)
      if (this.live.has(id))
        this.handleEvent(id, { type: 'permission_resolved', requestId, optionId: null })
      approval.resolve(false)
    }
    for (const [requestId, pending] of this.pendingSecrets) {
      if (pending.sessionId !== id) continue
      this.pendingSecrets.delete(requestId)
      if (this.live.has(id))
        this.handleEvent(id, { type: 'secret_resolved', requestId, outcome: 'cancelled' })
      pending.resolve({ outcome: 'cancelled' })
    }
  }

  /** Grava variáveis do cofre num .env da pasta da conversa (os valores não saem daqui). */
  writeEnvFile(id: string, file: string, variables: Record<string, string>) {
    const { summary } = this.deps.repo.get(id)
    const values: Record<string, string> = {}
    const missing: string[] = []
    for (const [envName, secretName] of Object.entries(variables)) {
      // Credenciais das conexões do próprio Clawos não vão para arquivos do projeto.
      if (RESERVED_SECRET.test(secretName))
        throw new Error(
          `${secretName} é uma credencial de conexão do Clawos e não pode ser gravada em arquivo. Use as ferramentas cpanel_*.`,
        )
      const value = this.secretFor(summary.projectId, secretName)
      if (value === null) missing.push(secretName)
      else values[envName] = value
    }
    if (missing.length > 0)
      throw new Error(
        `Variáveis que ainda não estão no cofre: ${missing.join(', ')}. Peça com request_secret.`,
      )
    return writeEnvFile(summary.cwd, file, values)
  }

  stopAll(): void {
    for (const id of [...this.live.keys()]) this.stop(id)
  }

  // -------------------------------------------------------------------------

  private startAgent(
    summary: SessionSummary,
    resumeAcpSessionId: string | null,
    items: ChatState['items'],
    config: SessionConfigChoice | null = null,
  ): void {
    // Conversa nova (ou anterior a esta opção) herda a última escolha feita com o agente;
    // a permissão padrão do projeto, se houver, vale para o modo. O que foi escolhido
    // dentro da própria conversa sempre prevalece.
    // A política de autonomia do projeto, quando definida, decide o modo: "autônomo com
    // limites" roda pedindo permissão para o Clawos poder barrar o que é sensível (ele
    // aprova o resto na hora); "livre" não pede nada. Sem política, vale o padrão antigo.
    const level = this.autonomyOf(summary.projectId)?.level
    const permission: PermissionDefault | null = level
      ? level === 'free'
        ? 'auto'
        : 'ask'
      : this.deps.projects.get(summary.projectId).permissionDefault
    const projectMode = permission ? getAgent(summary.agentId).permissionModes?.[permission] : null
    const choice = {
      ...this.deps.repo.agentPreferences(summary.agentId),
      ...(projectMode && { mode: projectMode }),
      ...config,
    }
    const live: LiveSession = {
      agent: null,
      chat: { ...createChatState(summary), items },
      saveTimer: null,
      turn: { worked: false, reported: false },
      continuations: 0,
      autoPrompt: false,
      internalPrompt: false,
      workedSinceReport: false,
      report: null,
    }
    this.live.set(summary.id, live)

    const emit = (event: SessionEvent) => this.handleEvent(summary.id, event)

    void this.deps.branchOf(summary.cwd).then((branch) => {
      if (branch === summary.branch) return
      this.deps.repo.update(summary.id, { branch })
      this.changed(summary.projectId)
    })

    void this.compileFor(summary).then(
      (compiled) => {
        if (this.live.get(summary.id) !== live) return // fechada enquanto compilava
        live.agent = new AgentSession({
          id: summary.id,
          agentId: summary.agentId,
          cwd: summary.cwd,
          compiled,
          resumeAcpSessionId,
          hasHistory: items.some((i) => i.kind === 'user'),
          config: choice,
          emit,
          onAcpSessionId: (acpSessionId) => this.deps.repo.update(summary.id, { acpSessionId }),
          // Lida a cada pedido: mudar a política nas configurações vale na hora.
          policy: (action) => {
            const autonomy = this.autonomyOf(summary.projectId)
            return autonomy?.level === 'limited'
              ? classifyAction(action, autonomy.alwaysAsk)
              : undefined
          },
        })
        void live.agent.start()
      },
      (error: Error) => {
        emit({ type: 'error', message: error.message })
        emit({ type: 'status_change', status: 'error' })
      },
    )
  }

  private async compileFor(summary: SessionSummary): Promise<CompiledSession> {
    const project = this.deps.projects.get(summary.projectId)
    const globalMcp = await this.deps.globalMcps(summary.agentId)
    const { config: projectConfig, error } = this.deps.projects.readConfig(project.path)
    if (error) throw new Error(error)
    // MCPs ativos em todos os projetos (Configurações do Clawos) entram junto com os do
    // projeto; o do projeto vence se o nome repetir, e o projeto pode desligar um global.
    const shared = this.deps.sharedMcps.forProject(project.id, projectConfig.mcpServers)
    // O MCP do próprio Clawos entra por último: o nome é reservado e vence qualquer outro.
    const internal = await this.deps.clawosMcp?.configFor(summary.id)
    const config = {
      ...projectConfig,
      mcpServers: {
        ...shared,
        ...projectConfig.mcpServers,
        ...(internal && { [CLAWOS_MCP_NAME]: internal }),
      },
    }
    const compiled = compile({
      extraInstructions: this.deps.roleInstructions?.(summary),
      agentId: summary.agentId,
      projectPath: project.path,
      config,
      secret: (name) =>
        this.deps.secrets.get(project.id, name) ?? this.deps.sharedMcps.secret(name),
      readText: (path) => {
        try {
          return readFileRetrying(path, 'utf8')
        } catch {
          return null
        }
      },
      generatedDir: join(this.deps.generatedRoot, summary.id),
      globalMcp,
      npxPrefix: this.deps.npxPrefix,
    })
    materialize(join(this.deps.generatedRoot, summary.id), compiled)
    return compiled
  }

  private handleEvent(id: string, event: SessionEvent): void {
    const live = this.live.get(id)
    if (!live) return
    live.chat = applyEvent(live.chat, event)
    this.deps.send('session:event', { sessionId: id, event })
    if (DECISION_EVENTS.has(event.type)) {
      if ('requestId' in event) {
        if (event.type.endsWith('_request')) this.requestedAt.set(event.requestId, Date.now())
        else this.requestedAt.delete(event.requestId)
      }
      this.decisionsChanged()
    }
    this.trackEdits(id, live, event)

    if (event.type === 'status_change') {
      this.deps.repo.update(id, { status: event.status })
      this.changed(live.chat.info.projectId)
      const pending = this.pendingPrompts.get(id)
      if (event.status === 'ready' && pending) {
        this.pendingPrompts.delete(id)
        this.prompt(id, pending.text, pending.attachments)
      } else if (event.status === 'ready') {
        // Livre: atende a próxima mensagem que outro agente deixou na fila.
        this.deliverNext(id)
      }
    }
    if (event.type === 'permission_request') {
      this.deps.notify(live.chat.info, 'permission', event.title)
    }
    if (event.type === 'user_message') {
      // Mensagem do usuário zera a contagem; a continuação automática não.
      if (!live.autoPrompt) {
        live.continuations = 0
        // O usuário respondeu: o aviso de estado anterior já foi visto. Mensagem de outro
        // agente não conta (senão o relato do Revisor apagaria a entrega recém-liberada).
        if (!live.internalPrompt) live.report = null
      }
      live.autoPrompt = false
      live.internalPrompt = false
      live.turn = { worked: false, reported: false }
    }
    if (event.type === 'tool_call_start' && WORK_KINDS.has(event.toolCall.kind)) {
      live.turn.worked = true
      live.workedSinceReport = true
    }
    if (event.type === 'error') this.deps.onSessionError?.(id)
    // Limite da assinatura: vem como erro ou como uma resposta curta do agente.
    if (event.type === 'error' || event.type === 'turn_end') {
      const last = live.chat.items.at(-1)
      const text =
        event.type === 'error' ? event.message : last?.kind === 'assistant' ? last.text : ''
      const until = text ? detectLimit(text, Date.now()) : null
      if (until !== null) {
        this.deps.onLimit?.(id, until)
        const time = new Date(until).toLocaleTimeString('pt-BR', {
          hour: '2-digit',
          minute: '2-digit',
        })
        this.handleEvent(id, {
          type: 'notice',
          text: `Limite da assinatura atingido. O Clawos segura o time e retoma sozinho por volta das ${time}.`,
        })
      }
    }
    const continuing = event.type === 'turn_end' && this.continueIfUnfinished(id, live, event)
    if (event.type === 'turn_end' && event.stopReason !== 'cancelled' && !continuing) {
      const last = live.chat.items.findLast((i) => i.kind === 'assistant')
      this.deps.notify(
        live.chat.info,
        'finished',
        last?.kind === 'assistant' ? last.text : 'Turno concluído.',
      )
    }
    // Mensagem do usuário, fim de turno, erro e pedido de permissão vão direto para o
    // disco; o streaming da resposta é gravado a cada segundo.
    if (
      event.type === 'user_message' ||
      event.type === 'turn_end' ||
      event.type === 'error' ||
      event.type === 'permission_request'
    ) {
      this.flush(id)
    } else {
      this.scheduleSave(id)
    }
  }

  /** Política de autonomia do projeto, lida do project.yaml. */
  private autonomyOf(projectId: string): AutonomyConfig | undefined {
    try {
      const project = this.deps.projects.get(projectId)
      return this.deps.projects.readConfig(project.path).config.autonomy
    } catch {
      return undefined
    }
  }

  /**
   * O agente parou depois de trabalhar, sem dizer se terminou: manda continuar sozinho,
   * até o limite do projeto. Retorna true se uma continuação foi agendada.
   */
  private continueIfUnfinished(
    id: string,
    live: LiveSession,
    event: Extract<SessionEvent, { type: 'turn_end' }>,
  ): boolean {
    const autonomy = this.autonomyOf(live.chat.info.projectId)
    const decision = continuationDecision({
      autonomy,
      stopReason: event.stopReason,
      worked: live.turn.worked,
      reported: live.turn.reported,
      count: live.continuations,
      queued: this.pendingPrompts.has(id),
    })
    if (decision === 'limit')
      this.handleEvent(id, {
        type: 'notice',
        text: `O agente parou sem informar o estado depois de ${live.continuations} continuações automáticas. Confira a conversa.`,
      })
    if (decision !== 'continue') return false
    live.continuations += 1
    live.autoPrompt = true
    // Enviada quando o agente voltar a "pronto" (logo após este fim de turno).
    this.pendingPrompts.set(id, { text: continuationPrompt(autonomy), attachments: [] })
    return true
  }

  /** O agente informou o estado da tarefa (ferramenta `report_status`). */
  reportStatus(id: string, report: StatusReport): void {
    const live = this.live.get(id)
    if (!live) throw new Error('A sessão não está ativa.')
    live.turn.reported = true
    const worked = live.workedSinceReport
    live.workedSinceReport = false
    // Relato de um agente de função sobe para o gerente dele, não para o usuário; o do
    // gerente pode ficar retido até o Revisor aprovar.
    if (this.deps.onReport?.(id, report, worked) === 'internal') return
    this.setReport(id, report)
  }

  /** Publica o estado de uma sessão na caixa de decisões (entrega, bloqueio ou pergunta). */
  setReport(id: string, report: StatusReport): void {
    const live = this.live.get(id)
    if (!live) return
    live.report = { ...report, at: Date.now() }
    if (report.status !== 'done')
      this.deps.notify(live.chat.info, 'permission', report.question ?? report.summary)
    this.decisionsChanged()
  }

  // -------------------------------------------------------------------------
  // Caixa de decisões

  private readonly pendingQuestions = new Map<
    string,
    { sessionId: string; resolve: (answer: string | null) => void }
  >()
  /** Quando cada pedido pendente chegou (para ordenar a caixa de decisões). */
  private readonly requestedAt = new Map<string, number>()

  /** Pergunta do agente ao usuário (`ask_user`): espera a resposta sem encerrar o turno. */
  askUser(
    id: string,
    input: { question: string; options: string[]; context?: string },
  ): Promise<string | null> {
    const live = this.live.get(id)
    if (!live) throw new Error('A sessão não está ativa.')
    const requestId = randomUUID()
    return new Promise((resolve) => {
      this.pendingQuestions.set(requestId, { sessionId: id, resolve })
      this.handleEvent(id, { type: 'question_request', requestId, ...input })
      this.handleEvent(id, { type: 'status_change', status: 'awaiting_permission' })
      this.deps.notify(live.chat.info, 'permission', input.question)
    })
  }

  /** Resposta do usuário a uma pergunta do agente. */
  answerQuestion(id: string, requestId: string, answer: string | null): void {
    const pending = this.pendingQuestions.get(requestId)
    if (!pending) throw new Error('Esta pergunta já foi respondida ou a conversa foi encerrada.')
    const clean = answer?.trim() || null
    this.pendingQuestions.delete(requestId)
    if (this.live.has(id)) {
      this.handleEvent(id, { type: 'question_resolved', requestId, answer: clean })
      this.handleEvent(id, { type: 'status_change', status: 'working' })
    }
    pending.resolve(clean)
  }

  /** O usuário viu o aviso de estado (entrega ou bloqueio) de uma conversa. */
  dismissReport(id: string): void {
    const live = this.live.get(id)
    if (!live?.report) return
    live.report = null
    this.decisionsChanged()
  }

  /** Tudo que espera o usuário agora, de todas as conversas ativas, do mais antigo. */
  decisions(): Decision[] {
    const out: Decision[] = []
    for (const [sessionId, live] of this.live) {
      const { projectId, title, agentId } = live.chat.info
      const base = { sessionId, projectId, sessionTitle: title, agentId }
      for (const item of live.chat.items) {
        const pending =
          (item.kind === 'permission' && item.resolution === undefined) ||
          (item.kind === 'secret' && item.outcome === undefined) ||
          (item.kind === 'question' && item.answer === undefined)
        if (!pending) continue
        out.push({
          ...base,
          id: item.id,
          at: this.requestedAt.get(item.id) ?? 0,
          item: item as Decision['item'],
        })
      }
      if (live.report) {
        const { at, ...report } = live.report
        out.push({ ...base, id: `report:${sessionId}`, at, report })
      }
    }
    return out.sort((a, b) => a.at - b.at)
  }

  private decisionsTimer: NodeJS.Timeout | null = null

  /** Avisa as telas que a caixa de decisões mudou (agrupando rajadas de eventos). */
  private decisionsChanged(): void {
    this.decisionsTimer ??= setTimeout(() => {
      this.decisionsTimer = null
      this.deps.send('decisions:changed', {})
    }, 50)
  }

  /** Avisa quando outra sessão na mesma pasta já editou o arquivo que esta acabou de editar. */
  private trackEdits(id: string, live: LiveSession, event: SessionEvent): void {
    const toolCallId =
      event.type === 'tool_call_update'
        ? event.toolCallId
        : event.type === 'tool_call_start'
          ? event.toolCall.id
          : null
    if (!toolCallId) return
    const item = live.chat.items.find((i) => i.kind === 'tool' && i.id === toolCallId)
    if (item?.kind !== 'tool') return
    const { toolCall } = item
    if (toolCall.status !== 'completed' || !['edit', 'delete', 'move'].includes(toolCall.kind))
      return
    if (this.deps.repo.get(id).worktree) return // worktree isolada: sem risco

    const files = new Set([
      ...toolCall.locations,
      ...toolCall.content.flatMap((c) => (c.type === 'diff' ? [c.path] : [])),
    ])
    for (const file of files) {
      for (const otherId of this.edits.record(file, id)) {
        const other = this.live.get(otherId)
        if (!other || other.chat.info.cwd !== live.chat.info.cwd) continue
        const text = (title: string) =>
          `Atenção: ${file} também foi editado pela sessão "${title}" nesta mesma pasta. Para trabalho em paralelo no mesmo código, prefira uma worktree isolada.`
        this.handleEvent(id, { type: 'notice', text: text(other.chat.info.title) })
        this.handleEvent(otherId, { type: 'notice', text: text(live.chat.info.title) })
      }
    }
  }

  private scheduleSave(id: string): void {
    const live = this.live.get(id)
    if (!live || live.saveTimer) return
    live.saveTimer = setTimeout(() => this.flush(id), 1000)
  }

  private flush(id: string): void {
    const live = this.live.get(id)
    if (!live) return
    if (live.saveTimer) clearTimeout(live.saveTimer)
    live.saveTimer = null
    this.deps.repo.saveItems(id, live.chat.items)
  }

  private requireAgent(id: string): AgentSession {
    const agent = this.live.get(id)?.agent
    if (!agent) throw new Error('A sessão não está ativa.')
    return agent
  }

  private withLiveStatus(summary: SessionSummary): SessionSummary {
    const live = this.live.get(summary.id)
    if (!live) return summary
    return {
      ...summary,
      title: live.chat.info.title,
      status: live.chat.status,
      live: Boolean(live.agent),
    }
  }

  private changed(projectId: string): void {
    this.deps.send('sessions:changed', { projectId })
  }
}
