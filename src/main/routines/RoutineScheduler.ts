import { randomUUID } from 'node:crypto'
import type { Decision, StatusReport } from '@shared/chat'
import {
  describeSchedule,
  latestDue,
  nextRun,
  normalizeSchedule,
  ROUTINE_GRACE_MS,
  routineRequest,
  type Routine,
  type RoutineInput,
  type RoutineOutcome,
  type RoutineRun,
} from '@shared/routines'
import type { RoutineRepo } from './RoutineRepo'

export interface RoutineDeps {
  repo: RoutineRepo
  /** Entrega o pedido ao gerente do projeto (a fila do organograma). */
  delegate: (projectId: string, request: string) => Promise<unknown>
  /** O projeto existe e pode receber rotinas? Devolve o nome, ou null. */
  projectName: (projectId: string) => string | null
  /** Avisa as telas que rotinas ou decisões mudaram. */
  changed?: () => void
  now?: () => number
}

/** De quanto em quanto tempo o agendador confere o que venceu. */
export const ROUTINE_TICK_MS = 30_000

/**
 * Agendador das rotinas. A cada conferência entrega ao gerente o que venceu. O que venceu
 * com o Clawos fechado roda sozinho se o atraso for pequeno; se for grande, vira uma
 * pergunta na caixa de decisões (rodar agora ou pular).
 */
export class RoutineScheduler {
  constructor(private readonly deps: RoutineDeps) {}

