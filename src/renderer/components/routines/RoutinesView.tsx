import { useEffect, useState } from 'react'
import { CalendarClock, History, Pencil, Play, Plus, Trash2 } from 'lucide-react'
import {
  describeSchedule,
  OUTCOME_LABEL,
  runsPerDay,
  type Routine,
  type RoutineInput,
  type RoutineOutcome,
  type RoutineRun,
  type RoutineSchedule,
} from '@shared/routines'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { cleanIpcError } from '@/lib/dock'
import { cn } from '@/lib/utils'
import { useProjectsStore } from '@/stores/projects'
import { useRoutinesStore } from '@/stores/routines'

/**
 * Rotinas agendadas: pedidos que o Clawos entrega sozinho ao gerente de um projeto num
 * horário recorrente. Daqui dá para criar, pausar, rodar na hora e ver o histórico.
 */
export function RoutinesView() {
  const routines = useRoutinesStore((s) => s.routines)
  const projects = useProjectsStore((s) => s.projects)
  const [editing, setEditing] = useState<Routine | 'new' | null>(null)
  const [history, setHistory] = useState<Routine | null>(null)
  const perDay = routines.filter((r) => r.enabled).reduce((n, r) => n + runsPerDay(r.schedule), 0)

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-6 py-8">
        <header className="mb-6 flex items-start justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight">
              <CalendarClock className="size-6 text-muted-foreground" />
              Rotinas
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {routines.length === 0
                ? 'Trabalhos que rodam sozinhos, no horário que você marcar.'
                : `${formatPerDay(perDay)} As rotinas rodam com o Clawos aberto.`}
            </p>
          </div>
          <Button size="sm" onClick={() => setEditing('new')} disabled={projects.length === 0}>
            <Plus /> Nova rotina
          </Button>
        </header>

        {routines.length === 0 ? (
          <div className="flex flex-col items-center rounded-2xl border border-dashed px-8 py-14 text-center">
            <CalendarClock className="mb-3 size-8 text-[#f26b3a]" />
            <p className="text-sm font-medium">Nenhuma rotina ainda</p>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              Exemplo: “todo dia às 8h, verifique os erros no PostHog e corrija o que encontrar”. Na
              hora marcada o pedido vai para o gerente do projeto, e o resultado chega em Decisões.
              Você também pode pedir ao maestro que crie uma.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {routines.map((routine) => (
              <RoutineCard
                key={routine.id}
                routine={routine}
                onEdit={() => setEditing(routine)}
                onHistory={() => setHistory(routine)}
              />
            ))}
          </div>
        )}
      </div>
      {editing && (
        <RoutineForm
          routine={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
      {history && <RoutineHistory routine={history} onClose={() => setHistory(null)} />}
    </div>
  )
}

function formatPerDay(perDay: number): string {
  if (perDay === 0) return 'Nenhuma rotina ligada.'
  const rounded = perDay >= 10 ? Math.round(perDay) : Math.round(perDay * 10) / 10
  const text = String(rounded).replace('.', ',')
  return `Cerca de ${text} ${rounded === 1 ? 'execução' : 'execuções'} por dia, somando as ligadas.`
}

const OUTCOME_TONE: Record<RoutineOutcome, string> = {
  delivered: 'text-sky-600 dark:text-sky-400',
  done: 'text-emerald-600 dark:text-emerald-400',
  skipped: 'text-muted-foreground',
  missed: 'text-amber-600 dark:text-amber-400',
  error: 'text-red-600 dark:text-red-400',
}

function RoutineCard({
  routine,
  onEdit,
  onHistory,
}: {
  routine: Routine
  onEdit: () => void
  onHistory: () => void
}) {
  const project = useProjectsStore((s) => s.projects.find((p) => p.id === routine.projectId))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(cleanIpcError(e))
    } finally {
      setBusy(false)
    }
  }
  const toggle = () =>
    act(() => window.clawos.invoke('routines:save', { ...routine, enabled: !routine.enabled }))

  return (
    <article className={cn('rounded-lg border bg-card', !routine.enabled && 'opacity-70')}>
      <div className="flex items-start gap-3 p-3">
        <button
          type="button"
          role="switch"
          aria-checked={routine.enabled}
          aria-label={routine.enabled ? 'Desligar a rotina' : 'Ligar a rotina'}
          title={routine.enabled ? 'Ligada: clique para pausar' : 'Pausada: clique para ligar'}
          disabled={busy}
          onClick={() => void toggle()}
          className={cn(
            'mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors',
            routine.enabled ? 'bg-[#f26b3a]' : 'bg-muted-foreground/30',
          )}
        >
          <span
            className={cn(
              'size-4 rounded-full bg-white shadow transition-transform',
              routine.enabled && 'translate-x-4',
            )}
          />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{routine.title}</span>
            {project && (
              <span className="flex max-w-40 shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ background: project.color }}
                />
                <span className="truncate">{project.name}</span>
              </span>
            )}
          </div>
          <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{routine.prompt}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">
              {describeSchedule(routine.schedule)}
            </span>
            <span>
              {routine.enabled && routine.nextRunAt
                ? `Próxima: ${when(routine.nextRunAt)}`
                : 'Pausada'}
            </span>
            {routine.lastRunAt && routine.lastOutcome && (
              <span>
                Última: {when(routine.lastRunAt)} ·{' '}
                <span className={OUTCOME_TONE[routine.lastOutcome]}>
                  {OUTCOME_LABEL[routine.lastOutcome]}
                </span>
              </span>
            )}
          </div>
          {error && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            title="Rodar agora"
            disabled={busy}
            onClick={() => void act(() => window.clawos.invoke('routines:run', routine.id))}
          >
            <Play />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            title="Histórico"
            onClick={onHistory}
          >
            <History />
          </Button>
          <Button variant="ghost" size="icon" className="size-7" title="Editar" onClick={onEdit}>
            <Pencil />
          </Button>
        </div>
      </div>
    </article>
  )
}

/** "hoje às 08:00", "amanhã às 08:00", "qua., 03/12 às 08:00". */
export function when(at: number): string {
  const date = new Date(at)
  const time = date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diff = Math.round((day(date) - day(new Date())) / 86_400_000)
  if (diff === 0) return `hoje às ${time}`
  if (diff === 1) return `amanhã às ${time}`
  if (diff === -1) return `ontem às ${time}`
  const label = date.toLocaleDateString('pt-BR', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  })
  return `${label} às ${time}`
}

