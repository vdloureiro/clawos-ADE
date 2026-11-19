import { useCallback, useSyncExternalStore } from 'react'
import { create } from 'zustand'
import { applyEvent, type ChatState } from '@shared/chat'
import type { AgentId, SessionEvent, SessionMode, SessionSummary } from '@shared/types'

interface SessionsState {
  /** Chats carregados (abertos ao menos uma vez nesta execução). */
  chats: Record<string, ChatState>
  /** Conversas por projeto (inclui encerradas, do histórico). */
  summaries: Record<string, SessionSummary[]>
  /** Conversa em foco em cada projeto. */
  activeByProject: Record<string, string | null>

  loadAll: () => Promise<void>
  loadProject: (projectId: string) => Promise<void>
  create: (projectId: string, agentId?: AgentId, mode?: SessionMode) => Promise<SessionSummary>
  /** Garante o chat carregado (retomando o agente se estiver encerrado). */
  load: (sessionId: string) => Promise<void>
  apply: (sessionId: string, event: SessionEvent) => void
  /** Aplica vários eventos (de várias sessões) numa única atualização do store. */
  applyBatch: (batch: { sessionId: string; event: SessionEvent }[]) => void
  rename: (sessionId: string, title: string) => Promise<void>
  /** Reinicia o processo do agente e recarrega o chat (após erro ou queda). */
  restart: (sessionId: string) => Promise<void>
  remove: (sessionId: string, projectId: string) => Promise<void>
  setActive: (projectId: string, sessionId: string | null) => void
}

export const useSessionsStore = create<SessionsState>((set, get) => ({
  chats: {},
  summaries: {},
  activeByProject: {},

  loadAll: async () => {
    const all = await window.clawos.invoke('sessions:listAll')
    const summaries: Record<string, SessionSummary[]> = {}
    for (const s of all) (summaries[s.projectId] ??= []).push(s)
    set({ summaries })
  },

  loadProject: async (projectId) => {
    const list = await window.clawos.invoke('sessions:list', projectId)
    set((s) => {
      // Títulos mudam no main (primeira mensagem, renomear); reflete nos chats abertos.
      const chats = { ...s.chats }
      for (const summary of list) {
        const chat = chats[summary.id]
        if (chat && chat.info.title !== summary.title) {
          chats[summary.id] = { ...chat, info: { ...chat.info, title: summary.title } }
        }
      }
      return { chats, summaries: { ...s.summaries, [projectId]: list } }
    })
  },

  create: async (projectId, agentId, mode) => {
    const summary = await window.clawos.invoke('session:create', projectId, agentId, mode)
    set((s) => ({
      summaries: { ...s.summaries, [projectId]: [summary, ...(s.summaries[projectId] ?? [])] },
    }))
    await get().load(summary.id)
    return summary
  },

  load: async (sessionId) => {
    if (get().chats[sessionId]) {
      // Já carregado; se o processo foi encerrado, reabrir retoma a sessão no main.
      const summary = Object.values(get().summaries)
        .flat()
        .find((s) => s.id === sessionId)
      if (!summary || summary.live) return
    }
    const chat = await window.clawos.invoke('session:open', sessionId)
    set((s) => ({ chats: { ...s.chats, [sessionId]: chat } }))
  },

  apply: (sessionId, event) =>
    set((s) => {
      const current = s.chats[sessionId]
      // Eventos de sessões ainda não abertas na UI são ignorados; o main tem o estado.
      if (!current) return s
      return { chats: { ...s.chats, [sessionId]: applyEvent(current, event) } }
    }),

  applyBatch: (batch) =>
    set((s) => {
      let chats = s.chats
      for (const { sessionId, event } of batch) {
        const current = chats[sessionId]
        if (!current) continue
        if (chats === s.chats) chats = { ...s.chats }
        chats[sessionId] = applyEvent(current, event)
      }
      return chats === s.chats ? s : { chats }
    }),

  restart: async (sessionId) => {
    const chat = await window.clawos.invoke('session:restart', sessionId)
    set((s) => ({ chats: { ...s.chats, [sessionId]: chat } }))
  },

  rename: async (sessionId, title) => {
    await window.clawos.invoke('session:rename', sessionId, title)
  },

  remove: async (sessionId, projectId) => {
    await window.clawos.invoke('session:delete', sessionId)
    set((s) => {
      const chats = { ...s.chats }
      delete chats[sessionId]
      const active =
        s.activeByProject[projectId] === sessionId ? null : s.activeByProject[projectId]
      return { chats, activeByProject: { ...s.activeByProject, [projectId]: active ?? null } }
    })
  },

  setActive: (projectId, sessionId) =>
    set((s) => ({ activeByProject: { ...s.activeByProject, [projectId]: sessionId } })),
}))

/** Liga os eventos do main ao store. Chamado uma vez na inicialização. */
export function subscribeToSessionEvents(): () => void {
  // Durante o streaming chegam dezenas de eventos por segundo, por sessão. Aplicar um a
  // um re-renderiza o chat a cada pedacinho de texto; juntando o que chega num intervalo
  // curto, a tela atualiza no máximo ~25×/s, não importa quantos agentes estejam rodando.
  let queue: { sessionId: string; event: SessionEvent }[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    timer = undefined
    const batch = queue
    queue = []
    if (batch.length > 0) useSessionsStore.getState().applyBatch(batch)
  }
  const offEvent = window.clawos.on('session:event', (payload) => {
    queue.push(payload)
    // Janela em segundo plano: não há o que mostrar, atualiza bem mais devagar.
    timer ??= setTimeout(flush, document.hidden ? 500 : FLUSH_MS)
  })
  const onVisible = () => {
    if (!document.hidden && queue.length > 0) {
      clearTimeout(timer)
      flush()
    }
  }
  document.addEventListener('visibilitychange', onVisible)
  const offChanged = window.clawos.on('sessions:changed', ({ projectId }) => {
    void useSessionsStore.getState().loadProject(projectId)
  })
  return () => {
    clearTimeout(timer)
    flush()
    document.removeEventListener('visibilitychange', onVisible)
    offEvent()
    offChanged()
  }
}

const FLUSH_MS = 40

const noSubscription = () => () => {}

/**
 * Chat de uma sessão para um painel. Painel escondido (aba inativa, outro projeto, Mesa
 * fechada) não assina o store: fica congelado sem re-renderizar a cada evento e pega o
 * estado atual assim que volta a aparecer.
 */
export function useChat(sessionId: string, visible = true): ChatState | undefined {
  const subscribe = useCallback(
    (onChange: () => void) => (visible ? useSessionsStore.subscribe(onChange) : noSubscription()),
    [visible],
  )
  return useSyncExternalStore(subscribe, () => useSessionsStore.getState().chats[sessionId])
}

export type ProjectActivity = 'working' | 'awaiting' | 'error' | null

/** Indicador da sidebar: ◐ aguardando aprovação > ● trabalhando > ! erro. */
export function projectActivity(summaries: SessionSummary[] | undefined): ProjectActivity {
  const live = (summaries ?? []).filter((s) => s.live)
  if (live.some((s) => s.status === 'awaiting_permission')) return 'awaiting'
  if (live.some((s) => s.status === 'working')) return 'working'
  if (live.some((s) => s.status === 'error')) return 'error'
  return null
}
