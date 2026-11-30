import { create } from 'zustand'

/**
 * O que a área principal mostra: os painéis de chat do projeto, uma lista de tarefas ou
 * a Mesa (conversas de vários projetos lado a lado).
 */
export type MainView =
  | { kind: 'chat' }
  | { kind: 'tasks'; projectId: string | null }
  | { kind: 'mesa' }
  | { kind: 'decisions' }
  | { kind: 'maestro' }

const TASKS_PANEL_KEY = 'clawos.tasksPanelOpen'

/** Layout salvo da Mesa (dockview serializado). */
export const MESA_LAYOUT_KEY = 'clawos.mesa.layout'

/** Conversas na Mesa salva, para o contador aparecer antes de ela ser aberta. */
function savedMesaSessions(): string[] {
  try {
    const layout = JSON.parse(localStorage.getItem(MESA_LAYOUT_KEY) ?? 'null') as {
      panels?: Record<string, unknown>
    } | null
    return Object.keys(layout?.panels ?? {}).filter((id) => !id.startsWith('file:'))
  } catch {
    return []
  }
}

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
  /** Painel lateral direito com as tarefas do projeto, ao lado das conversas. */
  tasksPanelOpen: boolean
  toggleTasksPanel: (open?: boolean) => void
  /** Conversas abertas na Mesa (contador da barra lateral e barra da Mesa). */
  mesaSessions: string[]
  setMesaSessions: (ids: string[]) => void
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
  mesaSessions: savedMesaSessions(),
  setMesaSessions: (ids) =>
    set((s) =>
      s.mesaSessions.length === ids.length && s.mesaSessions.every((id, i) => id === ids[i])
        ? s
        : { mesaSessions: ids },
    ),
}))
