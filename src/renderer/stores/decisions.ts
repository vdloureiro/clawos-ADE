import { create } from 'zustand'
import { needsUser, type Decision } from '@shared/chat'

interface DecisionsState {
  /** Tudo que espera o usuário, de todas as conversas ativas (do mais antigo). */
  decisions: Decision[]
  load: () => Promise<void>
}

export const useDecisionsStore = create<DecisionsState>((set) => ({
  decisions: [],
  load: async () => set({ decisions: await window.clawos.invoke('decisions:list') }),
}))

/** Quantas decisões travam um agente agora (o número da barra lateral). */
export const usePendingCount = (): number =>
  useDecisionsStore((s) => s.decisions.filter(needsUser).length)

/** Mantém a caixa de decisões em dia com o main. Chamado uma vez na inicialização. */
export function subscribeToDecisions(): () => void {
  void useDecisionsStore.getState().load()
  return window.clawos.on('decisions:changed', () => void useDecisionsStore.getState().load())
}
