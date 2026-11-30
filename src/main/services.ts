import { npxPrefixDir } from './mcp/npxPrefix'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, Notification, safeStorage } from 'electron'
import type { SessionInfo } from '@shared/types'
import { globalMcps } from './agents/detect'
import { ClawosMcpServer } from './clawos/ClawosMcpServer'
import { CLAWOS_MCP_NAME, clawosTools, type SessionContextInfo } from './clawos/tools'
import { CpanelClient, type CpanelCredentials } from './cpanel/CpanelClient'
import { cpanelTools, emailSecretName, generatePassword } from './cpanel/cpanelTools'
import { buildCatalogEntry, catalogEntry, MCP_CATALOG } from '@shared/mcpCatalog'
import { REVIEWER_NAME } from '@shared/org'
import { OrgManager } from './org/OrgManager'
import { RoutineRepo } from './routines/RoutineRepo'
import { RoutineScheduler } from './routines/RoutineScheduler'
import { cloneProject, createProjectFolder, ensureProjectsHome } from './projects/projectsHome'
import { orgTools } from './org/orgTools'
import { getDb } from './db'
import { LayoutRepo } from './layouts/LayoutRepo'
import { broadcast } from './remote/bus'
import { currentBranch } from './projects/files'
import { ProjectManager } from './projects/ProjectManager'
import { SharedMcpStore } from './mcp/SharedMcpStore'
import { SecretStore } from './secrets/SecretStore'
import { SessionManager } from './sessions/SessionManager'
import { PinRepo } from './sessions/PinRepo'
import { SessionRepo } from './sessions/SessionRepo'
import { TaskRepo } from './tasks/TaskRepo'
import { WorktreeManager } from './worktrees/WorktreeManager'

/** Instâncias únicas do processo main, criadas após `app.whenReady()`. */
export interface Services {
  projects: ProjectManager
  secrets: SecretStore
  sessions: SessionManager
  layouts: LayoutRepo
  tasks: TaskRepo
  sharedMcps: SharedMcpStore
  pins: PinRepo
  org: OrgManager
  routines: RoutineScheduler
}

/** Ferramentas gerais que o maestro também usa (ele não mexe em chaves nem em arquivos). */
const MAESTRO_BASE = new Set(['ask_user', 'report_status'])
/** Ferramentas gerais do Revisor (o parecer é a ferramenta própria dele). */
const REVIEWER_BASE = new Set(['clawos_info'])

/** Evento para todas as interfaces (janelas e aparelhos do acesso remoto). */
export function sendToAll(channel: string, payload: unknown): void {
  broadcast(channel, payload)
}

/** Notificação do SO quando a janela não está em foco; o clique abre a sessão. */
function notify(session: SessionInfo, kind: 'finished' | 'permission', detail: string): void {
  const focused = BrowserWindow.getAllWindows().some((w) => w.isFocused())
  if (focused || !Notification.isSupported()) return
  const notification = new Notification({
    title:
      kind === 'permission'
        ? `${session.title} — aguardando aprovação`
        : `${session.title} — concluído`,
    body: detail.replace(/\s+/g, ' ').slice(0, 180),
    silent: false,
  })
  notification.on('click', () => {
    const window = BrowserWindow.getAllWindows()[0]
    if (window) {
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
    }
    sendToAll('session:focus', { projectId: session.projectId, sessionId: session.id })
  })
  notification.show()
}

/** Nomes, no cofre global, da conexão com o cPanel (Configurações → HostGator). */
export const CPANEL_SECRETS = {
  host: 'CPANEL_HOST',
  user: 'CPANEL_USER',
  token: 'CPANEL_TOKEN',
} as const

export function cpanelCredentials(store: SharedMcpStore): CpanelCredentials | null {
  const host = store.secret(CPANEL_SECRETS.host)
  const user = store.secret(CPANEL_SECRETS.user)
  const token = store.secret(CPANEL_SECRETS.token)
  return host && user && token ? { host, user, token } : null
}

let services: Services | null = null

