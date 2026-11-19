import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import {
  DockviewReact,
  themeDark,
  themeLight,
  type DockviewApi,
  type DockviewReadyEvent,
  type IDockviewHeaderActionsProps,
  type IDockviewPanelHeaderProps,
  type IDockviewPanelProps,
} from 'dockview-react'
import {
  ArrowLeft,
  ArrowUpRight,
  GitBranch,
  LayoutDashboard,
  LayoutGrid,
  Maximize2,
  Minimize2,
  MousePointerClick,
  Plus,
  Search,
  X,
} from 'lucide-react'
import { AGENT_META } from '@shared/agents'
import type { SessionSummary } from '@shared/types'
import { AgentLogo } from '@/components/agents/AgentLogo'
import { ChatPanel } from '@/components/chat/ChatPanel'
import { FilePanel } from '@/components/files/FilePanel'
import { Button } from '@/components/ui/button'
import { ErrorBoundary } from '@/components/ui/error-boundary'
import {
  addToMesa,
  applyBuiltInPreset,
  autoPruneEmptyGroups,
  BUILT_IN_PRESETS,
  getDock,
  isSessionDrag,
  MESA_DOCK,
  openInDock,
  pruneEmptyGroups,
  readSessionDrag,
  registerDock,
  sessionTitle,
  unregisterDock,
  type MesaDropPosition,
} from '@/lib/dock'
import { isFilePanel } from '@/lib/filePanels'
import { sanitizeLayout } from '@/lib/layout'
import { usePanelVisible } from '@/lib/usePanelVisible'
import { cn } from '@/lib/utils'
import { useProjectsStore } from '@/stores/projects'
import { useSessionsStore } from '@/stores/sessions'
import { useThemeStore } from '@/stores/theme'
import { MESA_LAYOUT_KEY, useUiStore } from '@/stores/ui'
import { FileTab, STATUS_DOT } from './DockWorkspace'

// ---------------------------------------------------------------------------
// Painéis e abas

function MesaChatPanel({ api, params }: IDockviewPanelProps<{ sessionId: string }>) {
  // Fora da Mesa (ou em aba inativa) o painel congela; veja `useChat`.
  const tabVisible = usePanelVisible(api)
  const mesaVisible = useUiStore((s) => s.view.kind === 'mesa')
  return (
    <ErrorBoundary label="Este painel encontrou um erro.">
      <ChatPanel
        sessionId={params.sessionId}
        dockId={MESA_DOCK}
        visible={tabVisible && mesaVisible}
      />
    </ErrorBoundary>
  )
}

interface MesaFileParams {
  path: string
  line?: number
  nonce?: number
  projectId?: string
}

function MesaFilePanel({ api, params }: IDockviewPanelProps<MesaFileParams>) {
  if (!params.projectId) return null
  return (
    <ErrorBoundary label="Não foi possível mostrar este arquivo.">
      <FilePanel
        path={params.path}
        line={params.line}
        nonce={params.nonce}
        projectId={params.projectId}
        onClose={() => api.close()}
      />
    </ErrorBoundary>
  )
}

