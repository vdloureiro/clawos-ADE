/**
 * Rotinas agendadas: um pedido que o Clawos entrega sozinho ao gerente de um projeto num
 * horário recorrente (ex.: "todo dia às 8h, verifique os erros no PostHog").
 */

/** Quando a rotina roda. Os horários são na hora local do computador. */
export type RoutineSchedule =
  | { kind: 'daily'; time: string }
  /** Dias da semana: 0 = domingo … 6 = sábado. */
  | { kind: 'weekly'; time: string; days: number[] }
  | { kind: 'interval'; hours: number }

/** O que aconteceu numa execução. */
export type RoutineOutcome =
  /** O pedido foi entregue ao gerente do projeto (em andamento). */
  | 'delivered'
  /** O gerente concluiu e relatou. */
  | 'done'
  /** Pulada: o gerente ainda estava ocupado com outro trabalho. */
  | 'skipped'
  /** O horário passou com o Clawos fechado e o usuário escolheu não rodar. */
  | 'missed'
  | 'error'

export interface Routine {
  id: string
  projectId: string
  title: string
  /** O pedido, como seria escrito para o gerente. */
  prompt: string
  schedule: RoutineSchedule
  enabled: boolean
  /** Próxima execução (ms), ou null se desligada. */
  nextRunAt: number | null
  lastRunAt: number | null
  lastOutcome: RoutineOutcome | null
  /** Horário de uma execução perdida esperando o usuário decidir (rodar ou pular). */
  missedDueAt: number | null
  createdAt: number
}

export interface RoutineRun {
  id: string
  routineId: string
  /** Quando deveria ter rodado. */
  dueAt: number
  /** Quando foi resolvida (rodou, foi pulada ou perdida). */
  at: number
  outcome: RoutineOutcome
  note: string
}

/** Como cada resultado aparece na tela. */
export const OUTCOME_LABEL: Record<RoutineOutcome, string> = {
  delivered: 'Em andamento',
  done: 'Concluída',
  skipped: 'Pulada',
  missed: 'Perdida',
  error: 'Com erro',
}

/**
 * A execução mais recente que já venceu, a partir da primeira vencida. Com o computador
 * desligado por dias, só a última interessa: as anteriores ficaram para trás.
 */
export function latestDue(schedule: RoutineSchedule, firstDue: number, now: number): number {
  if (schedule.kind === 'interval') {
    const step = schedule.hours * 60 * 60_000
    return firstDue + Math.floor((now - firstDue) / step) * step
  }
  let due = firstDue
  for (;;) {
    const next = nextRun(schedule, due)
    if (next > now) return due
    due = next
  }
}

export interface RoutineInput {
  id?: string
  projectId: string
  title: string
  prompt: string
  schedule: RoutineSchedule
  enabled: boolean
}

/** Atraso máximo para a rotina rodar sozinha ao abrir o Clawos; acima disso, pergunta. */
export const ROUTINE_GRACE_MS = 60 * 60_000

const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/

/** "8:00" ou "08:00" → horas e minutos; lança erro se não for um horário. */
export function parseTime(time: string): { hour: number; minute: number } {
  const match = TIME.exec(time.trim())
  if (!match) throw new Error(`Horário inválido: "${time}". Use HH:MM, de 00:00 a 23:59.`)
  return { hour: Number(match[1]), minute: Number(match[2]) }
}

/** Confere e normaliza um agendamento vindo da tela ou do maestro. */
export function normalizeSchedule(schedule: RoutineSchedule): RoutineSchedule {
  if (schedule.kind === 'interval') {
    const hours = Math.round(schedule.hours)
    if (!(hours >= 1 && hours <= 24 * 7))
      throw new Error('O intervalo precisa ser de 1 hora a 7 dias (168 horas).')
    return { kind: 'interval', hours }
  }
  const { hour, minute } = parseTime(schedule.time)
  const time = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
  if (schedule.kind === 'daily') return { kind: 'daily', time }
  const days = [...new Set(schedule.days.map(Number))].filter((d) => d >= 0 && d <= 6).sort()
  if (days.length === 0) throw new Error('Escolha pelo menos um dia da semana.')
  return days.length === 7 ? { kind: 'daily', time } : { kind: 'weekly', time, days }
}

/**
 * Próxima execução estritamente depois de `after`. Usa a hora local: "todo dia às 8h"
 * continua às 8h na virada do horário de verão.
 */
export function nextRun(schedule: RoutineSchedule, after: number): number {
  if (schedule.kind === 'interval') return after + schedule.hours * 60 * 60_000
  const { hour, minute } = parseTime(schedule.time)
  const days = schedule.kind === 'weekly' ? schedule.days : [0, 1, 2, 3, 4, 5, 6]
  const date = new Date(after)
  // No máximo uma semana à frente: algum dia da lista sempre cai nesse intervalo.
  for (let offset = 0; offset <= 7; offset++) {
    const candidate = new Date(
      date.getFullYear(),
      date.getMonth(),
      date.getDate() + offset,
      hour,
      minute,
      0,
      0,
    )
    if (candidate.getTime() > after && days.includes(candidate.getDay())) return candidate.getTime()
  }
  throw new Error('Agendamento sem nenhum dia válido.')
}

const DAY_NAMES = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']
const WEEKDAYS = [1, 2, 3, 4, 5]

/** "Todo dia às 08:00", "Seg a sex às 09:00", "Seg, qua às 14:30", "A cada 6 horas". */
export function describeSchedule(schedule: RoutineSchedule): string {
  if (schedule.kind === 'interval')
    return schedule.hours === 1 ? 'A cada hora' : `A cada ${schedule.hours} horas`
  if (schedule.kind === 'daily') return `Todo dia às ${schedule.time}`
  const same = (list: number[]) =>
    list.length === schedule.days.length && list.every((d) => schedule.days.includes(d))
  if (same(WEEKDAYS)) return `Seg a sex às ${schedule.time}`
  if (same([0, 6])) return `Fins de semana às ${schedule.time}`
  const names = schedule.days.map((d) => DAY_NAMES[d]!).join(', ')
  return `${names.charAt(0).toUpperCase()}${names.slice(1)} às ${schedule.time}`
}

/** Quantas vezes por dia, em média, a rotina roda (para somar o consumo). */
export function runsPerDay(schedule: RoutineSchedule): number {
  if (schedule.kind === 'interval') return 24 / schedule.hours
  return schedule.kind === 'daily' ? 1 : schedule.days.length / 7
}

/** Dias da semana a partir de nomes em português ("seg", "segunda", "sábado"). */
export function parseDays(names: string[]): number[] {
  const KEYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab']
  return names.map((name) => {
    const clean = name.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').slice(0, 3)
    const index = KEYS.indexOf(clean)
    if (index < 0) throw new Error(`Dia da semana não reconhecido: "${name}".`)
    return index
  })
}

/** O pedido como chega ao gerente: o texto da rotina mais como informar o resultado. */
export function routineRequest(routine: Pick<Routine, 'title' | 'prompt' | 'schedule'>): string {
  return [
    `Rotina agendada "${routine.title}" (${describeSchedule(routine.schedule).toLowerCase()}). Ninguém está acompanhando agora.`,
    routine.prompt.trim(),
    'Ao terminar, chame `report_status` com `done` e um relato curto do que você verificou e do que fez. Se não havia nada a fazer, diga isso em uma linha.',
  ].join('\n\n')
}
