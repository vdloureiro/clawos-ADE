import { useEffect, useState } from 'react'
import { Expand, ListTodo, PanelRightClose } from 'lucide-react'
import type { Project, Task } from '@shared/types'
import { cn } from '@/lib/utils'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useUiStore } from '@/stores/ui'
import {
  matchesFilter,
  ProjectTasks,
  QuickAdd,
  TASK_FILTERS,
  TaskEditor,
  type TaskFilter,
} from './TasksView'

const WIDTH_KEY = 'clawos.tasksPanelWidth'
const MIN_WIDTH = 280
const MAX_WIDTH = 640
const DEFAULT_WIDTH = 360

function savedWidth(): number {
  try {
    const value = Number(localStorage.getItem(WIDTH_KEY))
    return value >= MIN_WIDTH && value <= MAX_WIDTH ? value : DEFAULT_WIDTH
  } catch {
    return DEFAULT_WIDTH
  }
}

const FILTER_LABEL: Record<TaskFilter, string> = {
  todas: 'Abertas',
  hoje: 'Hoje',
  atrasadas: 'Atrasadas',
  delegadas: 'Delegadas',
}

/**
 * Tarefas do projeto num painel à direita das conversas: dá para criar, concluir,
 * reordenar e delegar sem sair do chat. Abre/fecha pelo botão ao lado de "Maximizar".
 */
export function TasksSidePanel({ project }: { project: Project }) {
  const tasks = useTasksStore((s) => s.byProject[project.id])
  const loadProject = useTasksStore((s) => s.loadProject)
  const projects = useProjectsStore((s) => s.projects)
  const toggle = useUiStore((s) => s.toggleTasksPanel)
  const setView = useUiStore((s) => s.setView)
  const [filter, setFilter] = useState<TaskFilter>('todas')
  const [editing, setEditing] = useState<Task | null>(null)
  const [width, setWidth] = useState(savedWidth)
  const [resizing, setResizing] = useState(false)

  useEffect(() => {
    void loadProject(project.id)
  }, [project.id, loadProject])

  const all = tasks ?? []
  const visible = all.filter((t) => matchesFilter(t, filter))
  const openCount = all.filter((t) => t.status !== 'done').length
  const counts = Object.fromEntries(
    TASK_FILTERS.map((f) => [
      f,
      all.filter((t) => t.status !== 'done' && matchesFilter(t, f)).length,
    ]),
  ) as Record<TaskFilter, number>

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const start = width
    let last = start
    setResizing(true)
    const move = (ev: MouseEvent) => {
      last = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, start + startX - ev.clientX))
      setWidth(last)
    }
    const up = () => {
      setResizing(false)
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      try {
        localStorage.setItem(WIDTH_KEY, String(last))
      } catch {
        // Sem armazenamento: a largura volta ao padrão na próxima vez.
      }
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  return (
    <aside
      className="clawos-slide-in relative flex shrink-0 flex-col border-l bg-sidebar/60"
      style={{ width }}
      aria-label={`Tarefas de ${project.name}`}
    >
      {/* Alça de redimensionar: a linha acende ao passar o mouse, como os separadores do dock. */}
      <div
        className="group/resize absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize"
        onMouseDown={startResize}
        onDoubleClick={() => {
          setWidth(DEFAULT_WIDTH)
          try {
            localStorage.setItem(WIDTH_KEY, String(DEFAULT_WIDTH))
          } catch {
            // Ignora: só não lembra a largura.
          }
        }}
        title="Arraste para ajustar a largura (duplo clique restaura)"
      >
        <div
          className={cn(
            'mx-auto h-full w-px bg-transparent transition-colors group-hover/resize:bg-primary/60',
            resizing && 'bg-primary/60',
          )}
        />
      </div>

      <header className="flex h-[34px] shrink-0 items-center gap-2 border-b bg-sidebar pr-1 pl-3">
        <ListTodo className="size-3.5 text-muted-foreground" />
        <span className="text-xs font-medium">Tarefas</span>
        <span
          className="min-w-5 rounded-full bg-muted px-1.5 text-center text-[10px] leading-4 font-medium text-muted-foreground tabular-nums"
          title={`${openCount} aberta(s)`}
        >
          {openCount}
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
          {project.name}
        </span>
        <button
          type="button"
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          title="Abrir em tela cheia"
          onClick={() => setView({ kind: 'tasks', projectId: project.id })}
        >
          <Expand className="size-3.5" />
        </button>
        <button
          type="button"
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          title="Recolher painel de tarefas (⌘⇧T)"
          onClick={() => toggle(false)}
        >
          <PanelRightClose className="size-3.5" />
        </button>
      </header>

      <div
        className="flex shrink-0 gap-0.5 border-b px-2 py-1.5"
        role="tablist"
        aria-label="Filtrar tarefas"
      >
        {TASK_FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            role="tab"
            aria-selected={filter === f}
            onClick={() => setFilter(f)}
            className={cn(
              'flex flex-1 items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[11px] transition-colors',
              filter === f
                ? 'bg-background font-medium text-foreground shadow-sm ring-1 ring-border'
                : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
            )}
          >
            {FILTER_LABEL[f]}
            {counts[f] > 0 && (
              <span
                className={cn(
                  'tabular-nums',
                  f === 'atrasadas' && counts[f] > 0
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-muted-foreground',
                )}
              >
                {counts[f]}
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        <QuickAdd projectId={project.id} projects={projects} compact />
        <div className="mt-3">
          {tasks === undefined ? (
            <div className="space-y-2" aria-label="Carregando tarefas">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-10 animate-pulse rounded-md bg-muted/60" />
              ))}
            </div>
          ) : filter !== 'todas' && visible.filter((t) => t.status !== 'done').length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">
              Nenhuma tarefa {FILTER_LABEL[filter].toLowerCase()}.
            </p>
          ) : (
            <ProjectTasks
              project={project}
              tasks={visible}
              showHeader={false}
              sortable={filter === 'todas'}
              onEdit={setEditing}
              compact
            />
          )}
        </div>
      </div>

      {editing && (
        <TaskEditor task={editing} projects={projects} onClose={() => setEditing(null)} />
      )}
    </aside>
  )
}
