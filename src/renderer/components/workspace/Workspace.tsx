import { useState } from 'react'
import { useActiveProject, useProjectsStore } from '@/stores/projects'
import { TasksSidePanel } from '@/components/tasks/TasksSidePanel'
import { DecisionsView } from '@/components/decisions/DecisionsView'
import { MaestroView } from '@/components/maestro/MaestroView'
import { TasksView } from '@/components/tasks/TasksView'
import { cn } from '@/lib/utils'
import { useUiStore } from '@/stores/ui'
import { DockWorkspace } from './DockWorkspace'
import { MesaHeader, MesaWorkspace } from './MesaWorkspace'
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
  const showingMesa = view.kind === 'mesa'
  const showingChat = view.kind === 'chat'
  const mounted = visited.filter((id) => projects.some((p) => p.id === id))
  // A Mesa só monta na primeira visita (abrir conversas retoma agentes) e depois fica
  // montada escondida, como os docks dos projetos.
  const [mesaMounted, setMesaMounted] = useState(showingMesa)
  if (showingMesa && !mesaMounted) setMesaMounted(true)
  const [maestroMounted, setMaestroMounted] = useState(view.kind === 'maestro')
  if (view.kind === 'maestro' && !maestroMounted) setMaestroMounted(true)

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b px-3 [-webkit-app-region:drag]">
        {showingMesa ? (
          <MesaHeader />
        ) : view.kind === 'maestro' ? (
          <span className="text-sm font-medium">Maestro</span>
        ) : view.kind === 'decisions' ? (
          <span className="text-sm font-medium">Decisões</span>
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
          {mesaMounted && <MesaWorkspace visible={showingMesa} />}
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
