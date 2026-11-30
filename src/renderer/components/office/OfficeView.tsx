import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, Loader2, X } from 'lucide-react'
import type { Project, SessionSummary } from '@shared/types'
import { MAESTRO_PROJECT } from '@shared/org'
import { ChatPanel } from '@/components/chat/ChatPanel'
import { ErrorBoundary } from '@/components/ui/error-boundary'
import { cleanIpcError, openInDock, openManager } from '@/lib/dock'
import { cn } from '@/lib/utils'
import { clockTime, useOrgStore } from '@/stores/org'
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
  const org = useOrgStore((s) => s.state)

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
      <PanZoomCanvas
        fitKey={projects.length + Object.keys(summaries).length}
        overlay={
          <>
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
          </>
        }
      >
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
          <Room
            key={project.id}
            title={project.name}
            color={project.color}
            count={agents.length}
            paused={org.pausedAll || org.pausedProjects.includes(project.id)}
          >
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
      </PanZoomCanvas>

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

const MIN_ZOOM = 0.35
const MAX_ZOOM = 2.5
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))

/**
 * Distância entre os pontos do canvas, em px de tela, para um zoom. A malha tem 24px em
 * 100% e muda de escala em potências de dois, então o passo fica sempre entre 17 e 34px
 * e os pontos continuam alinhados ao desenho.
 */
export function dotStep(zoom: number): number {
  let step = 24 * zoom
  while (step < 17) step *= 2
  while (step >= 34) step /= 2
  return step
}

/** Roda de mouse (passos fixos) em vez de trackpad (rolagem contínua, que move o canvas). */
function isMouseWheel(e: WheelEvent): boolean {
  const raw = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY ?? 0
  return e.deltaMode === 1 || (e.deltaX === 0 && Math.abs(raw) >= 120 && raw % 120 === 0)
}

/**
 * Canvas livre do escritório: arrastar move, a roda do mouse e a pinça do trackpad
 * aproximam em torno do cursor, e rolar com dois dedos move. Sem barras de rolagem.
 * `fitKey` muda quando o conteúdo muda; enquanto o usuário não mexeu, o escritório fica
 * enquadrado sozinho. `overlay` fica fixo por cima (painel de controle, avisos).
 */