/** Aba da Mesa: a cor e o nome do projeto vêm antes do título, para não confundir conversas. */
function MesaChatTab({ api, params }: IDockviewPanelHeaderProps<{ sessionId: string }>) {
  // Seletores de valores simples: a aba não re-renderiza a cada pedaço de texto do agente.
  const status = useSessionsStore((s) => s.chats[params.sessionId]?.status)
  const agentId = useSessionsStore((s) => s.chats[params.sessionId]?.info.agentId)
  const title = useSessionsStore((s) => s.chats[params.sessionId]?.info.title)
  const projectId = useSessionsStore((s) => s.chats[params.sessionId]?.info.projectId)
  const project = useProjectsStore((s) =>
    projectId ? s.projects.find((p) => p.id === projectId) : undefined,
  )
  return (
    <div
      className="group flex h-full max-w-72 items-center gap-1.5 pr-1.5 pl-2.5 text-xs"
      title={project ? `${project.name} · ${title ?? ''}` : api.title}
    >
      {project && (
        <span
          className="flex max-w-28 shrink-0 items-center gap-1 rounded px-1 py-px text-[10px] font-medium"
          style={{
            background: `color-mix(in oklab, ${project.color} 16%, transparent)`,
            color: `color-mix(in oklab, ${project.color} 70%, var(--foreground))`,
          }}
        >
          <span className="size-1.5 shrink-0 rounded-full" style={{ background: project.color }} />
          <span className="truncate">{project.name}</span>
        </span>
      )}
      <span className={cn('size-1.5 shrink-0 rounded-full', STATUS_DOT[status ?? 'starting'])} />
      {agentId && (
        <AgentLogo
          agentId={agentId}
          className="size-3 shrink-0 text-foreground/80"
          aria-label={AGENT_META[agentId].name}
        />
      )}
      <span className="truncate">{title ?? api.title}</span>
      <button
        type="button"
        className="ml-0.5 rounded p-0.5 opacity-0 group-hover:opacity-70 hover:bg-accent hover:opacity-100"
        title="Tirar da Mesa (a conversa continua no projeto)"
        onClick={(e) => {
          e.stopPropagation()
          api.close()
        }}
      >
        <X className="size-3" />
      </button>
    </div>
  )
}

function MesaWatermark() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
      <MousePointerClick className="size-5 opacity-60" />
      Solte uma conversa aqui
    </div>
  )
}

