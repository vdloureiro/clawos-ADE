/**
 * Tipos compartilhados entre main e renderer.
 *
 * A UI só conhece os eventos normalizados daqui (`SessionEvent`), nunca o formato
 * bruto de cada agente. A tradução ACP → SessionEvent vive em `main/agents/normalize.ts`.
 */
export type { AppInfo, ClawosApi } from './ipc'
export type { ChatItem, ChatState } from './chat'

export type { AgentId } from './agents'
import type { AgentId } from './agents'

// ---------------------------------------------------------------------------
// Status dos agentes (detecção de CLI)
// ---------------------------------------------------------------------------

export interface AgentStatus {
  id: AgentId
  name: string
  installed: boolean
  version: string | null
  /** `null` quando não dá para saber sem abrir uma sessão. */
  loggedIn: boolean | null
  /** Detalhe legível (ex.: método de login, erro de detecção). */
  detail: string | null
  installHint: string
  installUrl: string
}

// ---------------------------------------------------------------------------
// Sessões
// ---------------------------------------------------------------------------

export type SessionStatus =
  'starting' | 'ready' | 'working' | 'awaiting_permission' | 'error' | 'closed'

export type ToolKind =
  | 'read'
  | 'edit'
  | 'delete'
  | 'move'
  | 'search'
  | 'execute'
  | 'think'
  | 'fetch'
  | 'switch_mode'
  | 'other'

export type ToolStatus = 'pending' | 'in_progress' | 'completed' | 'failed'

export type ToolContent =
  | { type: 'text'; text: string }
  | { type: 'diff'; path: string; oldText: string | null; newText: string }
  | { type: 'terminal'; terminalId: string }

export interface ToolCallView {
  id: string
  title: string
  kind: ToolKind
  status: ToolStatus
  content: ToolContent[]
  locations: string[]
  /** Entrada bruta da ferramenta (ex.: `{ command }` no Bash), para a visão expandida. */
  input?: unknown
  output?: string
}

export interface PlanEntryView {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
  priority: 'high' | 'medium' | 'low'
}

export type PermissionKind = 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always'

export interface PermissionOptionView {
  id: string
  name: string
  kind: PermissionKind
}

export type StopReason = 'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled'

/**
 * Opção de configuração da sessão exposta pelo agente (ACP `configOptions`): modelo,
 * modo de permissão, nível de raciocínio… Só as do tipo lista de escolha.
 */
export interface SessionConfigOption {
  id: string
  name: string
  /** `model`, `mode`, `thought_level`… (categorias do ACP). */
  category: string | null
  currentValue: string
  options: { value: string; name: string; description?: string }[]
}

/** `saved`: guardada no cofre. `skipped`: o usuário pulou. `cancelled`: a conversa fechou antes. */
export type SecretOutcome = 'saved' | 'skipped' | 'cancelled'
/** Onde a chave fica: só neste projeto ou em todos. */
export type SecretScope = 'project' | 'global'

/** Valores escolhidos pelo usuário, por categoria (ex.: `{ model: 'sonnet', mode: 'default' }`). */
export type SessionConfigChoice = Partial<Record<string, string>>

