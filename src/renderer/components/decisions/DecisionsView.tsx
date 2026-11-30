import { useState } from 'react'
import {
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  CircleAlert,
  Inbox,
  MessageCircleQuestion,
  ShieldCheck,
} from 'lucide-react'
import { needsUser, type Decision } from '@shared/chat'
import { AgentIcon } from '@/components/agents/AgentIcon'
import { PermissionCard } from '@/components/chat/PermissionCard'
import { QuestionCard } from '@/components/chat/QuestionCard'
import { SecretCard } from '@/components/chat/SecretCard'
import { Button } from '@/components/ui/button'
import { cleanIpcError, openInDock } from '@/lib/dock'
import { cn } from '@/lib/utils'
import { useDecisionsStore } from '@/stores/decisions'
import { useProjectsStore } from '@/stores/projects'
import { useUiStore } from '@/stores/ui'

/**
 * Caixa de decisões: tudo que espera você, de todas as conversas de todos os projetos,
 * num lugar só. Cada cartão responde com um clique, sem abrir o chat.
 */
export function DecisionsView() {
  const decisions = useDecisionsStore((s) => s.decisions)
  const waiting = decisions.filter(needsUser)
  const delivered = decisions.filter((d) => !needsUser(d))

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-6 py-8">
        <header className="mb-6">
          <h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight">
            <Inbox className="size-6 text-muted-foreground" />
            Decisões
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {waiting.length === 0
              ? 'Nenhum agente está esperando por você.'
              : `${waiting.length} ${waiting.length === 1 ? 'agente está esperando' : 'pedidos esperando'} por você.`}
          </p>
        </header>

        {decisions.length === 0 && (
          <div className="flex flex-col items-center rounded-2xl border border-dashed px-8 py-14 text-center">
            <CheckCircle2 className="mb-3 size-8 text-emerald-500" />
            <p className="text-sm font-medium">Tudo em dia</p>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">
              Quando um agente precisar de uma aprovação, de uma chave ou de uma resposta sua, o
              pedido aparece aqui, de qualquer projeto.
            </p>
          </div>
        )}

        {waiting.length > 0 && (
          <section className="space-y-3">
            {waiting.map((decision) => (
              <DecisionCard key={decision.id} decision={decision} />
            ))}
          </section>
        )}

        {delivered.length > 0 && (
          <section className="mt-8">
            <h2 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Entregas para revisar
            </h2>
            <div className="space-y-3">
              {delivered.map((decision) => (
                <DecisionCard key={decision.id} decision={decision} />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}

function DecisionCard({ decision }: { decision: Decision }) {
  const project = useProjectsStore((s) => s.projects.find((p) => p.id === decision.projectId))
  const { sessionId, item, report, missedRoutine } = decision
  const setView = useUiStore((s) => s.setView)
  const open = () =>
    missedRoutine ? setView({ kind: 'routines' }) : void openInDock(decision.projectId, sessionId)

  return (
    <article className="rounded-lg border bg-card">
      <header className="flex items-center gap-2 border-b px-3 py-1.5 text-xs">
        {project && (
          <span className="flex max-w-40 shrink-0 items-center gap-1.5 font-medium">
            <span className="size-2 shrink-0 rounded-full" style={{ background: project.color }} />
            <span className="truncate">{project.name}</span>
          </span>
        )}
        {missedRoutine || report?.routine ? (
          <CalendarClock className="size-3.5 shrink-0 text-[#f26b3a]" />
        ) : (
          <AgentIcon agentId={decision.agentId} className="size-4 shrink-0 text-[9px]" />
        )}
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          {report?.routine ? `Rotina: ${report.routine}` : decision.sessionTitle}
        </span>
        {decision.at > 0 && (
          <span className="shrink-0 text-muted-foreground">{ago(decision.at)}</span>
        )}
        <button
          type="button"
          className="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          title={missedRoutine ? 'Abrir as rotinas' : 'Abrir a conversa'}
          onClick={open}
        >
          Abrir <ArrowUpRight className="size-3" />
        </button>
      </header>
      <div className="p-3">
        {item?.kind === 'permission' && (
          <PermissionCard
            item={item}
            onRespond={(optionId) =>
              void window.clawos.invoke('session:permission', sessionId, item.id, optionId)
            }
          />
        )}
        {item?.kind === 'secret' && (
          <SecretCard
            item={item}
            onSubmit={(value, scope) =>
              window.clawos.invoke('session:secret', sessionId, item.id, value, scope)
            }
          />
        )}
        {item?.kind === 'question' && (
          <QuestionCard
            item={item}
            onAnswer={(answer) =>
              window.clawos.invoke('session:answer', sessionId, item.id, answer)
            }
          />
        )}
        {report && <ReportCard decision={decision} />}
        {missedRoutine && <MissedRoutineCard routine={missedRoutine} />}
      </div>
    </article>
  )
}

/** Rotina cujo horário passou com o Clawos fechado: rodar agora ou deixar passar. */
function MissedRoutineCard({ routine }: { routine: NonNullable<Decision['missedRoutine']> }) {
  const [error, setError] = useState<string | null>(null)
  const resolve = async (run: boolean) => {
    setError(null)
    try {
      await window.clawos.invoke('routines:resolveMissed', routine.routineId, run)
    } catch (e) {
      setError(cleanIpcError(e))
    }
  }
  const due = new Date(routine.dueAt)
  const today = new Date().toDateString() === due.toDateString()
  const time = due.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  const day = today
    ? 'hoje'
    : `em ${due.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}`

  return (
    <div>
      <div className="flex items-start gap-2 text-sm">
        <CalendarClock className="mt-0.5 size-4 shrink-0 text-amber-500" />
        <div className="min-w-0 flex-1">
          <div className="font-medium">Rotina não rodou no horário</div>
          <p className="mt-0.5 text-muted-foreground">
            “{routine.title}” deveria ter rodado {day} às {time}, mas o Clawos estava fechado. Quer
            rodar agora?
          </p>
        </div>
      </div>
      <div className="mt-3 ml-6 flex gap-2">
        <Button size="sm" onClick={() => void resolve(true)}>
          Rodar agora
        </Button>
        <Button size="sm" variant="outline" onClick={() => void resolve(false)}>
          Pular
        </Button>
      </div>
      {error && <p className="mt-2 ml-6 text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  )
}

/** Aviso de estado: o agente terminou (entrega), travou ou precisa de algo seu. */
function ReportCard({ decision }: { decision: Decision }) {
  const report = decision.report!
  const [reply, setReply] = useState('')
  const [error, setError] = useState<string | null>(null)
  const done = report.status === 'done'
  const Icon = done
    ? CheckCircle2
    : report.status === 'blocked'
      ? CircleAlert
      : MessageCircleQuestion

  const send = async () => {
    if (!reply.trim()) return
    setError(null)
    try {
      // Responder manda a mensagem para a conversa; o aviso some sozinho.
      await window.clawos.invoke('session:prompt', decision.sessionId, reply.trim(), [])
      setReply('')
    } catch (e) {
      setError(cleanIpcError(e))
    }
  }

  return (
    <div>
      <div className="flex items-start gap-2 text-sm">
        <Icon
          className={cn(
            'mt-0.5 size-4 shrink-0',
            done
              ? 'text-emerald-500'
              : report.status === 'blocked'
                ? 'text-red-500'
                : 'text-sky-600 dark:text-sky-400',
          )}
        />
        <div className="min-w-0 flex-1">
          <div className="font-medium">
            {done
              ? report.routine
                ? 'Rotina concluída'
                : 'Entregue'
              : report.status === 'blocked'
                ? 'Travado'
                : 'Precisa de você'}
          </div>
          <p className="mt-0.5 whitespace-pre-wrap text-muted-foreground select-text">
            {report.question ?? report.summary}
          </p>
          {report.review && (
            <p className="mt-1.5 flex items-start gap-1.5 text-xs select-text">
              <ShieldCheck
                className={cn(
                  'mt-px size-3.5 shrink-0',
                  report.review.startsWith('aprovada') ? 'text-emerald-500' : 'text-amber-500',
                )}
              />
              <span>
                <span className="font-medium">Revisão:</span>{' '}
                <span className="text-muted-foreground">{report.review}</span>
              </span>
            </p>
          )}
          {report.question && report.summary && (
            <p className="mt-1 text-xs whitespace-pre-wrap text-muted-foreground/80 select-text">
              {report.summary}
            </p>
          )}
        </div>
      </div>
      <div className="mt-3 ml-6 flex gap-2">
        <input
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) void send()
          }}
          placeholder={done ? 'Pedir um ajuste…' : 'Responder ao agente…'}
          aria-label="Resposta ao agente"
          className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2.5 text-sm outline-none select-text placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
        />
        {reply.trim() ? (
          <Button size="sm" onClick={() => void send()}>
            Enviar
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            onClick={() => void window.clawos.invoke('decisions:dismiss', decision.sessionId)}
          >
            {done ? (report.routine ? 'Marcar como lido' : 'Marcar como visto') : 'Dispensar'}
          </Button>
        )}
      </div>
      {error && <p className="mt-2 ml-6 text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  )
}

function ago(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60_000)
  if (minutes < 1) return 'agora'
  if (minutes < 60) return `há ${minutes} min`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `há ${hours} h` : `há ${Math.floor(hours / 24)} d`
}