function MesaGroupActions({ api, group }: IDockviewHeaderActionsProps) {
  const maximized = api.isMaximized()
  // O dockview não re-renderiza as ações ao trocar de aba; acompanha a aba ativa aqui.
  const [active, setActive] = useState(group.activePanel)
  useEffect(() => {
    const sub = group.api.onDidActivePanelChange(() => setActive(group.activePanel))
    return () => sub.dispose()
  }, [group])
  const projectId = useSessionsStore((s) =>
    active && !isFilePanel(active.id) ? s.chats[active.id]?.info.projectId : undefined,
  )
  return (
    <div className="flex h-full items-center gap-0.5 px-1">
      {active && projectId && (
        <button
          type="button"
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          title="Abrir no projeto"
          onClick={() => void openInDock(projectId, active.id)}
        >
          <ArrowUpRight className="size-3.5" />
        </button>
      )}
      <button
        type="button"
        className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
        title={maximized ? 'Restaurar' : 'Maximizar'}
        onClick={() => (maximized ? api.exitMaximized() : api.maximize())}
      >
        {maximized ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
      </button>
    </div>
  )
}

const components = { chat: MesaChatPanel, file: MesaFilePanel }
const tabComponents = { chat: MesaChatTab, file: FileTab }

function savedLayout(): string | null {
  try {
    return localStorage.getItem(MESA_LAYOUT_KEY)
  } catch {
    return null
  }
}

function saveLayout(json: string): void {
  try {
    localStorage.setItem(MESA_LAYOUT_KEY, json)
  } catch {
    // Sem armazenamento: a Mesa só não é lembrada na próxima vez.
  }
}

// ---------------------------------------------------------------------------
// Área da Mesa

/**
 * Mesa: um dock próprio onde conversas de qualquer projeto ficam lado a lado.
 * Conversas entram arrastadas da barra lateral (ou pelo "Adicionar conversa") e saem
 * só da Mesa ao fechar a aba — o agente e o histórico continuam no projeto.
 */
export function MesaWorkspace({ visible }: { visible: boolean }) {
  const theme = useThemeStore((s) => s.theme)
  const setMesaSessions = useUiStore((s) => s.setMesaSessions)
  const apiRef = useRef<DockviewApi | null>(null)
  const [count, setCount] = useState(0)
  const [dragOver, setDragOver] = useState(false)

  const onReady = ({ api }: DockviewReadyEvent) => {
    apiRef.current = api
    const json = savedLayout()
    if (json) {
      try {
        const sessions = useSessionsStore.getState()
        const known = new Set(
          Object.values(sessions.summaries)
            .flat()
            .map((s) => s.id),
        )
        api.fromJSON(sanitizeLayout(JSON.parse(json), (id) => known.has(id), sessionTitle))
        pruneEmptyGroups(api)
        for (const panel of api.panels) if (!isFilePanel(panel.id)) void sessions.load(panel.id)
      } catch {
        api.clear()
      }
    }

    const sync = () => {
      setCount(api.panels.length)
      setMesaSessions(api.panels.filter((p) => !isFilePanel(p.id)).map((p) => p.id))
    }
    sync()

    let timer: ReturnType<typeof setTimeout> | undefined
    api.onDidLayoutChange(() => {
      sync()
      clearTimeout(timer)
      timer = setTimeout(() => saveLayout(JSON.stringify(api.toJSON())), 400)
    })

    // Conversas arrastadas da barra lateral: o dockview mostra a sobreposição de divisão
    // (esquerda/direita/cima/baixo/centro) e entrega o ponto de soltura aqui.
    api.onUnhandledDragOver((event) => {
      const native = event.nativeEvent
      if ('dataTransfer' in native && isSessionDrag(native.dataTransfer)) event.accept()
    })
    api.onDidDrop((event) => {
      const native = event.nativeEvent
      const data = 'dataTransfer' in native ? readSessionDrag(native.dataTransfer) : null
      if (!data) return
      void addToMesa(data.sessionId, {
        groupId: event.group?.id,
        position: event.position as MesaDropPosition,
      })
    })
    autoPruneEmptyGroups(api)
    registerDock(MESA_DOCK, api)
  }

  useEffect(() => () => unregisterDock(MESA_DOCK), [])

  // Tira da Mesa conversas apagadas (ou de projetos removidos) e mantém os títulos em dia.
  const summaries = useSessionsStore((s) => s.summaries)
  const projects = useProjectsStore((s) => s.projects)
  useEffect(() => {
    // Lido na hora (sem assinar): `chats` muda a cada evento de streaming.
    const chats = useSessionsStore.getState().chats
    const api = apiRef.current
    if (!api) return
    for (const panel of [...api.panels]) {
      if (isFilePanel(panel.id)) {
        const projectId = (panel.params as MesaFileParams | undefined)?.projectId
        if (projectId && !projects.some((p) => p.id === projectId)) panel.api.close()
        continue
      }
      const projectId = chats[panel.id]?.info.projectId
      if (!projectId) continue
      const list = summaries[projectId]
      const summary = list?.find((s) => s.id === panel.id)
      if (!projects.some((p) => p.id === projectId) || (list && !summary)) {
        panel.api.close()
      } else if (summary && panel.title !== summary.title) {
        panel.api.setTitle(summary.title)
      }
    }
  }, [summaries, projects])

  const empty = count === 0

  const onDragOver = (e: DragEvent) => {
    if (!isSessionDrag(e.dataTransfer)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    if (!dragOver) setDragOver(true)
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const data = readSessionDrag(e.dataTransfer)
    if (data) void addToMesa(data.sessionId)
  }

  return (
    // Visível, cobre os docks dos projetos (o watermark deles ignora o `invisible`).
    <div className={cn('absolute inset-0', visible ? 'z-10 bg-background' : 'invisible')}>
      <div className="clawos-dock absolute inset-0">
        <DockviewReact
          components={components}
          tabComponents={tabComponents}
          watermarkComponent={MesaWatermark}
          rightHeaderActionsComponent={MesaGroupActions}
          defaultRenderer="always"
          disableFloatingGroups
          theme={theme === 'dark' ? themeDark : themeLight}
          onReady={onReady}
        />
      </div>
      {empty && (
        <div
          className="absolute inset-0 z-10 bg-background"
          onDragOver={onDragOver}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false)
          }}
          onDrop={onDrop}
        >
          <MesaEmptyState dragOver={dragOver} />
        </div>
      )}
    </div>
  )
}