export type SessionEvent =
  | { type: 'status_change'; status: SessionStatus; detail?: string }
  | { type: 'user_message'; id: string; text: string; attachments?: string[] }
  | { type: 'text_delta'; messageId: string; text: string }
  | { type: 'thought_delta'; messageId: string; text: string }
  | { type: 'tool_call_start'; toolCall: ToolCallView }
  | { type: 'tool_call_update'; toolCallId: string; patch: Partial<Omit<ToolCallView, 'id'>> }
  | { type: 'plan'; entries: PlanEntryView[] }
  | {
      type: 'permission_request'
      requestId: string
      toolCallId: string
      title: string
      options: PermissionOptionView[]
      /** Por que a política de autonomia parou para perguntar (ex.: "Sem volta: …"). */
      reason?: string
    }
  | { type: 'permission_resolved'; requestId: string; optionId: string | null }
  /** O agente fez uma pergunta objetiva ao usuário e espera a resposta para continuar. */
  | {
      type: 'question_request'
      requestId: string
      question: string
      options: string[]
      context?: string
    }
  | { type: 'question_resolved'; requestId: string; answer: string | null }
  /** A política de autonomia aprovou uma ação sem perguntar. */
  | { type: 'auto_approved'; title: string }
  /** O agente precisa de uma chave: o chat mostra um campo seguro (o valor nunca vem aqui). */
  | { type: 'secret_request'; requestId: string; name: string; reason: string; where?: string }
  | { type: 'secret_resolved'; requestId: string; outcome: SecretOutcome; scope?: SecretScope }
  | { type: 'turn_end'; stopReason: StopReason }
  /** Aviso informativo (ex.: limitações de configuração deste agente). */
  | { type: 'notice'; text: string }
  | { type: 'config_options'; options: SessionConfigOption[] }
  /** Comandos de barra (/compact, /mcp…) que o agente oferece nesta sessão. */
  | { type: 'commands'; commands: SlashCommand[] }
  | { type: 'error'; message: string }

/** Comando de barra anunciado pelo agente (`available_commands_update` do ACP). */
export interface SlashCommand {
  name: string
  description: string
  /** Dica do argumento, ex.: "[reconnect|enable|disable <servidor>]". */
  hint?: string
}

export interface SessionInfo {
  id: string
  projectId: string
  agentId: AgentId
  cwd: string
  title: string
}

export type SessionMode = 'shared' | 'worktree'

/** Conteúdo de um arquivo para o visualizador (aba aberta a partir de um link no chat). */
export interface FileContent {
  path: string
  kind: 'text' | 'image' | 'binary' | 'too_large' | 'missing'
  size: number
  mtime: number
  text?: string
  /** Imagens: `data:` URL (a CSP não permite `file://`). */
  dataUrl?: string
}

/** Linha da lista de conversas de um projeto. `live` = processo do agente rodando. */
/**
 * Papel de uma sessão no organograma: o `maestro` (um só, acima de todos os projetos), o
 * `manager` (gerente, um por projeto) ou um `agent` de função dentro do projeto.
 */
export type SessionRole = 'maestro' | 'manager' | 'agent'

export interface SessionSummary extends SessionInfo {
  /** Papel no organograma; null = conversa avulsa (histórico anterior). */
  role: SessionRole | null
  /** Nome da função: "Gerente", "Front-end", "Revisor"… */
  roleName: string | null
  mode: SessionMode
  /** Branch de origem da worktree (modo `worktree`). */
  baseBranch: string | null
  /** Branch git da pasta da sessão, quando houver. */
  branch: string | null
  status: SessionStatus
  live: boolean
  createdAt: number
  updatedAt: number
}

// ---------------------------------------------------------------------------
// Projetos
// ---------------------------------------------------------------------------

export interface Project {
  id: string
  name: string
  path: string
  color: string
  defaultAgent: AgentId
  createdAt: number
  lastOpenedAt: number | null
  sortOrder: number
  /** Pasta da barra lateral, ou null (solto no nível de cima). */
  folderId: string | null
  /** Permissão padrão das conversas novas; null = segue a última escolha com o agente. */
  permissionDefault: PermissionDefault | null
}

/** `auto`: o agente faz tudo sem pedir. `ask`: pede autorização antes de agir. */
export type PermissionDefault = 'auto' | 'ask'

/** Pasta da barra lateral que agrupa projetos (ex.: um cliente). */
export interface ProjectFolder {
  id: string
  name: string
  collapsed: boolean
  sortOrder: number
}

/** Aparelho pareado no acesso remoto. */
export interface RemoteDevice {
  id: string
  name: string
  createdAt: number
  lastSeenAt: number | null
}

