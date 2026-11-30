import { useState } from 'react'
import { ShieldCheck, Zap } from 'lucide-react'
import {
  AUTONOMY_LEVELS,
  DEFAULT_MAX_CONTINUATIONS,
  DONE_PRESETS,
  LEVEL_LABEL,
  reviewEnabled,
  type AutonomyConfig,
} from '@shared/autonomy'
import type { ProjectConfig } from '@shared/project'
import { Label } from '@/components/ui/input'
import { cn } from '@/lib/utils'

const lines = (text: string): string[] => text.split('\n').map((l) => l.trimEnd())
const clean = (list: string[]): string[] | undefined => {
  const kept = list.map((l) => l.trim()).filter(Boolean)
  return kept.length > 0 ? kept : undefined
}

/**
 * Política de autonomia do projeto: quanto o agente faz sozinho, o que conta como
 * "pronto" e o que sempre passa por você. Fica no project.yaml (`autonomy`).
 */
export function AutonomyTab({
  draft,
  setDraft,
}: {
  draft: ProjectConfig
  setDraft: React.Dispatch<React.SetStateAction<ProjectConfig>>
}) {
  const autonomy: AutonomyConfig = draft.autonomy ?? {}
  const update = (patch: Partial<AutonomyConfig>) =>
    setDraft((c) => {
      const next = { ...c.autonomy, ...patch }
      // Chaves vazias saem do arquivo, para o YAML ficar limpo.
      for (const key of Object.keys(next) as (keyof AutonomyConfig)[])
        if (next[key] === undefined) delete next[key]
      return { ...c, autonomy: Object.keys(next).length > 0 ? next : undefined }
    })

  const done = autonomy.done ?? []
  const presets: readonly string[] = DONE_PRESETS
  const custom = done.filter((d) => !presets.includes(d))
  const autonomous = autonomy.level === 'limited' || autonomy.level === 'free'
  const reviewing = reviewEnabled(autonomy)

  return (
    <div className="max-w-xl space-y-6">
      <section className="space-y-2">
        <div>
          <Label>Quanto o agente faz sozinho</Label>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Vale para as conversas novas deste projeto. A barra do chat ainda permite trocar o modo
            numa conversa específica.
          </p>
        </div>
        <div className="space-y-1.5" role="radiogroup" aria-label="Nível de autonomia">
          {AUTONOMY_LEVELS.map((level) => {
            const selected = autonomy.level === level
            const Icon = level === 'supervised' ? ShieldCheck : Zap
            return (
              <button
                key={level}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => update({ level })}
                className={cn(
                  'flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors',
                  selected ? 'border-foreground/40 bg-accent' : 'hover:bg-accent/50',
                )}
              >
                <Icon
                  className={cn(
                    'mt-0.5 size-4 shrink-0',
                    level === 'free'
                      ? 'text-amber-500'
                      : level === 'limited'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-muted-foreground',
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">
                    {LEVEL_LABEL[level].name}
                    {level === 'limited' && (
                      <span className="ml-2 text-[11px] font-normal text-muted-foreground">
                        recomendado
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {LEVEL_LABEL[level].description}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
        {autonomy.level === undefined && (
          <p className="text-[11px] text-muted-foreground">
            Nenhum nível escolhido: o projeto segue a "Permissão padrão" da aba Geral, como antes.
          </p>
        )}
      </section>

      <section className="space-y-2">
        <div>
          <Label>Definição de pronto</Label>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            O que precisa ser verdade para uma tarefa estar entregue. O agente confere cada item
            antes de dizer que terminou, em vez de parar para perguntar se pode seguir.
          </p>
        </div>
        <div className="space-y-1">
          {DONE_PRESETS.map((preset) => (
            <label key={preset} className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={done.includes(preset)}
                onChange={(e) =>
                  update({
                    done: clean(
                      e.target.checked ? [...done, preset] : done.filter((d) => d !== preset),
                    ),
                  })
                }
              />
              {preset}
            </label>
          ))}
        </div>
        <LinesField
          initial={custom}
          onChange={(list) =>
            update({ done: clean([...done.filter((d) => presets.includes(d)), ...list]) })
          }
          placeholder={
            'Outros critérios, um por linha\nEx.: A página abre no celular sem quebrar o layout'
          }
        />
      </section>

      <section className="space-y-2">
        <div>
          <Label>Sempre pedir aprovação</Label>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            No modo autônomo, o Clawos já para sozinho em: <b>pagamentos novos</b> (contratar, subir
            de plano, comprar), <b>exclusões sem volta</b> (dados, pastas, push forçado) e{' '}
            <b>comandos que exporiam chaves</b>. Acrescente aqui o que mais deve passar por você.
          </p>
        </div>
        <LinesField
          mono
          initial={autonomy.alwaysAsk ?? []}
          onChange={(list) => update({ alwaysAsk: clean(list) })}
          placeholder={
            'Um trecho por linha: se ele aparecer num comando, o Clawos pergunta\nEx.: deploy:prod'
          }
        />
      </section>

      <section className="space-y-2">
        <div>
          <Label>Revisão antes da entrega</Label>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Quando o gerente diz que terminou, um agente Revisor confere a entrega contra a
            definição de pronto (vê o que mudou, roda os testes) antes de ela chegar em você. Se
            faltar algo, devolve para correção, até 2 vezes; depois disso a decisão é sua.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <div
            className="flex rounded-md border p-0.5 text-xs"
            role="radiogroup"
            aria-label="Revisão"
          >
            {(
              [
                [true, 'Ligada'],
                [false, 'Desligada'],
              ] as [boolean, string][]
            ).map(([value, label]) => (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={reviewing === value}
                onClick={() =>
                  // Guarda só quando difere do padrão do nível, para o YAML ficar limpo.
                  update({
                    review: value === reviewEnabled({ level: autonomy.level }) ? undefined : value,
                  })
                }
                className={cn(
                  'rounded px-2.5 py-1',
                  reviewing === value ? 'bg-accent font-medium' : 'text-muted-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <select
            aria-label="Quem revisa"
            disabled={!reviewing}
            className="h-8 rounded-md border bg-background px-2 text-xs disabled:opacity-50"
            value={autonomy.reviewer ?? ''}
            onChange={(e) =>
              update({ reviewer: (e.target.value || undefined) as AutonomyConfig['reviewer'] })
            }
          >
            <option value="">Mesmo agente do gerente, numa conversa nova</option>
            <option value="claude">Sempre o Claude</option>
            <option value="codex">Sempre o Codex (outro modelo revisando)</option>
          </select>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Só entregas com trabalho feito são revisadas; uma resposta a uma pergunta vai direto. A
          revisão consome o limite da assinatura como qualquer agente.
        </p>
      </section>

      <section className={cn('space-y-1.5', !autonomous && 'opacity-50')}>
        <Label htmlFor="autonomy-continuations">Continuar sozinho</Label>
        <div className="flex items-center gap-2 text-sm">
          <select
            id="autonomy-continuations"
            disabled={!autonomous}
            className="h-8 rounded-md border bg-background px-2 text-sm"
            value={autonomy.maxContinuations ?? DEFAULT_MAX_CONTINUATIONS}
            onChange={(e) => {
              const value = Number(e.target.value)
              update({ maxContinuations: value === DEFAULT_MAX_CONTINUATIONS ? undefined : value })
            }}
          >
            {[0, 1, 2, 3, 5, 10].map((n) => (
              <option key={n} value={n}>
                {n === 0 ? 'Desligado' : `Até ${n} ${n === 1 ? 'vez' : 'vezes'}`}
              </option>
            ))}
          </select>
          <span className="text-xs text-muted-foreground">por pedido seu</span>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Se o agente parar no meio do trabalho sem dizer que terminou, o Clawos manda continuar, em
          vez de esperar você escrever "pode continuar". Vale nos níveis autônomos.
        </p>
      </section>
    </div>
  )
}

/**
 * Lista editada como texto, um item por linha. O texto digitado fica em estado próprio:
 * a configuração recebe a lista já limpa, mas a linha em branco de quem acabou de apertar
 * Enter não some debaixo do cursor.
 */
function LinesField({
  initial,
  onChange,
  placeholder,
  mono = false,
}: {
  initial: string[]
  onChange: (list: string[]) => void
  placeholder: string
  mono?: boolean
}) {
  const [text, setText] = useState(() => initial.join('\n'))
  return (
    <textarea
      value={text}
      onChange={(e) => {
        setText(e.target.value)
        onChange(lines(e.target.value))
      }}
      rows={3}
      placeholder={placeholder}
      className={cn(
        'w-full rounded-md border bg-background px-2.5 py-2 text-sm outline-none select-text placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/40',
        mono && 'font-mono text-xs placeholder:font-sans',
      )}
    />
  )
}
