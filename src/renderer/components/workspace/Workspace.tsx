import { AudioLines, MessageSquare } from 'lucide-react'
import { useState } from 'react'
import { useActiveProject, useProjectsStore } from '@/stores/projects'
import { TasksSidePanel } from '@/components/tasks/TasksSidePanel'
import { DecisionsView } from '@/components/decisions/DecisionsView'
import { MaestroView } from '@/components/maestro/MaestroView'
import { OfficeView } from '@/components/office/OfficeView'
import { RoutinesView } from '@/components/routines/RoutinesView'
import { TasksView } from '@/components/tasks/TasksView'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/stores/ui'
import { DockWorkspace } from './DockWorkspace'
import { TerminalDrawer } from './TerminalDrawer'
import { Onboarding } from './Onboarding'
import { WorkspaceToolbar } from './WorkspaceToolbar'

/**
 * Área principal. Cada projeto visitado mantém seu dock montado; trocar de projeto só
 * alterna a visibilidade, então as sessões e os painéis continuam exatamente como estavam.
 */
export function Workspace() {
  const project = useActiveProject()
  const projects = useProjectsStore((s) => s.projects)
  const visited = useProjectsStore((s) => s.visited)
  const view = useUiStore((s) => s.view)
  const tasksPanelOpen = useUiStore((s) => s.tasksPanelOpen)
  const showingTasks = view.kind === 'tasks'
  const showingChat = view.kind === 'chat'
  const mounted = visited.filter((id) => projects.some((p) => p.id === id))
  const [maestroMounted, setMaestroMounted] = useState(view.kind === 'maestro')
  if (view.kind === 'maestro' && !maestroMounted) setMaestroMounted(true)

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b px-3 [-webkit-app-region:drag]">
        {view.kind === 'office' ? (
          <span className="text-sm font-medium">Escritório</span>
        ) : view.kind === 'maestro' ? (
          <>
            <span className="text-sm font-medium">Maestro</span>
            <MaestroModeToggle />
          </>
        ) : view.kind === 'decisions' ? (
          <span className="text-sm font-medium">Decisões</span>
        ) : view.kind === 'routines' ? (
          <span className="text-sm font-medium">Rotinas</span>
        ) : showingTasks ? (
          <span className="text-sm font-medium">Tarefas</span>
        ) : (
          project && (
            <>
              <div className="flex min-w-0 items-center gap-2 text-sm">
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ background: project.color }}
                />
                <span className="truncate font-medium">{project.name}</span>
              </div>
              <WorkspaceToolbar project={project} />
            </>
          )
        )}
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          {mounted.map((id) => (
            <DockWorkspace key={id} projectId={id} visible={showingChat && id === project?.id} />
          ))}
          {view.kind === 'office' && (
            <div className="absolute inset-0 z-10 bg-background">
              <OfficeView />
            </div>
          )}
          {/* A lista de tarefas cobre os painéis, que continuam montados (e os agentes rodando). */}
          {view.kind === 'tasks' && (
            <div className="absolute inset-0 z-10 bg-background">
              <TasksView projectId={view.projectId} />
            </div>
          )}
          {/* Montado desde a primeira visita, para a conversa com o maestro não reiniciar. */}
          {maestroMounted && (
            <div
              className={cn(
                'absolute inset-0 bg-background',
                view.kind === 'maestro' ? 'z-10' : 'invisible',
              )}
            >
              <MaestroView />
            </div>
          )}
          {view.kind === 'decisions' && (
            <div className="absolute inset-0 z-10 bg-background">
              <DecisionsView />
            </div>
          )}
          {view.kind === 'routines' && (
            <div className="absolute inset-0 z-10 bg-background">
              <RoutinesView />
            </div>
          )}
          {!project && showingChat && <Onboarding />}
        </div>
        {showingChat && project && tasksPanelOpen && <TasksSidePanel project={project} />}
      </div>
      {/* Terminais de cada projeto ficam montados (rodando) mesmo escondidos. */}
      {mounted.map((id) => (
        <TerminalDrawer key={id} projectId={id} visible={showingChat && id === project?.id} />
      ))}
    </div>
  )
}

/** Alterna a tela do maestro entre o chat de texto e a conversa por voz. */
function MaestroModeToggle() {
  const voice = useUiStore((s) => s.maestroVoice)
  const setVoice = useUiStore((s) => s.setMaestroVoice)
  return (
    <div
      role="tablist"
      aria-label="Como conversar com o maestro"
      className="flex gap-0.5 rounded-full border p-0.5 text-xs [-webkit-app-region:no-drag]"
    >
      {(
        [
          [false, 'Texto', MessageSquare],
          [true, 'Voz', AudioLines],
        ] as const
      ).map(([value, label, Icon]) => (
        <button
          key={label}
          type="button"
          role="tab"
          aria-selected={voice === value}
          onClick={() => setVoice(value)}
          className={cn(
            'flex items-center gap-1.5 rounded-full px-3 py-0.5 font-medium transition-colors',
            voice === value
              ? 'bg-[#f26b3a] text-white'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <Icon className="size-3.5" />
          {label}
        </button>
      ))}
    </div>
  )
}
