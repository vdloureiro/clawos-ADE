import type { DockviewApi } from 'dockview-react'
import type { AgentId, SessionMode } from '@shared/types'
import { useProjectsStore } from '@/stores/projects'
import { useSessionsStore } from '@/stores/sessions'
import { useDirtyFiles } from '@/stores/dirtyFiles'
import { useUiStore } from '@/stores/ui'
import { filePanelId, isFilePanel } from './filePanels'
import { isMobileNow } from './useIsMobile'
import { panelState, remapLayout } from './layout'

/**
 * Ponte entre o estado da aplicação e as instâncias do dockview (uma por projeto
 * visitado, mantidas montadas para a troca de projeto ser instantânea).
 */
const apis = new Map<string, DockviewApi>()
const pending = new Map<string, { sessionId: string; groupId?: string }[]>()

/**
 * Id do dock da Mesa: conversas de vários projetos lado a lado. Fica no mesmo mapa dos
 * docks de projeto, então presets, arquivos e fechamento funcionam igual nos dois.
 */
export const MESA_DOCK = '__mesa__'

/** Tipo de dado do arraste de uma conversa da barra lateral para a Mesa. */
export const SESSION_DRAG_MIME = 'application/x-clawos-session'

export interface SessionDragData {
  projectId: string
  sessionId: string
}

export function readSessionDrag(data: DataTransfer | null): SessionDragData | null {
  const raw = data?.getData(SESSION_DRAG_MIME)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<SessionDragData>
    return parsed.projectId && parsed.sessionId
      ? { projectId: parsed.projectId, sessionId: parsed.sessionId }
      : null
  } catch {
    return null
  }
}

export const isSessionDrag = (data: DataTransfer | null): boolean =>
  Boolean(data?.types.includes(SESSION_DRAG_MIME))

export function registerDock(projectId: string, api: DockviewApi): void {
  apis.set(projectId, api)
  for (const item of pending.get(projectId) ?? []) placePanel(api, item.sessionId, item.groupId)
  pending.delete(projectId)
}

export function unregisterDock(projectId: string): void {
  apis.delete(projectId)
}

export function getDock(projectId: string): DockviewApi | undefined {
  return apis.get(projectId)
}

/**
 * Remove grupos sem nenhuma aba (vagas de preset não usadas, conversas apagadas de um
 * layout salvo), para a divisão não ficar sobrando na tela. Mantém um grupo se todos
 * estiverem vazios — é ele que mostra o "Nenhum agente neste painel".
 */
export function pruneEmptyGroups(api: DockviewApi): void {
  const empty = api.groups.filter((g) => g.panels.length === 0)
  if (empty.length === 0) return
  const keep = empty.length === api.groups.length ? empty[0] : undefined
  for (const group of empty) if (group !== keep) api.removeGroup(group)
}

/**
 * Liga a poda automática: sempre que um painel fecha, some também a divisão vazia.
 * Adiada para o fim da operação em curso (arrastes e presets mexem em vários grupos).
 */
export function autoPruneEmptyGroups(api: DockviewApi): void {
  let scheduled = false
  api.onDidRemovePanel(() => {
    // Aplicando um preset: as vagas vazias são de propósito (para receber agentes).
    if (scheduled || applyingPreset.has(api)) return
    scheduled = true
    setTimeout(() => {
      scheduled = false
      try {
        pruneEmptyGroups(api)
      } catch {
        // Dock desmontado no meio do caminho: nada a podar.
      }
    }, 0)
  })
}

const applyingPreset = new WeakSet<DockviewApi>()

export function sessionTitle(sessionId: string): string {
  const all = Object.values(useSessionsStore.getState().summaries).flat()
  return all.find((s) => s.id === sessionId)?.title ?? 'Conversa'
}

function placePanel(
  api: DockviewApi,
  sessionId: string,
  groupId?: string,
  params?: Record<string, unknown>,
): void {
  const existing = api.getPanel(sessionId)
  if (existing) {
    existing.api.setActive()
    return
  }
  const group = (groupId && api.getGroup(groupId)) || api.activeGroup
  const state = panelState(sessionId, sessionTitle)
  api.addPanel({
    id: state.id,
    component: state.contentComponent!,
    tabComponent: state.tabComponent,
    params: { ...state.params, ...params },
    title: state.title,
    ...(group && { position: { referenceGroup: group.id } }),
  })
}

/**
 * Abre um arquivo numa aba, como no VS Code: reaproveita o grupo onde já há arquivos
 * abertos; senão cria um grupo à direita da conversa de onde veio o clique.
 */
