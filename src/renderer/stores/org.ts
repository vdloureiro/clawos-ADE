import { create } from 'zustand'
import type { OrgState } from '@shared/org'

interface OrgStore {
  /** Pausas em vigor: por projeto, geral e a espera do limite da assinatura. */
  state: OrgState
  pause: (projectId: string | null, paused: boolean) => Promise<void>
  stop: (projectId: string) => Promise<void>
  resumeLimit: () => Promise<void>
}

const EMPTY: OrgState = { pausedAll: false, pausedProjects: [], limitUntil: null }

export const useOrgStore = create<OrgStore>((set) => ({
  state: EMPTY,
  pause: async (projectId, paused) =>
    set({ state: await window.clawos.invoke('org:pause', projectId, paused) }),
  stop: async (projectId) => set({ state: await window.clawos.invoke('org:stop', projectId) }),
  resumeLimit: async () => set({ state: await window.clawos.invoke('org:resumeLimit') }),
}))

/** O projeto está pausado (por ele mesmo ou pela pausa geral)? */
export const useProjectPaused = (projectId: string): boolean =>
  useOrgStore((s) => s.state.pausedAll || s.state.pausedProjects.includes(projectId))

/** Hora local de um instante, para "retoma às 15:30". */
export const clockTime = (at: number): string =>
  new Date(at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

/** Mantém as pausas em dia com o main. Chamado uma vez na inicialização. */
export function subscribeToOrg(): () => void {
  const load = () =>
    void window.clawos.invoke('org:state').then((state) => useOrgStore.setState({ state }))
  load()
  return window.clawos.on('org:changed', load)
}