function PanZoomCanvas({
  fitKey,
  overlay,
  children,
}: {
  fitKey: number
  overlay: React.ReactNode
  children: React.ReactNode
}) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ x: 0, y: 0, z: 1 })
  const [dragging, setDragging] = useState(false)
  const touched = useRef(false)
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const suppressClick = useRef(false)

  // Largura em que as salas quebram de linha: a da área visível na hora de enquadrar.
  const [wrap, setWrap] = useState(1200)
  const [fitTick, setFitTick] = useState(0)

  /** Reorganiza as salas na largura disponível e volta ao enquadramento inicial. */
  const fit = useCallback(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    touched.current = false
    setWrap(Math.max(560, viewport.clientWidth - 32))
    setFitTick((t) => t + 1)
  }, [])

  // Enquadra ao abrir, ao pedir e quando salas ou agentes mudam (se o usuário não mexeu).
  // Só reduz o zoom se uma sala sozinha for mais larga que a tela; a altura rola livre.
  useLayoutEffect(() => {
    const viewport = viewportRef.current
    const world = worldRef.current
    if (!viewport || !world || touched.current) return
    const z = clampZoom(Math.min(1, (viewport.clientWidth - 32) / world.offsetWidth))
    setView({ z, x: Math.max(16, (viewport.clientWidth - world.offsetWidth * z) / 2), y: 16 })
  }, [fitTick, fitKey, wrap])

  // Primeira medida, com a área já no tamanho real.
  useLayoutEffect(() => fit(), [fit])

  const zoomAround = useCallback((factor: number, px?: number, py?: number) => {
    const viewport = viewportRef.current
    if (!viewport) return
    touched.current = true
    const cx = px ?? viewport.clientWidth / 2
    const cy = py ?? viewport.clientHeight / 2
    setView((v) => {
      const z = clampZoom(v.z * factor)
      const ratio = z / v.z
      // Mantém sob o cursor o mesmo ponto do escritório.
      return { z, x: cx - (cx - v.x) * ratio, y: cy - (cy - v.y) * ratio }
    })
  }, [])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    // Listener nativo e não passivo: precisa impedir a rolagem/zoom padrão da página.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = viewport.getBoundingClientRect()
      if (e.ctrlKey || e.metaKey || isMouseWheel(e)) {
        const speed = e.ctrlKey ? 0.012 : 0.0018
        zoomAround(Math.exp(-e.deltaY * speed), e.clientX - rect.left, e.clientY - rect.top)
      } else {
        touched.current = true
        setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }))
      }
    }
    viewport.addEventListener('wheel', onWheel, { passive: false })
    return () => viewport.removeEventListener('wheel', onWheel)
  }, [zoomAround])

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return
    drag.current = { x: e.clientX, y: e.clientY, moved: false }
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const current = drag.current
    if (!current) return
    const dx = e.clientX - current.x
    const dy = e.clientY - current.y
    // Só vira arraste depois de alguns pixels: um clique num agente continua sendo clique.
    if (!current.moved && Math.hypot(dx, dy) < 4) return
    if (!current.moved) {
      current.moved = true
      touched.current = true
      setDragging(true)
      e.currentTarget.setPointerCapture(e.pointerId)
    }
    current.x = e.clientX
    current.y = e.clientY
    setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }))
  }
  const onPointerUp = (e: React.PointerEvent) => {
    const current = drag.current
    drag.current = null
    if (!current?.moved) return
    setDragging(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId)
    // O clique que fecha um arraste não abre o agente que estava embaixo do cursor.
    suppressClick.current = true
    setTimeout(() => (suppressClick.current = false), 0)
  }
  const onClickCapture = (e: React.MouseEvent) => {
    if (!suppressClick.current) return
    e.stopPropagation()
    e.preventDefault()
  }
  const plate = 'office-plate hover:brightness-125'

  return (
    <div
      ref={viewportRef}
      className={cn(
        'clawos-office relative min-w-0 flex-1 touch-none overflow-hidden select-none',
        dragging ? 'cursor-grabbing' : 'cursor-grab',
      )}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClickCapture={onClickCapture}
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget) fit()
      }}
      // O pontilhado acompanha o movimento; no zoom, a malha dobra ou divide o passo para
      // os pontos ficarem sempre a uma distância parecida na tela (nem colados, nem ralos).
      style={{
        backgroundPosition: `${view.x}px ${view.y}px, 0 0`,
        backgroundSize: `${dotStep(view.z)}px ${dotStep(view.z)}px, auto`,
      }}
    >
      <div
        ref={worldRef}
        className="absolute top-0 left-0 flex w-max origin-top-left flex-wrap content-start items-start gap-x-8 gap-y-10 p-8"
        style={{
          maxWidth: wrap,
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})`,
        }}
      >
        {children}
      </div>

      <div
        className="absolute bottom-4 left-4 flex cursor-default items-center gap-1"
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <button type="button" className={plate} title="Afastar" onClick={() => zoomAround(0.8)}>
          −
        </button>
        <button
          type="button"
          className={cn(plate, 'w-14 justify-center')}
          title="Voltar a 100%"
          onClick={() => zoomAround(1 / view.z)}
        >
          {Math.round(view.z * 100)}%
        </button>
        <button type="button" className={plate} title="Aproximar" onClick={() => zoomAround(1.25)}>
          +
        </button>
        <button
          type="button"
          className={plate}
          title="Enquadrar o escritório inteiro (ou duplo clique no fundo)"
          onClick={fit}
        >
          Enquadrar
        </button>
      </div>
      {overlay}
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
  paused = false,
  children,
}: {
  title: string
  color?: string
  count?: number
  maestro?: boolean
  paused?: boolean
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
        {paused && <span className="text-[var(--office-orange)]">· pausado</span>}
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
      className="office-station flex cursor-pointer flex-col items-center select-none"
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
  const org = useOrgStore((s) => s.state)
  const resumeLimit = useOrgStore((s) => s.resumeLimit)
  const state =
    org.limitUntil !== null
      ? `Limite · ${clockTime(org.limitUntil)}`
      : org.pausedAll
        ? 'Pausado'
        : waiting > 0
          ? 'Aguardando você'
          : active > 0
            ? 'Operando'
            : 'Em espera'
  const row = 'flex items-baseline justify-between gap-6'
  return (
    <div
      className="absolute right-4 bottom-4 cursor-default"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="office-room w-60 p-3 text-[11px] tracking-wider uppercase">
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
              (waiting > 0 || active > 0 || org.limitUntil !== null || org.pausedAll) &&
                'text-[var(--office-orange)]',
              waiting > 0 && org.limitUntil === null && 'office-blink',
            )}
          >
            {state}
          </span>
        </div>
        {org.limitUntil !== null && (
          <button
            type="button"
            className="office-plate mt-2 w-full justify-center hover:brightness-125"
            title="O limite da assinatura foi atingido; o time retoma sozinho no horário indicado"
            onClick={() => void resumeLimit()}
          >
            Retomar agora
          </button>
        )}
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