export function openFileInDock(
  projectId: string,
  path: string,
  fromPanelId?: string,
  line?: number,
  /** Dock onde abrir (a Mesa); padrão: o dock do próprio projeto. */
  dockId?: string,
): void {
  if (isMobileNow()) {
    useUiStore.getState().setMobileFile({ path, line, nonce: Date.now() })
    return
  }
  const api = apis.get(dockId ?? projectId)
  if (!api) return
  const id = filePanelId(path)
  const existing = api.getPanel(id)
  // `nonce` faz a aba rolar até a linha mesmo se ela já estava aberta nessa linha.
  // Na Mesa a aba precisa saber de qual projeto é o arquivo (para salvar e resolver links).
  const params = { path, line, nonce: Date.now(), ...(dockId && { projectId }) }
  if (existing) {
    existing.api.updateParameters(params)
    existing.api.setActive()
    return
  }
  const state = panelState(id, sessionTitle)
  const fileGroup = api.groups.find((g) => g.panels.some((p) => isFilePanel(p.id)))
  const from = fromPanelId ? api.getPanel(fromPanelId)?.group : api.activeGroup
  api.addPanel({
    id,
    component: 'file',
    tabComponent: 'file',
    params,
    title: state.title,
    position: fileGroup
      ? { referenceGroup: fileGroup.id }
      : from
        ? { referenceGroup: from.id, direction: 'right' }
        : undefined,
  })
}

/** Abre (ou foca) uma conversa num painel do seu projeto, trocando de projeto se preciso. */
export async function openInDock(
  projectId: string,
  sessionId: string,
  groupId?: string,
): Promise<void> {
  useProjectsStore.getState().select(projectId)
  useUiStore.getState().setView({ kind: 'chat' })
  await useSessionsStore.getState().load(sessionId)
  // No celular não há dock: a conversa ativa é a que aparece na tela.
  useSessionsStore.getState().setActive(projectId, sessionId)
  const api = apis.get(projectId)
  if (api) placePanel(api, sessionId, groupId)
  else pending.set(projectId, [...(pending.get(projectId) ?? []), { sessionId, groupId }])
}

/** Abre o chat do gerente do projeto (criando o gerente na primeira vez). */
export async function openManager(projectId: string): Promise<void> {
  try {
    const manager = await window.clawos.invoke('org:manager', projectId)
    await useSessionsStore.getState().loadProject(projectId)
    await openInDock(projectId, manager.id)
  } catch (error) {
    alert(cleanIpcError(error))
  }
}

/** Cria uma sessão nova e abre num painel (no grupo indicado ou no ativo). */
export async function newSessionInDock(
  projectId: string,
  options: { agentId?: AgentId; groupId?: string; mode?: SessionMode } = {},
) {
  let summary
  try {
    summary = await useSessionsStore.getState().create(projectId, options.agentId, options.mode)
  } catch (error) {
    alert(cleanIpcError(error))
    return
  }
  await openInDock(projectId, summary.id, options.groupId)
}

/** Fecha o painel e encerra o processo do agente (o histórico continua salvo). */
export async function closeSessionPanel(projectId: string, sessionId: string): Promise<void> {
  const chat = useSessionsStore.getState().chats[sessionId]
  const busy = chat && (chat.status === 'working' || chat.status === 'awaiting_permission')
  if (
    busy &&
    !confirm('O agente ainda está trabalhando. Fechar o painel interrompe a sessão. Continuar?')
  )
    return
  apis.get(projectId)?.getPanel(sessionId)?.api.close()
  await window.clawos.invoke('session:stop', sessionId)
}

/** ⌘W numa aba de arquivo: fecha a aba. Retorna false se o painel ativo não for arquivo. */
export function closeActiveFilePanel(projectId: string): boolean {
  const panel = apis.get(projectId)?.activePanel
  if (!panel || !isFilePanel(panel.id)) return false
  const path = (panel.params as { path?: string } | undefined)?.path ?? ''
  if (
    useDirtyFiles.getState().dirty[path] &&
    !confirm('Este arquivo tem alterações não salvas. Fechar mesmo assim?')
  )
    return true
  panel.api.close()
  return true
}

/** Remove o painel de uma sessão apagada, se estiver aberto (no projeto e na Mesa). */
export function removeSessionPanel(projectId: string, sessionId: string): void {
  apis.get(projectId)?.getPanel(sessionId)?.api.close()
  apis.get(MESA_DOCK)?.getPanel(sessionId)?.api.close()
}

// ---------------------------------------------------------------------------
// Mesa

export type MesaDropPosition = 'left' | 'right' | 'top' | 'bottom' | 'center'

const DIRECTION = {
  left: 'left',
  right: 'right',
  top: 'above',
  bottom: 'below',
  center: 'within',
} as const

