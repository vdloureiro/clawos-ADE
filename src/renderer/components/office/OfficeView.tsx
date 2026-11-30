import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Loader2, X } from 'lucide-react'
import type { Project, SessionSummary } from '@shared/types'
import { MAESTRO_PROJECT } from '@shared/org'
import { ChatPanel } from '@/components/chat/ChatPanel'
import { ErrorBoundary } from '@/components/ui/error-boundary'
import { cleanIpcError, openInDock, openManager } from '@/lib/dock'
import { cn } from '@/lib/utils'
import { useProjectsStore } from '@/stores/projects'
import { useSessionsStore } from '@/stores/sessions'
import { useUiStore } from '@/stores/ui'
import {
  BIG_DESK,
  COOLER,
  CROWN,
  DESK,
  FURNITURE,
  MAESTRO_SUIT,
  MANAGER_SUIT,
  PERSON_ASLEEP,
  PERSON_IDLE,
  PERSON_TYPING,
  personPalette,
  PixelSprite,
  PLANT,
} from './sprites'

/** O que o agente está fazendo, como o escritório mostra. */
type Mood = 'working' | 'waiting' | 'idle' | 'asleep' | 'error' | 'starting'

function moodOf(agent: SessionSummary | undefined): Mood {
  if (!agent?.live) return 'asleep'
  switch (agent.status) {
    case 'working':
      return 'working'
    case 'awaiting_permission':
      return 'waiting'
    case 'starting':
      return 'starting'
    case 'error':
      return 'error'
    default:
      return 'idle'
  }
}

/** Rótulo e brilho do notebook em cada estado (as cores das plaquinhas ficam no CSS). */
const MOOD: Record<Mood, { label: string; glow: [string, string] }> = {
  working: { label: 'Trabalhando', glow: ['#ff9a5c', '#f26b3a'] },
  waiting: { label: 'Esperando você', glow: ['#f26b3a', '#f26b3a'] },
  idle: { label: 'Livre', glow: ['#a1a1aa', '#a1a1aa'] },
  starting: { label: 'Chegando', glow: ['#d4d4d8', '#71717a'] },
  error: { label: 'Com erro', glow: ['#e5484d', '#7a2228'] },
  asleep: { label: 'Parado', glow: ['#52525b', '#52525b'] },
}

const SCALE = 5
const isTeam = (s: SessionSummary) => s.role === 'manager' || s.role === 'agent'

type Selection = { sessionId: string; projectId: string } | null

/**
 * Escritório virtual: a empresa de agentes vista de cima. A sala do maestro e uma sala por
 * projeto, com o gerente e os agentes de função nas suas mesas e o estado de cada um.
 * Clicar num agente abre o chat dele ao lado, para ver o que está fazendo e pedir algo.
 */