  /** Execuções entregues esperando o relato do gerente, na ordem, por projeto. */
  private readonly running = new Map<
    string,
    { routineId: string; runId: string; title: string }[]
  >()
  private timer: NodeJS.Timeout | null = null

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  start(): void {
    this.timer ??= setInterval(() => void this.tick(), ROUTINE_TICK_MS)
    void this.tick()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  list(): Routine[] {
    return this.deps.repo.list()
  }

  runs(routineId: string): RoutineRun[] {
    return this.deps.repo.runs(routineId)
  }

  /** Cria ou altera uma rotina. Mudar o horário recalcula a próxima execução. */
  save(input: RoutineInput): Routine {
    const title = input.title.trim()
    const prompt = input.prompt.trim()
    if (!title) throw new Error('Dê um título à rotina.')
    if (!prompt) throw new Error('Escreva o pedido da rotina.')
    if (!this.deps.projectName(input.projectId)) throw new Error('Projeto não encontrado.')
    const schedule = normalizeSchedule(input.schedule)
    const previous = input.id ? this.deps.repo.get(input.id) : null
    const sameSchedule =
      previous?.enabled && JSON.stringify(previous.schedule) === JSON.stringify(schedule)
    const routine: Routine = {
      id: previous?.id ?? randomUUID(),
      projectId: input.projectId,
      title,
      prompt,
      schedule,
      enabled: input.enabled,
      nextRunAt: !input.enabled
        ? null
        : sameSchedule && previous.nextRunAt
          ? previous.nextRunAt
          : nextRun(schedule, this.now()),
      lastRunAt: previous?.lastRunAt ?? null,
      lastOutcome: previous?.lastOutcome ?? null,
      missedDueAt: input.enabled ? (previous?.missedDueAt ?? null) : null,
      createdAt: previous?.createdAt ?? this.now(),
    }
    this.deps.repo.save(routine)
    this.deps.changed?.()
    return routine
  }

  delete(id: string): void {
    this.deps.repo.delete(id)
    for (const queue of this.running.values()) {
      const index = queue.findIndex((r) => r.routineId === id)
      if (index >= 0) queue.splice(index, 1)
    }
    this.deps.changed?.()
  }

  /** Roda agora, fora do horário (não muda a próxima execução). */
  async runNow(id: string): Promise<Routine> {
    const now = this.now()
    await this.run(this.deps.repo.get(id), now)
    this.deps.changed?.()
    return this.deps.repo.get(id)
  }

  /** Resposta do usuário a uma execução perdida: rodar agora ou deixar passar. */
  async resolveMissed(id: string, run: boolean): Promise<void> {
    const routine = this.deps.repo.get(id)
    if (routine.missedDueAt === null) return
    const dueAt = routine.missedDueAt
    this.deps.repo.save({ ...routine, missedDueAt: null })
    if (run) await this.run({ ...routine, missedDueAt: null }, dueAt)
    else this.record({ ...routine, missedDueAt: null }, dueAt, 'missed', 'Você escolheu não rodar.')
    this.deps.changed?.()
  }

  /** Confere o que venceu. Chamado pelo relógio, ao abrir o app e ao acordar do repouso. */
  async tick(): Promise<void> {
    if (this.ticking) return
    this.ticking = true
    try {
      await this.check()
    } finally {
      this.ticking = false
    }
  }

  private ticking = false

  private async check(): Promise<void> {
    const now = this.now()
    let changed = false
    for (const routine of this.deps.repo.list()) {
      if (!routine.enabled || routine.nextRunAt === null || routine.nextRunAt > now) continue
      changed = true
      const dueAt = latestDue(routine.schedule, routine.nextRunAt, now)
      const next = { ...routine, nextRunAt: nextRun(routine.schedule, now) }
      if (now - dueAt <= ROUTINE_GRACE_MS) {
        // Uma execução perdida mais antiga perde o sentido quando a seguinte roda.
        if (routine.missedDueAt !== null)
          this.record(routine, routine.missedDueAt, 'missed', 'Substituída pela execução seguinte.')
        // Grava a próxima execução antes de entregar: a entrega pode demorar (o gerente
        // está iniciando) e a conferência seguinte não pode entregar de novo.
        this.deps.repo.save({ ...next, missedDueAt: null })
        await this.run({ ...next, missedDueAt: null }, dueAt)
      } else {
        this.deps.repo.save({ ...next, missedDueAt: dueAt })
      }
    }
    if (changed) this.deps.changed?.()
  }

  /** Entrega o pedido ao gerente e registra a execução. */
  private async run(routine: Routine, dueAt: number): Promise<void> {
    const queue = this.running.get(routine.projectId) ?? []
    if (queue.some((r) => r.routineId === routine.id)) {
      this.record(routine, dueAt, 'skipped', 'A execução anterior ainda não tinha terminado.')
      return
    }
    try {
      await this.deps.delegate(routine.projectId, routineRequest(routine))
    } catch (error) {
      this.record(routine, dueAt, 'error', error instanceof Error ? error.message : String(error))
      return
    }
    const runId = this.record(routine, dueAt, 'delivered', 'Pedido entregue ao gerente.')
    queue.push({ routineId: routine.id, runId, title: routine.title })
    this.running.set(routine.projectId, queue)
  }

  private record(routine: Routine, dueAt: number, outcome: RoutineOutcome, note: string): string {
    const at = this.now()
    const id = randomUUID()
    this.deps.repo.addRun({ id, routineId: routine.id, dueAt, at, outcome, note })
    this.deps.repo.save({ ...routine, lastRunAt: at, lastOutcome: outcome })
    return id
  }

  /**
   * Entrega final de um projeto. Se havia uma rotina esperando o relato, ele é dela:
   * registra no histórico e devolve o título, para o aviso em Decisões dizer de onde veio.
   */
  delivered(projectId: string, report: StatusReport): string | undefined {
    const queue = this.running.get(projectId)
    const current = queue?.[0]
    if (!current) return undefined
    // "Preciso de você" ainda não é o fim: a rotina continua depois da resposta.
    if (report.status === 'need_user') return current.title
    queue.shift()
    const outcome: RoutineOutcome = report.status === 'done' ? 'done' : 'error'
    this.deps.repo.updateRun(current.runId, outcome, report.summary)
    try {
      this.deps.repo.save({ ...this.deps.repo.get(current.routineId), lastOutcome: outcome })
    } catch {
      // A rotina foi apagada enquanto rodava.
    }
    this.deps.changed?.()
    return current.title
  }

  /** Execuções perdidas esperando o usuário, no formato da caixa de decisões. */
  decisions(): Decision[] {
    return this.deps.repo
      .list()
      .filter((r) => r.enabled && r.missedDueAt !== null)
      .map((r) => ({
        id: `routine:${r.id}`,
        sessionId: '',
        projectId: r.projectId,
        sessionTitle: r.title,
        agentId: 'claude' as const,
        at: r.missedDueAt!,
        missedRoutine: {
          routineId: r.id,
          title: r.title,
          dueAt: r.missedDueAt!,
          schedule: describeSchedule(r.schedule),
        },
      }))
  }
}