/**
 * Coloca uma conversa na Mesa. Sem `target`, entra no grupo ativo; com `target`, segue
 * o ponto onde foi solta (dividindo o grupo para o lado indicado).
 */
export async function addToMesa(
  sessionId: string,
  target?: { groupId?: string; position: MesaDropPosition },
): Promise<void> {
  useUiStore.getState().setView({ kind: 'mesa' })
  await useSessionsStore.getState().load(sessionId)
  const api = apis.get(MESA_DOCK)
  if (!api) {
    pending.set(MESA_DOCK, [...(pending.get(MESA_DOCK) ?? []), { sessionId }])
    return
  }
  const existing = api.getPanel(sessionId)
  if (existing) {
    existing.api.setActive()
    return
  }
  const state = panelState(sessionId, sessionTitle)
  const group = target?.groupId ? api.getGroup(target.groupId) : undefined
  const direction = DIRECTION[target?.position ?? 'center']
  api.addPanel({
    id: state.id,
    component: state.contentComponent!,
    tabComponent: state.tabComponent,
    params: state.params,
    title: state.title,
    position: group
      ? { referenceGroup: group.id, direction }
      : direction !== 'within'
        ? { direction }
        : api.activeGroup
          ? { referenceGroup: api.activeGroup.id }
          : undefined,
  })
}

/** Quantas conversas estão na Mesa agora (0 se ela ainda não foi aberta). */
export function mesaSessionIds(): string[] {
  const api = apis.get(MESA_DOCK)
  return api ? api.panels.filter((p) => !isFilePanel(p.id)).map((p) => p.id) : []
}

// ---------------------------------------------------------------------------
// Presets

export type BuiltInPreset = 'single' | 'two' | 'oneTwo' | 'grid'

export const BUILT_IN_PRESETS: { id: BuiltInPreset; name: string }[] = [
  { id: 'single', name: '1 painel' },
  { id: 'two', name: '2 lado a lado' },
  { id: 'oneTwo', name: '1 grande + 2 laterais' },
  { id: 'grid', name: 'Grade 2×2' },
]

/** Ids das sessões abertas, na ordem visual dos grupos. */
function openSessions(api: DockviewApi): string[] {
  return api.groups.flatMap((g) => g.panels.map((p) => p.id))
}

/** Parâmetros atuais de cada painel (a Mesa guarda o projeto das abas de arquivo neles). */
function panelParams(api: DockviewApi): Map<string, Record<string, unknown>> {
  return new Map(api.panels.map((p) => [p.id, { ...(p.params ?? {}) }]))
}

export function applyBuiltInPreset(projectId: string, preset: BuiltInPreset): void {
  const api = apis.get(projectId)
  if (!api) return
  const ids = openSessions(api)
  const params = panelParams(api)
  applyingPreset.add(api)
  api.clear()

  const g1 = api.addGroup()
  const groups = [g1]
  if (preset === 'two') {
    groups.push(api.addGroup({ referenceGroup: g1, direction: 'right' }))
  } else if (preset === 'oneTwo') {
    const g2 = api.addGroup({ referenceGroup: g1, direction: 'right' })
    groups.push(g2, api.addGroup({ referenceGroup: g2, direction: 'below' }))
  } else if (preset === 'grid') {
    const g2 = api.addGroup({ referenceGroup: g1, direction: 'right' })
    groups.push(
      g2,
      api.addGroup({ referenceGroup: g1, direction: 'below' }),
      api.addGroup({ referenceGroup: g2, direction: 'below' }),
    )
  }
  ids.forEach((id, index) => placePanel(api, id, groups[index % groups.length]!.id, params.get(id)))
  if (preset === 'oneTwo') g1.api.setSize({ width: Math.round(api.width * 0.58) })
  applyingPreset.delete(api)
}

export function applySavedPreset(projectId: string, json: string): void {
  const api = apis.get(projectId)
  if (!api) return
  const params = panelParams(api)
  const layout = remapLayout(JSON.parse(json), openSessions(api), sessionTitle)
  for (const [id, panel] of Object.entries(layout.panels))
    panel.params = { ...params.get(id), ...panel.params }
  applyingPreset.add(api)
  try {
    api.fromJSON(layout)
  } finally {
    applyingPreset.delete(api)
  }
}

export function currentLayoutJson(projectId: string): string | null {
  const api = apis.get(projectId)
  return api ? JSON.stringify(api.toJSON()) : null
}

/** Remove o prefixo que o Electron adiciona a erros de IPC. */
export function cleanIpcError(error: unknown): string {
  return String((error as Error)?.message ?? error).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  )
}