/** Estado vazio: explica o arraste e oferece as conversas em andamento com um clique. */
function MesaEmptyState({ dragOver }: { dragOver: boolean }) {
  const summaries = useSessionsStore((s) => s.summaries)
  const projects = useProjectsStore((s) => s.projects)
  const recent = useMemo(
    () =>
      projects
        .flatMap((p) => (summaries[p.id] ?? []).map((s) => ({ session: s, project: p })))
        .sort(
          (a, b) =>
            Number(b.session.live) - Number(a.session.live) ||
            b.session.updatedAt - a.session.updatedAt,
        )
        .slice(0, 6),
    [projects, summaries],
  )

  return (
    <div className="flex h-full items-center justify-center p-8">
      <div
        className={cn(
          'flex w-full max-w-xl flex-col items-center rounded-2xl border-2 border-dashed px-8 py-10 text-center transition-colors',
          dragOver ? 'border-primary bg-primary/5' : 'border-border',
        )}
      >
        <div
          className={cn(
            'mb-4 flex size-12 items-center justify-center rounded-xl border bg-card shadow-sm transition-transform',
            dragOver && 'scale-110',
          )}
        >
          <LayoutDashboard className="size-6 text-muted-foreground" />
        </div>
        <h2 className="text-base font-semibold tracking-tight">
          {dragOver ? 'Solte para abrir na Mesa' : 'Monte sua Mesa'}
        </h2>
        <p className="mt-1.5 max-w-sm text-sm text-muted-foreground">
          Arraste conversas da barra lateral — de qualquer projeto — para acompanhar tudo lado a
          lado. Solte na borda de um painel para dividir a tela.
        </p>

        {recent.length > 0 && !dragOver && (
          <div className="mt-7 w-full text-left">
            <div className="mb-2 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              Recentes
            </div>
            <ul className="divide-y overflow-hidden rounded-lg border bg-card">
              {recent.map(({ session, project }) => (
                <li key={session.id}>
                  <SessionPickRow
                    session={session}
                    projectName={project.name}
                    projectColor={project.color}
                    onPick={() => void addToMesa(session.id)}
                  />
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}

function SessionPickRow({
  session,
  projectName,
  projectColor,
  onPick,
  inMesa = false,
}: {
  session: SessionSummary
  projectName?: string
  projectColor?: string
  onPick: () => void
  inMesa?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={inMesa}
      className="group flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-accent/60 disabled:opacity-50 disabled:hover:bg-transparent"
    >
      <span
        className={cn(
          'size-1.5 shrink-0 rounded-full',
          session.live ? STATUS_DOT[session.status] : 'bg-muted-foreground/30',
        )}
      />
      <AgentLogo agentId={session.agentId} className="size-3.5 shrink-0 text-foreground/70" />
      {session.mode === 'worktree' && (
        <GitBranch className="size-3 shrink-0 opacity-60" aria-label="Worktree isolada" />
      )}
      <span className="min-w-0 flex-1 truncate">{session.title}</span>
      {projectName && (
        <span className="flex max-w-36 shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span className="size-2 shrink-0 rounded-full" style={{ background: projectColor }} />
          <span className="truncate">{projectName}</span>
        </span>
      )}
      {inMesa ? (
        <span className="text-[11px] text-muted-foreground">na Mesa</span>
      ) : (
        <Plus className="size-3.5 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100" />
      )}
    </button>
  )
}

// ---------------------------------------------------------------------------
// Barra superior da Mesa

function useOutsideClose(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) close()
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [open, close])
  return ref
}

/** Título, contagem e ações da Mesa (adicionar conversa, layout, limpar). */
export function MesaHeader() {
  const ids = useUiStore((s) => s.mesaSessions)
  const count = ids.length
  // Conta projetos pelas listas de conversas (mudam pouco), não pelos chats em streaming.
  const projectCount = useSessionsStore(
    (s) =>
      Object.entries(s.summaries).filter(([, list]) => list.some((x) => ids.includes(x.id))).length,
  )

  return (
    <>
      <div className="flex min-w-0 items-center gap-2 text-sm [-webkit-app-region:no-drag]">
        <button
          type="button"
          className="-ml-1 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          title="Sair da Mesa e voltar às conversas do projeto (⌘⇧M)"
          onClick={() => useUiStore.getState().setView({ kind: 'chat' })}
        >
          <ArrowLeft className="size-4" />
        </button>
        <LayoutDashboard className="size-4 shrink-0 text-muted-foreground" />
        <span className="font-medium">Mesa</span>
        <span className="truncate text-xs text-muted-foreground">
          {count === 0
            ? 'vazia'
            : `${count} conversa${count > 1 ? 's' : ''} · ${projectCount} projeto${projectCount !== 1 ? 's' : ''}`}
        </span>
      </div>
      <div className="flex items-center gap-2 [-webkit-app-region:no-drag]">
        <MesaLayoutMenu disabled={count === 0} />
        {count > 0 && (
          <Button
            variant="ghost"
            size="sm"
            title="Tirar todas as conversas da Mesa (elas continuam nos projetos)"
            onClick={() => {
              if (confirm('Limpar a Mesa? As conversas continuam nos seus projetos.'))
                getDock(MESA_DOCK)?.clear()
            }}
          >
            <X /> Limpar
          </Button>
        )}
        <AddToMesaMenu inMesa={ids} />
      </div>
    </>
  )
}

const menuClass =
  'absolute top-full right-0 z-40 mt-1 rounded-md border bg-popover p-1 text-popover-foreground shadow-lg'

function MesaLayoutMenu({ disabled }: { disabled: boolean }) {
  const [open, setOpen] = useState(false)
  const ref = useOutsideClose(open, () => setOpen(false))
  return (
    <div className="relative" ref={ref}>
      <Button variant="ghost" size="sm" disabled={disabled} onClick={() => setOpen(!open)}>
        <LayoutGrid /> Layout
      </Button>
      {open && (
        <div className={cn(menuClass, 'w-56')}>
          {BUILT_IN_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-accent"
              onClick={() => {
                applyBuiltInPreset(MESA_DOCK, preset.id)
                setOpen(false)
              }}
            >
              {preset.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** Busca em todas as conversas de todos os projetos para colocar na Mesa. */
function AddToMesaMenu({ inMesa }: { inMesa: string[] }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const ref = useOutsideClose(open, () => setOpen(false))
  const projects = useProjectsStore((s) => s.projects)
  const summaries = useSessionsStore((s) => s.summaries)
  const q = query.trim().toLowerCase()
  const groups = projects
    .map((project) => ({
      project,
      sessions: (summaries[project.id] ?? [])
        .filter(
          (s) => !q || s.title.toLowerCase().includes(q) || project.name.toLowerCase().includes(q),
        )
        .slice(0, q ? 20 : 6),
    }))
    .filter((g) => g.sessions.length > 0)

  return (
    <div className="relative" ref={ref}>
      <Button
        size="sm"
        onClick={() => {
          setQuery('')
          setOpen(!open)
        }}
      >
        <Plus /> Adicionar conversa
      </Button>
      {open && (
        <div className={cn(menuClass, 'flex max-h-[70vh] w-96 flex-col p-0')}>
          <div className="flex items-center gap-2 border-b px-3 py-2">
            <Search className="size-3.5 text-muted-foreground" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
              placeholder="Buscar conversa ou projeto…"
              className="min-w-0 flex-1 bg-transparent text-sm outline-none select-text placeholder:text-muted-foreground"
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto py-1">
            {groups.length === 0 && (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                Nenhuma conversa encontrada.
              </p>
            )}
            {groups.map(({ project, sessions }) => (
              <div key={project.id} className="py-1">
                <div className="flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold text-muted-foreground">
                  <span className="size-2 rounded-full" style={{ background: project.color }} />
                  {project.name}
                </div>
                {sessions.map((session) => (
                  <SessionPickRow
                    key={session.id}
                    session={session}
                    inMesa={inMesa.includes(session.id)}
                    onPick={() => {
                      void addToMesa(session.id)
                      setOpen(false)
                    }}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
