import { useState } from 'react'
import { Eye, EyeOff, KeyRound, Lock } from 'lucide-react'
import type { ChatItem } from '@shared/chat'
import type { SecretScope } from '@shared/types'
import { Button } from '@/components/ui/button'
import { cleanIpcError } from '@/lib/dock'
import { cn } from '@/lib/utils'

type SecretItem = Extract<ChatItem, { kind: 'secret' }>

/**
 * Campo seguro: o agente pediu uma chave. O valor digitado vai direto para o cofre do
 * Clawos — não entra na conversa nem no histórico, e o agente só fica sabendo o nome.
 */
export function SecretCard({
  item,
  onSubmit,
}: {
  item: SecretItem
  onSubmit: (value: string | null, scope: SecretScope) => Promise<void>
}) {
  const [value, setValue] = useState('')
  const [scope, setScope] = useState<SecretScope>('project')
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (item.outcome !== undefined) {
    const text =
      item.outcome === 'saved'
        ? `guardada no cofre (${item.scope === 'global' ? 'todos os projetos' : 'este projeto'})`
        : item.outcome === 'skipped'
          ? 'não informada'
          : 'pedido cancelado'
    return (
      <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
        <KeyRound className="size-3.5" />
        <span className="truncate">
          Chave <span className="font-mono">{item.name}</span>: {text}
        </span>
      </div>
    )
  }

  const submit = async (next: string | null) => {
    setBusy(true)
    setError(null)
    try {
      await onSubmit(next, scope)
      setValue('')
    } catch (e) {
      setError(cleanIpcError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-md border border-violet-500/50 bg-violet-500/5 p-3">
      <div className="mb-1 flex items-center gap-2 text-sm font-medium">
        <KeyRound className="size-4 text-violet-600 dark:text-violet-400" />
        Chave necessária
        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs font-normal">
          {item.name}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">{item.reason}</p>
      {item.where && (
        <p className="mt-1 text-xs break-words text-muted-foreground select-text">
          Onde encontrar: {item.where}
        </p>
      )}

      <div className="mt-3 flex items-center gap-2 rounded-md border bg-background px-2.5 focus-within:ring-2 focus-within:ring-ring/40">
        <Lock className="size-3.5 shrink-0 text-muted-foreground" />
        <input
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && value.trim() && !busy) void submit(value)
          }}
          placeholder="Cole a chave aqui"
          aria-label={`Valor de ${item.name}`}
          autoComplete="off"
          spellCheck={false}
          className="h-9 min-w-0 flex-1 bg-transparent font-mono text-sm outline-none select-text placeholder:font-sans placeholder:text-muted-foreground"
        />
        <button
          type="button"
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          title={visible ? 'Esconder' : 'Mostrar'}
          onClick={() => setVisible(!visible)}
        >
          {visible ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
        </button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div
          className="flex rounded-md border p-0.5 text-xs"
          role="radiogroup"
          aria-label="Onde guardar"
        >
          {(
            [
              ['project', 'Só neste projeto'],
              ['global', 'Todos os projetos'],
            ] as [SecretScope, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={scope === id}
              onClick={() => setScope(id)}
              className={cn(
                'rounded px-2 py-1',
                scope === id ? 'bg-accent font-medium' : 'text-muted-foreground',
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void submit(null)}>
            Pular
          </Button>
          <Button size="sm" disabled={busy || !value.trim()} onClick={() => void submit(value)}>
            Guardar no cofre
          </Button>
        </div>
      </div>
      {error && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p>}
      <p className="mt-2 text-[11px] text-muted-foreground">
        O valor fica criptografado no cofre do Clawos. Ele não aparece na conversa e o agente recebe
        só o nome da variável.
      </p>
    </div>
  )
}
