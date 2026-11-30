import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Crown, Loader2, UserRound, Users } from 'lucide-react'
import type { Project, SessionSummary } from '@shared/types'
import { ChatPanel } from '@/components/chat/ChatPanel'
import { Button } from '@/components/ui/button'
import { ErrorBoundary } from '@/components/ui/error-boundary'
import { cleanIpcError, openInDock, openManager } from '@/lib/dock'
import { cn } from '@/lib/utils'
import { useProjectsStore } from '@/stores/projects'
import { useSessionsStore } from '@/stores/sessions'
import { useUiStore } from '@/stores/ui'

const DOT: Record<string, string> = {
  starting: 'bg-muted-foreground animate-pulse',
  ready: 'bg-emerald-500',
  working: 'bg-blue-500 animate-pulse',
  awaiting_permission: 'bg-amber-500',
  error: 'bg-red-500',
}

const STATE: Record<string, string> = {
  starting: 'chegando',
  ready: 'livre',
  working: 'trabalhando',
  awaiting_permission: 'esperando você',
  error: 'com erro',
}

const isTeam = (s: SessionSummary) => s.role === 'manager' || s.role === 'agent'
const busy = (s: SessionSummary) =>
  s.live && (s.status === 'working' || s.status === 'awaiting_permission')

/**
 * Tela do maestro: de um lado, a conversa com ele (onde você pede); do outro, o quadro
 * da empresa — cada projeto com o gerente e os agentes de função, e o que cada um está
 * fazendo agora. O maestro só despacha, então fica livre para o próximo pedido.
 */
export function MaestroView() {
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    window.clawos
      .invoke('org:maestro')
      .then(async (maestro) => {
        await useSessionsStore.getState().load(maestro.id)
        if (alive) setSessionId(maestro.id)
      })
      .catch((e: unknown) => alive && setError(cleanIpcError(e)))
    return () => {
      alive = false
    }
  }, [])

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        {error ? (
          <div className="flex h-full items-center justify-center p-6 text-sm text-red-600 dark:text-red-400">
            {error}
          </div>
        ) : sessionId ? (
          <ErrorBoundary label="A conversa com o maestro encontrou um erro.">
            <ChatPanel sessionId={sessionId} />
          </ErrorBoundary>
        ) : (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Chamando o maestro…
          </div>
        )}
      </div>
      <TeamBoard />
    </div>
  )
}

/** Quadro da empresa: projetos com agentes ativos primeiro; os demais, recolhidos abaixo. */
function TeamBoard() {
  const projects = useProjectsStore((s) => s.projects)
  const summaries = useSessionsStore((s) => s.summaries)
  const teams = useMemo(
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
  const withTeam = teams
    .filter((t) => t.agents.length > 0)
    .sort((a, b) => b.agents.filter(busy).length - a.agents.filter(busy).length)
  const empty = teams.filter((t) => t.agents.length === 0)
  const all = withTeam.flatMap((t) => t.agents)
  const working = all.filter((a) => a.live && a.status === 'working').length
  const waiting = all.filter((a) => a.live && a.status === 'awaiting_permission').length

  return (
    <aside className="hidden w-[340px] shrink-0 flex-col border-l bg-sidebar/60 lg:flex">
      <header className="shrink-0 border-b px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Users className="size-4 text-muted-foreground" /> Equipe
        </div>
        <div className="mt-2 grid grid-cols-3 gap-2 text-center">
          <Stat
            value={working}
            label="trabalhando"
            tone={working > 0 ? 'text-blue-500' : undefined}
          />
          <Stat
            value={waiting}
            label="esperando você"
            tone={waiting > 0 ? 'text-amber-500' : undefined}
          />
          <Stat value={withTeam.length} label={withTeam.length === 1 ? 'projeto' : 'projetos'} />
        </div>
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {withTeam.length === 0 && (
          <p className="rounded-lg border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">
            Nenhum agente trabalhando ainda. Peça algo ao maestro e ele chama o gerente do projeto
            certo.
          </p>
        )}
        {withTeam.map(({ project, agents }) => (
          <ProjectTeam key={project.id} project={project} agents={agents} />
        ))}
        {empty.length > 0 && (
          <div>
            <div className="mb-1.5 px-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              Sem equipe ainda
            </div>
            <div className="flex flex-wrap gap-1.5">
              {empty.map(({ project }) => (
                <button
                  key={project.id}
                  type="button"
                  onClick={() => void openManager(project.id)}
                  title="Chamar o gerente deste projeto"
                  className="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <span className="size-2 rounded-full" style={{ background: project.color }} />
                  {project.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  )
}

function Stat({ value, label, tone }: { value: number; label: string; tone?: string }) {
  return (
    <div className="rounded-md border bg-card px-1 py-1.5">
      <div className={cn('text-lg leading-none font-semibold tabular-nums', tone)}>{value}</div>
      <div className="mt-1 text-[10px] leading-tight text-muted-foreground">{label}</div>
    </div>
  )
}

function ProjectTeam({ project, agents }: { project: Project; agents: SessionSummary[] }) {
  return (
    <section className="overflow-hidden rounded-lg border bg-card">
      <header className="flex items-center gap-2 border-b px-3 py-1.5">
        <span className="size-2.5 shrink-0 rounded-full" style={{ background: project.color }} />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{project.name}</span>
        <Button
          size="sm"
          variant="ghost"
          className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground"
          title="Abrir o projeto"
          onClick={() => {
            useProjectsStore.getState().select(project.id)
            useUiStore.getState().setView({ kind: 'chat' })
          }}
        >
          Abrir <ArrowUpRight className="size-3" />
        </Button>
      </header>
      <ul className="divide-y">
        {agents.map((agent) => (
          <li key={agent.id}>
            <button
              type="button"
              onClick={() => void openInDock(project.id, agent.id)}
              title="Ver o que este agente está fazendo e falar com ele"
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent/60"
            >
              {agent.role === 'manager' ? (
                <Crown className="size-3.5 shrink-0 text-amber-500" />
              ) : (
                <UserRound className="size-3.5 shrink-0 text-muted-foreground" />
              )}
              <span className="min-w-0 flex-1 truncate">{agent.roleName ?? agent.title}</span>
              <span
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  agent.live ? DOT[agent.status] : 'bg-muted-foreground/30',
                )}
              />
              <span className="w-24 shrink-0 text-right text-[11px] text-muted-foreground">
                {agent.live ? (STATE[agent.status] ?? agent.status) : 'parado'}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