const DAYS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S']
const DAY_TITLES = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']
const FIELD =
  'w-full rounded-md border bg-background px-2.5 py-1.5 text-sm outline-none select-text placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/40'

function RoutineForm({ routine, onClose }: { routine: Routine | null; onClose: () => void }) {
  const projects = useProjectsStore((s) => s.projects)
  const activeId = useProjectsStore((s) => s.activeId)
  const [projectId, setProjectId] = useState(
    routine?.projectId ?? activeId ?? projects[0]?.id ?? '',
  )
  const [title, setTitle] = useState(routine?.title ?? '')
  const [prompt, setPrompt] = useState(routine?.prompt ?? '')
  const initial = routine?.schedule
  const [kind, setKind] = useState<RoutineSchedule['kind']>(initial?.kind ?? 'daily')
  const [time, setTime] = useState(initial && initial.kind !== 'interval' ? initial.time : '08:00')
  const [days, setDays] = useState<number[]>(
    initial?.kind === 'weekly' ? initial.days : [1, 2, 3, 4, 5],
  )
  const [hours, setHours] = useState(initial?.kind === 'interval' ? initial.hours : 6)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const save = async () => {
    const schedule: RoutineSchedule =
      kind === 'interval'
        ? { kind, hours }
        : kind === 'weekly'
          ? { kind, time, days }
          : { kind, time }
    const input: RoutineInput = {
      id: routine?.id,
      projectId,
      title,
      prompt,
      schedule,
      enabled: routine?.enabled ?? true,
    }
    setSaving(true)
    setError(null)
    try {
      await window.clawos.invoke('routines:save', input)
      onClose()
    } catch (e) {
      setError(cleanIpcError(e))
      setSaving(false)
    }
  }
  const remove = async () => {
    if (!routine) return
    await window.clawos.invoke('routines:delete', routine.id)
    onClose()
  }

  return (
    <Modal title={routine ? 'Editar rotina' : 'Nova rotina'} onClose={onClose} className="max-w-xl">
      <div className="space-y-4 p-4">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Projeto</span>
          <select
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            className={FIELD}
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Título</span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Erros do dia"
            className={FIELD}
            autoFocus
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Pedido ao gerente</span>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={4}
            placeholder="Verifique os erros das últimas 24 horas no PostHog e corrija o que encontrar."
            className={cn(FIELD, 'resize-y')}
          />
        </label>
        <div className="text-sm">
          <span className="mb-1 block font-medium">Quando</span>
          <div className="flex gap-1 rounded-md border p-0.5">
            {(
              [
                ['daily', 'Todo dia'],
                ['weekly', 'Dias da semana'],
                ['interval', 'A cada N horas'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setKind(value)}
                className={cn(
                  'flex-1 rounded px-2 py-1 text-sm',
                  kind === value
                    ? 'bg-accent font-medium text-accent-foreground'
                    : 'hover:bg-accent/50',
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {kind === 'weekly' && (
              <div className="flex gap-1">
                {DAYS.map((letter, day) => {
                  const on = days.includes(day)
                  return (
                    <button
                      key={day}
                      type="button"
                      title={DAY_TITLES[day]}
                      aria-pressed={on}
                      onClick={() =>
                        setDays(on ? days.filter((d) => d !== day) : [...days, day].sort())
                      }
                      className={cn(
                        'size-8 rounded-full border text-xs font-medium',
                        on ? 'border-[#f26b3a] bg-[#f26b3a] text-white' : 'hover:bg-accent/50',
                      )}
                    >
                      {letter}
                    </button>
                  )
                })}
              </div>
            )}
            {kind === 'interval' ? (
              <label className="flex items-center gap-2">
                A cada
                <input
                  type="number"
                  min={1}
                  max={168}
                  value={hours}
                  onChange={(e) => setHours(Number(e.target.value))}
                  className={cn(FIELD, 'w-20')}
                />
                horas
              </label>
            ) : (
              <label className="flex items-center gap-2">
                às
                <input
                  type="time"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  className={cn(FIELD, 'w-28')}
                />
              </label>
            )}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          A rotina trabalha sem ninguém olhando, dentro da autonomia do projeto. Cada execução
          consome o limite da assinatura, mesmo quando não encontra nada.
        </p>
        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex items-center justify-between pt-1">
          {routine ? (
            <Button
              variant="ghost"
              size="sm"
              className="text-red-600"
              onClick={() => void remove()}
            >
              <Trash2 /> Apagar
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={onClose}>
              Cancelar
            </Button>
            <Button size="sm" disabled={saving} onClick={() => void save()}>
              {routine ? 'Salvar' : 'Criar rotina'}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}

function RoutineHistory({ routine, onClose }: { routine: Routine; onClose: () => void }) {
  const [runs, setRuns] = useState<RoutineRun[] | null>(null)
  // Recarrega quando a rotina roda com o histórico aberto.
  const stamp = useRoutinesStore((s) => s.routines.find((r) => r.id === routine.id)?.lastRunAt)
  useEffect(() => {
    let alive = true
    void window.clawos.invoke('routines:runs', routine.id).then((list) => {
      if (alive) setRuns(list)
    })
    return () => {
      alive = false
    }
  }, [routine.id, stamp])

  return (
    <Modal title={`Histórico: ${routine.title}`} onClose={onClose} className="max-w-xl">
      <div className="p-4">
        {runs === null ? null : runs.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Esta rotina ainda não rodou.
          </p>
        ) : (
          <ul className="divide-y">
            {runs.map((run) => (
              <li key={run.id} className="py-2.5 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className={cn('font-medium', OUTCOME_TONE[run.outcome])}>
                    {OUTCOME_LABEL[run.outcome]}
                  </span>
                  <span className="text-xs text-muted-foreground">{when(run.at)}</span>
                </div>
                {run.note && (
                  <p className="mt-0.5 whitespace-pre-wrap text-muted-foreground select-text">
                    {run.note}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  )
}
