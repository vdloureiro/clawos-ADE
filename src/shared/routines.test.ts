import { describe, expect, it } from 'vitest'
import {
  describeSchedule,
  nextRun,
  normalizeSchedule,
  parseDays,
  parseTime,
  routineRequest,
  runsPerDay,
  type RoutineSchedule,
} from './routines'

/** Instante na hora local (as rotinas seguem o relógio do computador). */
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).getTime()
// 1 de dezembro de 2026 é uma terça-feira.

describe('nextRun', () => {
  it('diária: hoje se o horário ainda não passou, amanhã se já passou', () => {
    const daily = { kind: 'daily', time: '08:00' } as const
    expect(nextRun(daily, at(1, 7, 30))).toBe(at(2, 8) - 24 * 3600_000)
    expect(nextRun(daily, at(1, 8, 0))).toBe(at(2, 8))
    expect(nextRun(daily, at(1, 23, 59))).toBe(at(2, 8))
    // Virada de mês e de ano.
    expect(nextRun(daily, at(31, 9))).toBe(new Date(2027, 0, 1, 8).getTime())
  })

  it('semanal: pula para o próximo dia escolhido', () => {
    const weekdays: RoutineSchedule = { kind: 'weekly', time: '09:00', days: [1, 2, 3, 4, 5] }
    // Sexta (dia 4) depois das 9h → segunda (dia 7).
    expect(nextRun(weekdays, at(4, 10))).toBe(at(7, 9))
    // Sábado → segunda.
    expect(nextRun(weekdays, at(5, 8))).toBe(at(7, 9))
    const monday: RoutineSchedule = { kind: 'weekly', time: '09:00', days: [1] }
    // Segunda exatamente às 9h → a segunda seguinte.
    expect(nextRun(monday, at(7, 9))).toBe(at(14, 9))
  })

  it('intervalo: conta a partir da última execução', () => {
    expect(nextRun({ kind: 'interval', hours: 6 }, at(1, 8))).toBe(at(1, 14))
  })
})

describe('agendamento', () => {
  it('normaliza e recusa o que não faz sentido', () => {
    expect(normalizeSchedule({ kind: 'daily', time: '8:05' })).toEqual({
      kind: 'daily',
      time: '08:05',
    })
    expect(normalizeSchedule({ kind: 'weekly', time: '9:00', days: [5, 1, 1] })).toEqual({
      kind: 'weekly',
      time: '09:00',
      days: [1, 5],
    })
    // Todos os dias da semana é o mesmo que diária.
    expect(
      normalizeSchedule({ kind: 'weekly', time: '09:00', days: [0, 1, 2, 3, 4, 5, 6] }),
    ).toEqual({
      kind: 'daily',
      time: '09:00',
    })
    expect(() => normalizeSchedule({ kind: 'daily', time: '25:00' })).toThrow(/Horário inválido/)
    expect(() => normalizeSchedule({ kind: 'weekly', time: '09:00', days: [] })).toThrow(
      /dia da semana/,
    )
    expect(() => normalizeSchedule({ kind: 'interval', hours: 0 })).toThrow(/intervalo/)
    expect(parseTime('23:59')).toEqual({ hour: 23, minute: 59 })
  })

  it('descreve o horário em português e estima o consumo', () => {
    expect(describeSchedule({ kind: 'daily', time: '08:00' })).toBe('Todo dia às 08:00')
    expect(describeSchedule({ kind: 'weekly', time: '09:00', days: [1, 2, 3, 4, 5] })).toBe(
      'Seg a sex às 09:00',
    )
    expect(describeSchedule({ kind: 'weekly', time: '14:30', days: [1, 3] })).toBe(
      'Seg, qua às 14:30',
    )
    expect(describeSchedule({ kind: 'interval', hours: 6 })).toBe('A cada 6 horas')
    expect(runsPerDay({ kind: 'interval', hours: 6 })).toBe(4)
    expect(runsPerDay({ kind: 'weekly', time: '09:00', days: [1] })).toBeCloseTo(1 / 7)
  })

  it('entende dias da semana por extenso', () => {
    expect(parseDays(['Seg', 'quarta', 'SÁBADO', 'dom'])).toEqual([1, 3, 6, 0])
    expect(() => parseDays(['amanhã'])).toThrow(/não reconhecido/)
  })

  it('o pedido que chega ao gerente pede um relato curto', () => {
    const text = routineRequest({
      title: 'Erros do PostHog',
      prompt: 'Verifique os erros das últimas 24 horas.',
      schedule: { kind: 'daily', time: '08:00' },
    })
    expect(text).toContain('Rotina agendada "Erros do PostHog" (todo dia às 08:00)')
    expect(text).toContain('Verifique os erros das últimas 24 horas.')
    expect(text).toContain('report_status')
  })
})
