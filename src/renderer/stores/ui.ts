import { create } from 'zustand'

/**
 * O que a área principal mostra: os painéis de chat do projeto, uma lista de tarefas ou
 * o escritório virtual, o maestro ou a caixa de decisões.
 */
export type MainView =
  | { kind: 'chat' }
  | { kind: 'tasks'; projectId: string | null }
  | { kind: 'office' }
  | { kind: 'decisions' }
  | { kind: 'maestro' }
  | { kind: 'routines' }

const TASKS_PANEL_KEY = 'clawos.tasksPanelOpen'

function savedTasksPanel(): boolean {
  try {
    return localStorage.getItem(TASKS_PANEL_KEY) === '1'
  } catch {
    return false
  }
}

/** Estado de navegação/overlays da interface. */
interface UiState {
  view: MainView
  setView: (view: MainView) => void
  paletteOpen: boolean
  settingsProjectId: string | null
  /** Aba em que as configurações do projeto abrem (padrão: Geral). */
  settingsTab: 'geral' | 'autonomia' | 'mcps' | 'skills' | 'segredos'
  globalSettingsOpen: boolean
  newProjectOpen: boolean
  /** Assistente de primeiro acesso (instalar agentes, entrar, criar projeto). */
  onboardingOpen: boolean
  /** Celular: arquivo aberto em tela cheia (no desktop ele abre numa aba do dock). */
  mobileFile: { path: string; line?: number; nonce: number } | null
  setMobileFile: (file: { path: string; line?: number; nonce: number } | null) => void
  setOnboardingOpen: (open: boolean) => void
  setPaletteOpen: (open: boolean) => void
  openProjectSettings: (
    projectId: string | null,
    tab?: 'geral' | 'autonomia' | 'mcps' | 'skills' | 'segredos',
  ) => void
  setGlobalSettingsOpen: (open: boolean) => void
  setNewProjectOpen: (open: boolean) => void
  /** Terminal integrado aberto, por projeto (como o painel de terminal do VS Code). */
  terminalOpen: Record<string, boolean>
  toggleTerminal: (projectId: string, open?: boolean) => void
  /** Tela do maestro em modo voz (em vez do chat de texto). */
  maestroVoice: boolean
  setMaestroVoice: (on: boolean) => void
  /** Painel lateral direito com as tarefas do projeto, ao lado das conversas. */
  tasksPanelOpen: boolean
  toggleTasksPanel: (open?: boolean) => void
}

export const useUiStore = create<UiState>((set) => ({
  view: { kind: 'chat' },
  setView: (view) => set({ view }),
  paletteOpen: false,
  settingsProjectId: null,
  settingsTab: 'geral',
  globalSettingsOpen: false,
  newProjectOpen: false,
  onboardingOpen: false,
  mobileFile: null,
  setMobileFile: (mobileFile) => set({ mobileFile }),
  setOnboardingOpen: (onboardingOpen) => set({ onboardingOpen }),
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  openProjectSettings: (settingsProjectId, settingsTab = 'geral') =>
    set({ settingsProjectId, settingsTab }),
  setGlobalSettingsOpen: (globalSettingsOpen) => set({ globalSettingsOpen }),
  setNewProjectOpen: (newProjectOpen) => set({ newProjectOpen }),
  terminalOpen: {},
  toggleTerminal: (projectId, open) =>
    set((s) => ({
      terminalOpen: { ...s.terminalOpen, [projectId]: open ?? !s.terminalOpen[projectId] },
    })),
  maestroVoice: false,
  setMaestroVoice: (maestroVoice) => set({ maestroVoice }),
  tasksPanelOpen: savedTasksPanel(),
  toggleTasksPanel: (open) =>
    set((s) => {
      const next = open ?? !s.tasksPanelOpen
      try {
        localStorage.setItem(TASKS_PANEL_KEY, next ? '1' : '0')
      } catch {
        // Sem armazenamento: vale só nesta execução.
      }
      return { tasksPanelOpen: next }
    }),
}))