export function OfficeView() {
  const projects = useProjectsStore((s) => s.projects)
  const summaries = useSessionsStore((s) => s.summaries)
  const [selected, setSelected] = useState<Selection>(null)
  const [error, setError] = useState<string | null>(null)
  const frame = useFrame()

  const maestro = (summaries[MAESTRO_PROJECT] ?? []).find((s) => s.role === 'maestro')
  const rooms = useMemo(
    () =>
      projects.map((project) => ({
        project,
        agents: (summaries[project.id] ?? [])
          .filter(isTeam)
          .sort(
            (a, b) =>
              Number(b.role === 'manager') - Number(a.role === 'manager') ||
              a.createdAt - b.createdAt,
          ),
      })),
    [projects, summaries],
  )
  const staffed = rooms.filter((r) => r.agents.length > 0)
  const vacant = rooms.filter((r) => r.agents.length === 0)
  const everyone = [...(maestro ? [maestro] : []), ...staffed.flatMap((r) => r.agents)]
  const active = everyone.filter((a) => a.live && a.status === 'working').length
  const waiting = everyone.filter((a) => a.live && a.status === 'awaiting_permission').length

  const openMaestro = async () => {
    setError(null)
    try {
      // Chama (e, na primeira vez, cria) o maestro.
      const summary = await window.clawos.invoke('org:maestro')
      await useSessionsStore.getState().loadProject(MAESTRO_PROJECT)
      setSelected({ sessionId: summary.id, projectId: MAESTRO_PROJECT })
    } catch (e) {
      setError(cleanIpcError(e))
    }
  }

  return (
    <div className="flex h-full min-h-0">
      <div className="clawos-office relative min-w-0 flex-1 overflow-auto">
        <div className="flex min-h-full flex-wrap content-start items-start gap-x-8 gap-y-10 p-8 pb-44">
          <Room title="Sala do Maestro" maestro>
            <Station
              name="Maestro"
              mood={moodOf(maestro)}
              seed={maestro?.id ?? 'maestro'}
              frame={frame}
              big
              selected={selected?.projectId === MAESTRO_PROJECT}
              onClick={() => void openMaestro()}
            />
            <Decor rows={PLANT} />
          </Room>

          {staffed.map(({ project, agents }) => (
            <Room key={project.id} title={project.name} color={project.color} count={agents.length}>
              {agents.map((agent) => (
                <Station
                  key={agent.id}
                  name={agent.roleName ?? agent.title}
                  mood={moodOf(agent)}
                  seed={agent.id}
                  frame={frame}
                  manager={agent.role === 'manager'}
                  selected={selected?.sessionId === agent.id}
                  onClick={() => setSelected({ sessionId: agent.id, projectId: project.id })}
                />
              ))}
              {/* Sala cheia não leva enfeite: ele quebraria a fileira de mesas. */}
              {agents.length <= 2 && <Decor rows={agents.length % 2 === 0 ? PLANT : COOLER} />}
            </Room>
          ))}

          {vacant.length > 0 && (
            <div className="w-full">
              <div className="mb-2 text-[10px] font-bold tracking-widest text-[var(--office-dim)] uppercase">
                Salas vazias — clique para chamar o gerente
              </div>
              <div className="flex flex-wrap gap-2">
                {vacant.map(({ project }) => (
                  <button
                    key={project.id}
                    type="button"
                    onClick={() => void openManager(project.id)}
                    className="office-plate hover:brightness-150"
                    title={`Chamar o gerente de ${project.name}`}
                  >
                    <span className="size-2" style={{ background: project.color }} />
                    {project.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {error && (
          <div
            className="office-plate absolute top-3 left-1/2 -translate-x-1/2 normal-case"
            data-mood="error"
          >
            {error}
          </div>
        )}

        <ControlPanel
          active={active}
          waiting={waiting}
          agents={everyone.length}
          projects={staffed.length}
        />
      </div>

      {selected && (
        <AgentChat
          key={selected.sessionId}
          selection={selected}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  )
}

/** Alterna entre dois quadros para as animações (digitar, piscar). */
function useFrame(): number {
  const [frame, setFrame] = useState(0)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timer = setInterval(() => setFrame((f) => (f + 1) % 8), 420)
    return () => clearInterval(timer)
  }, [])
  return frame
}

function Room({
  title,
  color,
  count,
  maestro = false,
  children,
}: {
  title: string
  color?: string
  count?: number
  maestro?: boolean
  children: React.ReactNode
}) {
  return (
    <section
      className={cn('office-room relative px-7 pt-11 pb-6', maestro && 'maestro-room')}
      style={{ '--room': color } as React.CSSProperties}
      aria-label={title}
    >
      <div className="office-plate absolute -top-3 left-3">
        <span className="size-2" style={{ background: color ?? 'var(--office-orange)' }} />
        {title}
        {count !== undefined && <span className="text-[var(--office-dim)]">{count}</span>}
      </div>
      <div className="flex flex-wrap items-end gap-x-9 gap-y-10">{children}</div>
    </section>
  )
}

function Decor({ rows }: { rows: readonly string[] }) {
  return (
    <div className="pb-1 opacity-90">
      <PixelSprite rows={rows} palette={FURNITURE} scale={SCALE} />
    </div>
  )
}

/** Uma estação de trabalho: a pessoa, a mesa, a plaquinha com a função e o estado. */
function Station({
  name,
  mood,
  seed,
  frame,
  selected,
  onClick,
  manager = false,
  big = false,
}: {
  name: string
  mood: Mood
  seed: string
  frame: number
  selected: boolean
  onClick: () => void
  manager?: boolean
  big?: boolean
}) {
  const info = MOOD[mood]
  const desk = big ? BIG_DESK : DESK
  const deskWidth = desk[0]!.length * SCALE
  const person =
    mood === 'asleep'
      ? PERSON_ASLEEP
      : mood === 'working'
        ? PERSON_TYPING[frame % 2]!
        : // Livre: pisca os olhos de vez em quando.
          PERSON_IDLE[frame === 7 ? 1 : 0]!
  const palette = useMemo(
    () => personPalette(seed, big ? MAESTRO_SUIT : manager ? MANAGER_SUIT : undefined),
    [seed, big, manager],
  )
  const deskPalette = useMemo(
    () => ({ ...FURNITURE, G: info.glow[mood === 'working' ? frame % 2 : 0]! }),
    [info, mood, frame],
  )
  const personWidth = 10 * SCALE
  const personHeight = 11 * SCALE
  const crowned = (manager || big) && mood !== 'asleep'

  return (
    <button
      type="button"
      onClick={onClick}
      data-selected={selected}
      className="office-station flex cursor-pointer flex-col items-center"
      aria-label={`${name}: ${info.label}. Abrir o chat deste agente.`}
      title={`${name} — ${info.label}`}
    >
      {/* Com coroa, sobra um espaço para ela não cobrir a plaquinha de estado. */}
      <div
        className="flex flex-col items-center gap-0.5"
        style={{ marginBottom: crowned ? 4 * SCALE : 6 }}
      >
        <span className="office-plate office-name">{name}</span>
        <span className={cn('office-plate', mood === 'waiting' && 'office-blink')} data-mood={mood}>
          {info.label}
        </span>
      </div>
      <div
        className="office-spot relative"
        style={{ width: deskWidth, height: personHeight - 4 * SCALE + desk.length * SCALE }}
      >
        {/* Balão acima da cabeça: pede atenção, dorme ou está chegando. */}
        {mood === 'waiting' && (
          <span
            className="office-plate office-float absolute z-10 px-2 text-[12px]"
            data-mood="waiting"
            style={{ left: deskWidth / 2 + personWidth / 2 - 2, top: -2 * SCALE }}
          >
            !
          </span>
        )}
        {mood === 'asleep' && (
          <span
            className="office-float absolute top-0 z-10 text-[11px] font-bold text-[var(--office-dim)]"
            style={{ left: deskWidth / 2 + personWidth / 2 }}
          >
            zZ
          </span>
        )}
        {mood === 'starting' && (
          <span
            className="office-blink absolute -top-1 z-10 text-[11px] font-bold text-[var(--office-dim)]"
            style={{ left: deskWidth / 2 + personWidth / 2 }}
          >
            …
          </span>
        )}
        {crowned && (
          <div
            className="absolute z-10"
            style={{ left: (deskWidth - 7 * SCALE) / 2, top: -3 * SCALE }}
          >
            <PixelSprite rows={CROWN} palette={FURNITURE} scale={SCALE} />
          </div>
        )}
        <div
          className={cn('absolute top-0', mood === 'asleep' && 'opacity-55')}
          style={{ left: (deskWidth - personWidth) / 2 }}
        >
          <PixelSprite rows={person} palette={palette} scale={SCALE} />
        </div>
        <div className="absolute left-0" style={{ top: personHeight - 4 * SCALE }}>
          <PixelSprite rows={desk} palette={deskPalette} scale={SCALE} />
        </div>
      </div>
    </button>
  )
}

function ControlPanel({
  active,
  waiting,
  agents,
  projects,
}: {
  active: number
  waiting: number
  agents: number
  projects: number
}) {
  const state = waiting > 0 ? 'Aguardando você' : active > 0 ? 'Operando' : 'Em espera'
  const row = 'flex items-baseline justify-between gap-6'
  return (
    <div className="pointer-events-none sticky bottom-4 flex justify-end px-4">
      <div className="office-room pointer-events-auto w-60 p-3 text-[11px] tracking-wider uppercase">
        <div className="mb-2 border-b-2 border-[var(--office-line)] pb-1.5 font-bold">
          Painel de controle
        </div>
        <div className={row}>
          <span className="text-[var(--office-dim)]">Trabalhando</span>
          <span className={cn('font-bold', active > 0 && 'text-[var(--office-orange)]')}>
            {active}
          </span>
        </div>
        <div className={row}>
          <span className="text-[var(--office-dim)]">Agentes</span>
          <span className="font-bold">{agents}</span>
        </div>
        <div className={row}>
          <span className="text-[var(--office-dim)]">Projetos</span>
          <span className="font-bold">{projects}</span>
        </div>
        <div className={row}>
          <span className="text-[var(--office-dim)]">Estado</span>
          <span
            className={cn(
              'font-bold',
              (waiting > 0 || active > 0) && 'text-[var(--office-orange)]',
              waiting > 0 && 'office-blink',
            )}
          >
            {state}
          </span>
        </div>
      </div>
    </div>
  )
}

/** Chat do agente escolhido, ao lado do escritório. */
function AgentChat({
  selection,
  onClose,
}: {
  selection: NonNullable<Selection>
  onClose: () => void
}) {
  const { sessionId, projectId } = selection
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const project = useProjectsStore((s): Project | undefined =>
    s.projects.find((p) => p.id === projectId),
  )
  const agent = useSessionsStore((s) => s.summaries[projectId]?.find((x) => x.id === sessionId))

  useEffect(() => {
    let alive = true
    // Abrir o chat religa o agente se ele estava parado.
    useSessionsStore
      .getState()
      .load(sessionId)
      .then(() => alive && setReady(true))
      .catch((e: unknown) => alive && setError(cleanIpcError(e)))
    return () => {
      alive = false
    }
  }, [sessionId])

  const isMaestro = projectId === MAESTRO_PROJECT

  return (
    <aside className="clawos-slide-in flex w-[min(480px,45%)] shrink-0 flex-col border-l bg-background">
      <header className="flex h-[34px] shrink-0 items-center gap-2 border-b bg-sidebar pr-1 pl-3 text-xs">
        {project && (
          <span className="size-2 shrink-0 rounded-full" style={{ background: project.color }} />
        )}
        <span className="min-w-0 flex-1 truncate">
          <span className="font-medium">
            {agent?.roleName ?? (isMaestro ? 'Maestro' : 'Agente')}
          </span>
          {project && <span className="text-muted-foreground"> · {project.name}</span>}
        </span>
        <button
          type="button"
          className="flex items-center gap-1 rounded px-1.5 py-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          title={isMaestro ? 'Abrir a tela do maestro' : 'Abrir no projeto'}
          onClick={() =>
            isMaestro
              ? useUiStore.getState().setView({ kind: 'maestro' })
              : void openInDock(projectId, sessionId)
          }
        >
          Abrir <ArrowUpRight className="size-3" />
        </button>
        <button
          type="button"
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          title="Fechar"
          onClick={onClose}
        >
          <X className="size-3.5" />
        </button>
      </header>
      <div className="min-h-0 flex-1">
        {error ? (
          <div className="p-4 text-sm text-red-600 dark:text-red-400">{error}</div>
        ) : ready ? (
          <ErrorBoundary label="Este chat encontrou um erro.">
            <ChatPanel sessionId={sessionId} />
          </ErrorBoundary>
        ) : (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Abrindo…
          </div>
        )}
      </div>
    </aside>
  )
}