export function initServices(): Services {
  const db = getDb()
  const projects = new ProjectManager(db)
  const cipher = {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (value: string) => safeStorage.encryptString(value),
    decrypt: (value: Buffer) => safeStorage.decryptString(value),
  }
  const secrets = new SecretStore(db, cipher)
  const sharedMcps = new SharedMcpStore(db, cipher)
  // A pasta padrão dos projetos existe desde a primeira abertura do app.
  try {
    ensureProjectsHome(projects.home())
  } catch {
    // Sem permissão em Documentos: a pasta é criada quando o primeiro projeto for feito.
  }
  const sessionRepo = new SessionRepo(db)
  const tasks = new TaskRepo(db)

  // Contexto que o agente pode consultar pela ferramenta `clawos_info` (nomes, sem valores).
  const sessionInfo = (sessionId: string): SessionContextInfo => {
    const { summary } = sessionRepo.get(sessionId)
    const project = projects.get(summary.projectId)
    const { config } = projects.readConfig(project.path)
    const mcps = { ...sharedMcps.forProject(project.id, config.mcpServers), ...config.mcpServers }
    return {
      projeto: { nome: project.name, pasta: project.path },
      sessao: {
        titulo: summary.title,
        agente: summary.agentId,
        pasta: summary.cwd,
        modo: summary.mode,
        branch: summary.branch,
      },
      mcps: [...Object.keys(mcps), CLAWOS_MCP_NAME],
      variaveis: {
        projeto: secrets.names(project.id),
        // Credenciais de conexão do próprio Clawos não entram na lista.
        global: sharedMcps.secretNames().filter((name) => !/^CPANEL_/.test(name)),
      },
      tarefasAbertas: tasks.openCounts()[project.id] ?? 0,
    }
  }
  // `sessions` é criado logo abaixo; as ferramentas só rodam depois, com uma conversa aberta.
  const baseTools = clawosTools({
    info: sessionInfo,
    requestSecret: (id, request) => sessions.requestSecret(id, request),
    writeEnvFile: (id, file, variables) => sessions.writeEnvFile(id, file, variables),
    reportStatus: (id, report) => sessions.reportStatus(id, report),
    askUser: (id, question) => sessions.askUser(id, question),
  })
  const hostingTools = cpanelTools({
    client: () => {
      const credentials = cpanelCredentials(sharedMcps)
      return credentials ? new CpanelClient(credentials) : null
    },
    storeSecret: (id, name, value) => sessions.storeProjectSecret(id, name, value),
    approve: (id, title) => sessions.requestApproval(id, title),
    // Estado anterior de cada alteração de DNS, uma linha por alteração, para desfazer.
    history: (entry) =>
      appendFileSync(
        join(app.getPath('userData'), 'cpanel-historico.jsonl'),
        `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`,
      ),
  })
  const roleTools = orgTools({
    routines: {
      list: () => routines.list(),
      save: (input) => routines.save(input),
      runNow: (id) => routines.runNow(id),
      delete: (id) => routines.delete(id),
    },
    org: {
      overview: () => org.overview(),
      team: (projectId) => org.team(projectId),
      delegate: (project, request) => org.delegate(project, request),
      assign: (sessionId, role, task) => org.assign(sessionId, role, task),
      message: (project, role, text) => org.message(project, role, text),
      approveTeam: (projectId, roles) => org.approveTeam(projectId, roles),
      teamAllows: (projectId, role) => org.teamAllows(projectId, role),
      extendTeam: (projectId, role) => org.extendTeam(projectId, role),
      teamSize: (projectId) => org.teamSize(projectId),
      pause: (projectId, paused) => org.pause(projectId, paused),
      stop: (projectId) => org.stop(projectId),
      findProject: (ref) => org.findProject(ref),
      createProject: (name, gitUrl, servers) => org.createProject(name, gitUrl, servers),
      reviewVerdict: (id, verdict, notes) => org.reviewVerdict(id, verdict, notes),
    },
    caller: (id) => {
      const { summary } = sessionRepo.get(id)
      return { role: summary.role, projectId: summary.projectId }
    },
    askUser: (id, question) => sessions.askUser(id, question),
    setup: {
      // Conexões do catálogo que não pedem nada digitado (login no navegador ou nenhuma chave).
      connections: () => {
        const global = new Set(Object.keys(sharedMcps.list()))
        return MCP_CATALOG.flatMap((entry) => {
          if (entry.auth === 'token') return []
          try {
            buildCatalogEntry(entry, {})
          } catch {
            return []
          }
          return [
            {
              id: entry.id,
              name: entry.name,
              description: entry.description,
              global: global.has(entry.id),
            },
          ]
        })
      },
      buildConnection: (id) => {
        const entry = catalogEntry(id)
        if (!entry || entry.auth === 'token') return null
        const { name, server } = buildCatalogEntry(entry, {})
        return { name, server }
      },
      hosting: async () => {
        const credentials = cpanelCredentials(sharedMcps)
        if (!credentials) return null
        const info = await new CpanelClient(credentials).call<{
          main_domain: string
          addon_domains: string[]
          parked_domains: string[]
        }>('DomainInfo', 'list_domains')
        return { domains: [info.main_domain, ...info.addon_domains, ...info.parked_domains] }
      },
      createSubdomain: async (label, domain) => {
        const credentials = cpanelCredentials(sharedMcps)
        if (!credentials) throw new Error('cPanel não conectado.')
        const dir = `public_html/${label}`
        await new CpanelClient(credentials).call('SubDomain', 'addsubdomain', {
          domain: label,
          rootdomain: domain,
          dir,
        })
        return `Subdomínio ${label}.${domain} criado, servindo a pasta ${dir} da hospedagem.`
      },
      createEmail: async (projectId, email) => {
        const credentials = cpanelCredentials(sharedMcps)
        if (!credentials) throw new Error('cPanel não conectado.')
        const [local, domain] = email.split('@') as [string, string]
        const password = generatePassword()
        await new CpanelClient(credentials).call('Email', 'add_pop', {
          email: local,
          domain,
          password,
          quota: 1024,
        })
        const secret = emailSecretName(email)
        secrets.set(projectId, secret, password)
        return `Caixa ${email} criada. A senha está no cofre do projeto como ${secret}.`
      },
    },
  })
  // A lista é montada para quem chama: o maestro só despacha (não recebe as ferramentas de
  // projeto), o gerente ganha as de distribuir, e o cPanel só aparece depois de conectado.
  const clawosMcp = new ClawosMcpServer((sessionId) => {
    const { role, roleName } = sessionRepo.get(sessionId).summary
    if (role === 'maestro')
      return [...baseTools.filter((t) => MAESTRO_BASE.has(t.name)), ...roleTools.maestro]
    // O Revisor só lê e dá o parecer: sem ferramentas de hospedagem nem de relato.
    if (role === 'agent' && roleName === REVIEWER_NAME)
      return [...baseTools.filter((t) => REVIEWER_BASE.has(t.name)), ...roleTools.reviewer]
    return [
      ...baseTools,
      ...(cpanelCredentials(sharedMcps) ? hostingTools : []),
      ...(role === 'manager' ? roleTools.manager : []),
    ]
  })

  const sessions = new SessionManager({
    projects,
    secrets,
    repo: sessionRepo,
    clawosMcp,
    onReport: (id, report, worked) => org.report(id, report, worked),
    onSessionError: (id) => org.sessionError(id),
    heldBack: (id) => org.held(id),
    onLimit: (id, until) => org.limitHit(id, until),
    roleInstructions: (summary) => org.brief(summary),
    generatedRoot: join(app.getPath('userData'), 'generated'),
    npxPrefix: npxPrefixDir(),
    send: sendToAll,
    sharedMcps,
    notify,
    branchOf: currentBranch,
    globalMcps,
    worktrees: new WorktreeManager(join(app.getPath('userData'), 'worktrees')),
  })
  const org = new OrgManager({
    projects,
    sessions,
    repo: sessionRepo,
    dataDir: app.getPath('userData'),
    changed: () => sendToAll('org:changed', {}),
    createFolder: (name, gitUrl) =>
      gitUrl
        ? cloneProject(projects.home(), gitUrl, name)
        : createProjectFolder(projects.home(), name),
    projectsChanged: () => sendToAll('projects:changed', {}),
    onDeliver: (projectId, report) => routines.delivered(projectId, report),
  })
  const routines = new RoutineScheduler({
    repo: new RoutineRepo(db),
    delegate: (projectId, request) => org.routine(projectId, request),
    projectName: (projectId) => projects.list().find((p) => p.id === projectId)?.name ?? null,
    changed: () => {
      sendToAll('routines:changed', {})
      sendToAll('decisions:changed', {})
    },
  })
  services = {
    org,
    routines,
    projects,
    secrets,
    sessions,
    layouts: new LayoutRepo(db),
    tasks,
    sharedMcps,
    pins: new PinRepo(db),
  }
  return services
}

export function getServices(): Services {
  if (!services) throw new Error('Serviços ainda não inicializados.')
  return services
}
