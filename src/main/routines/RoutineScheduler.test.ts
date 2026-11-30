import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { openDatabase } from '../db'
import { ProjectManager } from '../projects/ProjectManager'
import { RoutineRepo } from './RoutineRepo'
import { RoutineScheduler } from './RoutineScheduler'

const HOUR = 3600_000
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).getTime()

function setup() {
  const db = openDatabase(':memory:')
  const projects = new ProjectManager(db)
  const project = projects.add(mkdtempSync(join(tmpdir(), 'clawos-rotina-')))
  const clock = { now: at(1, 7) }
  const sent: { projectId: string; request: string }[] = []
  let fail = false
  const scheduler = new RoutineScheduler({
    repo: new RoutineRepo(db),
    delegate: async (projectId, request) => {
      if (fail) throw new Error('Gerente indisponível.')
      sent.push({ projectId, request })
    },
    projectName: (id) => (id === project.id ? 'Loja' : null),
    now: () => clock.now,
  })
  const daily = () =>
    scheduler.save({
      projectId: project.id,
      title: 'Erros do dia',
      prompt: 'Verifique os erros.',
      schedule: { kind: 'daily', time: '08:00' },
      enabled: true,
    })
  return { scheduler, clock, sent, project, daily, failing: (v: boolean) => (fail = v) }
}

describe('RoutineScheduler', () => {
  it('entrega o pedido no horário e agenda o dia seguinte', async () => {
    const { scheduler, clock, sent, daily } = setup()
    const routine = daily()
    expect(routine.nextRunAt).toBe(at(1, 8))
    await scheduler.tick()
    expect(sent).toHaveLength(0)
    clock.now = at(1, 8, 0) + 20_000
    await scheduler.tick()
    expect(sent).toHaveLength(1)
    expect(sent[0]!.request).toContain('Rotina agendada "Erros do dia"')
    const after = scheduler.list()[0]!
    expect(after.nextRunAt).toBe(at(2, 8))
    expect(after.lastOutcome).toBe('delivered')
    expect(scheduler.decisions()).toHaveLength(0)
  })

  it('atraso pequeno roda sozinho; atraso grande vira pergunta', async () => {
    const { scheduler, clock, sent, daily } = setup()
    daily()
    // Abriu o Clawos 40 minutos depois: roda direto.
    clock.now = at(1, 8, 40)
    await scheduler.tick()
    expect(sent).toHaveLength(1)
    // Ficou três dias fechado e abriu ao meio-dia: só a última execução é oferecida.
    clock.now = at(4, 12)
    await scheduler.tick()
    expect(sent).toHaveLength(1)
    const [decision] = scheduler.decisions()
    expect(decision!.missedRoutine).toMatchObject({ title: 'Erros do dia', dueAt: at(4, 8) })
    expect(scheduler.list()[0]!.nextRunAt).toBe(at(5, 8))
  })

  it('execução perdida: rodar agora entrega, pular só registra', async () => {
    const { scheduler, clock, sent, daily } = setup()
    const routine = daily()
    clock.now = at(1, 12)
    await scheduler.tick()
    await scheduler.resolveMissed(routine.id, true)
    expect(sent).toHaveLength(1)
    expect(scheduler.decisions()).toHaveLength(0)

    scheduler.delivered(routine.projectId, { status: 'done', summary: 'Nada a fazer.' })
    clock.now = at(2, 12)
    await scheduler.tick()
    await scheduler.resolveMissed(routine.id, false)
    expect(sent).toHaveLength(1)
    expect(scheduler.decisions()).toHaveLength(0)
    expect(scheduler.runs(routine.id).map((r) => r.outcome)).toEqual(['missed', 'done'])
  })

  it('pula quando a execução anterior ainda não terminou e libera depois do relato', async () => {
    const s = setup()
    const routine = s.scheduler.save({
      projectId: s.project.id,
      title: 'De hora em hora',
      prompt: 'Confira a fila.',
      schedule: { kind: 'interval', hours: 1 },
      enabled: true,
    })
    s.clock.now += HOUR
    await s.scheduler.tick()
    s.clock.now += HOUR
    await s.scheduler.tick()
    expect(s.sent).toHaveLength(1)
    expect(s.scheduler.list()[0]!.lastOutcome).toBe('skipped')
    // O relato do gerente fecha a execução e devolve o título, para o aviso em Decisões.
    expect(s.scheduler.delivered(s.project.id, { status: 'done', summary: 'Fila vazia.' })).toBe(
      'De hora em hora',
    )
    expect(
      s.scheduler.delivered(s.project.id, { status: 'done', summary: 'Outro.' }),
    ).toBeUndefined()
    s.clock.now += HOUR
    await s.scheduler.tick()
    expect(s.sent).toHaveLength(2)
    expect(s.scheduler.runs(routine.id)[1]!.note).toBe(
      'A execução anterior ainda não tinha terminado.',
    )
  })

  it('desligada não roda; erro na entrega fica no histórico', async () => {
    const { scheduler, clock, sent, daily, failing } = setup()
    const routine = daily()
    scheduler.save({ ...routine, enabled: false })
    clock.now = at(1, 9)
    await scheduler.tick()
    expect(sent).toHaveLength(0)
    expect(scheduler.list()[0]!.nextRunAt).toBeNull()

    scheduler.save({ ...routine, enabled: true })
    failing(true)
    await scheduler.runNow(routine.id)
    expect(scheduler.runs(routine.id)[0]).toMatchObject({
      outcome: 'error',
      note: 'Gerente indisponível.',
    })
  })

  it('recusa rotina sem pedido ou de projeto inexistente', () => {
    const { scheduler, project } = setup()
    const base = {
      title: 'X',
      prompt: 'Y',
      schedule: { kind: 'daily', time: '08:00' } as const,
      enabled: true,
    }
    expect(() => scheduler.save({ ...base, projectId: 'nada' })).toThrow(/Projeto não encontrado/)
    expect(() => scheduler.save({ ...base, projectId: project.id, prompt: ' ' })).toThrow(/pedido/)
  })
})