/** Estado do acesso remoto, para a tela de configurações do app desktop. */
export interface RemoteStatus {
  enabled: boolean
  /** Endereço local (só deste computador). */
  localUrl: string
  /** Erro ao iniciar o servidor (ex.: porta ocupada). */
  error: string | null
  tailscale: {
    installed: boolean
    /** Logado e conectado à rede Tailscale. */
    running: boolean
    /** Endereço HTTPS na rede Tailscale, quando o `tailscale serve` está ativo. */
    url: string | null
    /** Nome da máquina na rede (MagicDNS), mesmo sem o serve ativo. */
    host: string | null
  }
  /** Código de pareamento ativo (QR code). */
  pairing: { url: string; expiresAt: number } | null
  devices: RemoteDevice[]
  connected: number
}

/** Ordem completa da barra lateral, gravada de uma vez após arrastar. */
export type SidebarArrangement = (
  { type: 'folder'; id: string; projectIds: string[] } | { type: 'project'; id: string }
)[]

export const PROJECT_COLORS = [
  '#f97316',
  '#3b82f6',
  '#22c55e',
  '#a855f7',
  '#ec4899',
  '#eab308',
  '#14b8a6',
  '#ef4444',
] as const

export interface LayoutPreset {
  id: string
  name: string
  /** `SerializedDockview` em JSON. */
  json: string
}

// ---------------------------------------------------------------------------
// Worktrees

export interface WorktreeFile {
  path: string
  status: 'A' | 'M' | 'D'
  oldText: string | null
  newText: string | null
  binary: boolean
}

export interface WorktreeDiff {
  branch: string
  baseBranch: string
  files: WorktreeFile[]
}

export interface MergeResult {
  ok: boolean
  message: string
  conflicts: string[]
}

// ---------------------------------------------------------------------------
// Assistente de novo projeto

export interface FolderInspection {
  path: string
  suggestedName: string
  isGit: boolean
  /** A pasta já está na lista do Clawos. */
  alreadyAdded: Project | null
  /** project.yaml existente (config vazia se não houver). */
  config: { config: import('./project').ProjectConfig; error: string | null; exists: boolean }
  /** Arquivos de instruções na raiz (CLAUDE.md, AGENTS.md, GEMINI.md). */
  instructionFiles: string[]
  /** Skills encontradas no projeto (./.agents/skills/x, ./.claude/skills/y…). */
  skills: string[]
}

export interface NewProjectInput {
  path: string
  name: string
  color: string
  config: import('./project').ProjectConfig
  /** Segredos a guardar no cofre do sistema: nome → valor. */
  secrets: Record<string, string>
  /** Gravar .clawos/project.yaml (só quando há algo a configurar). */
  writeConfig: boolean
  permissionDefault: PermissionDefault | null
}

// ---------------------------------------------------------------------------
// Tarefas

export type TaskStatus = 'todo' | 'doing' | 'done'
/** 1 = mais alta (P1) … 4 = sem prioridade (P4), como no Todoist. */
export type TaskPriority = 1 | 2 | 3 | 4

/** Mensagem fixada numa conversa. */
export interface PinnedMessage {
  id: string
  sessionId: string
  /** Índice do item no histórico da conversa. */
  itemIndex: number
  text: string
  createdAt: number
}

export interface Task {
  id: string
  projectId: string
  title: string
  notes: string
  status: TaskStatus
  priority: TaskPriority
  /** Data no formato AAAA-MM-DD. */
  dueDate: string | null
  sortOrder: number
  /** Conversa para a qual a tarefa foi delegada. */
  sessionId: string | null
  createdAt: number
  updatedAt: number
  completedAt: number | null
}

export interface NewTaskInput {
  projectId: string
  title: string
  notes?: string
  priority?: TaskPriority
  dueDate?: string | null
}

export type TaskPatch = Partial<
  Pick<Task, 'title' | 'notes' | 'status' | 'priority' | 'dueDate' | 'projectId'>
>
