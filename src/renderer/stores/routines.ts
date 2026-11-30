import { create } from 'zustand'
import type { Routine } from '@shared/routines'

interface RoutinesState {
  routines: Routine[]
  load: () => Promise<void>
}

export const useRoutinesStore = create<RoutinesState>((set) => ({
  routines: [],
  load: async () => set({ routines: await window.clawos.invoke('routines:list') }),
}))

/** Mantém as rotinas em dia com o main. Chamado uma vez na inicialização. */
export function subscribeToRoutines(): () => void {
  void useRoutinesStore.getState().load()
  return window.clawos.on('routines:changed', () => void useRoutinesStore.getState().load())
}
