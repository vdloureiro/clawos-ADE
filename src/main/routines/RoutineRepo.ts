import type Database from 'better-sqlite3'
import type { Routine, RoutineOutcome, RoutineRun, RoutineSchedule } from '@shared/routines'

interface RoutineRow {
  id: string
  project_id: string
  title: string
  prompt: string
  schedule: string
  enabled: number
  next_run_at: number | null
  last_run_at: number | null
  last_outcome: string | null
  missed_due_at: number | null
  created_at: number
}

interface RunRow {
  id: string
  routine_id: string
  due_at: number
  at: number
  outcome: string
  note: string
}

/** Quantas execuções ficam no histórico de cada rotina. */
const KEEP_RUNS = 100

/** Persistência das rotinas agendadas e do histórico de execuções. */
export class RoutineRepo {
  constructor(private readonly db: Database.Database) {}

  list(): Routine[] {
    const rows = this.db.prepare('SELECT * FROM routines ORDER BY created_at').all() as RoutineRow[]
    return rows.map(toRoutine)
  }

  get(id: string): Routine {
    const row = this.db.prepare('SELECT * FROM routines WHERE id = ?').get(id) as
      RoutineRow | undefined
    if (!row) throw new Error('Rotina não encontrada.')
    return toRoutine(row)
  }

  save(routine: Routine): void {
    this.db
      .prepare(
        `INSERT INTO routines (id, project_id, title, prompt, schedule, enabled, next_run_at,
                               last_run_at, last_outcome, missed_due_at, created_at)
         VALUES (@id, @projectId, @title, @prompt, @schedule, @enabled, @nextRunAt,
                 @lastRunAt, @lastOutcome, @missedDueAt, @createdAt)
         ON CONFLICT(id) DO UPDATE SET
           project_id = excluded.project_id, title = excluded.title, prompt = excluded.prompt,
           schedule = excluded.schedule, enabled = excluded.enabled,
           next_run_at = excluded.next_run_at, last_run_at = excluded.last_run_at,
           last_outcome = excluded.last_outcome, missed_due_at = excluded.missed_due_at`,
      )
      .run({
        ...routine,
        schedule: JSON.stringify(routine.schedule),
        enabled: routine.enabled ? 1 : 0,
      })
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM routines WHERE id = ?').run(id)
  }

  addRun(run: RoutineRun): void {
    this.db
      .prepare(
        `INSERT INTO routine_runs (id, routine_id, due_at, at, outcome, note)
         VALUES (@id, @routineId, @dueAt, @at, @outcome, @note)`,
      )
      .run(run)
    this.db
      .prepare(
        `DELETE FROM routine_runs WHERE routine_id = ? AND id NOT IN
           (SELECT id FROM routine_runs WHERE routine_id = ? ORDER BY at DESC LIMIT ?)`,
      )
      .run(run.routineId, run.routineId, KEEP_RUNS)
  }

  updateRun(id: string, outcome: RoutineOutcome, note: string): void {
    this.db
      .prepare('UPDATE routine_runs SET outcome = ?, note = ? WHERE id = ?')
      .run(outcome, note, id)
  }

  runs(routineId: string, limit = 30): RoutineRun[] {
    const rows = this.db
      .prepare('SELECT * FROM routine_runs WHERE routine_id = ? ORDER BY at DESC LIMIT ?')
      .all(routineId, limit) as RunRow[]
    return rows.map((row) => ({
      id: row.id,
      routineId: row.routine_id,
      dueAt: row.due_at,
      at: row.at,
      outcome: row.outcome as RoutineOutcome,
      note: row.note,
    }))
  }
}

function toRoutine(row: RoutineRow): Routine {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    prompt: row.prompt,
    schedule: JSON.parse(row.schedule) as RoutineSchedule,
    enabled: row.enabled === 1,
    nextRunAt: row.next_run_at,
    lastRunAt: row.last_run_at,
    lastOutcome: row.last_outcome as RoutineOutcome | null,
    missedDueAt: row.missed_due_at,
    createdAt: row.created_at,
  }
}
