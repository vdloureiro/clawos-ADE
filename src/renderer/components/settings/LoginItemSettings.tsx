import { useEffect, useState } from 'react'
import { Power } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * Abrir o Clawos junto com o computador. Vem ligado: as rotinas agendadas só rodam com o
 * Clawos aberto.
 */
export function LoginItemSettings() {
  const [open, setOpen] = useState<boolean | null>(null)

  useEffect(() => {
    void window.clawos.invoke('app:loginItem').then(setOpen)
  }, [])

  const toggle = async () => setOpen(await window.clawos.invoke('app:setLoginItem', !open))

  return (
    <div className="space-y-2 px-3">
      <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        Inicialização
      </div>
      <div className="flex items-center gap-3 rounded-md border px-3 py-2">
        <Power className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="text-sm">Abrir o Clawos ao ligar o computador</div>
          <p className="text-xs text-muted-foreground">
            As rotinas agendadas só rodam com o Clawos aberto.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={open === true}
          aria-label="Abrir o Clawos ao ligar o computador"
          disabled={open === null}
          onClick={() => void toggle()}
          className={cn(
            'flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors',
            open ? 'bg-[#f26b3a]' : 'bg-muted-foreground/30',
          )}
        >
          <span
            className={cn(
              'size-4 rounded-full bg-white shadow transition-transform',
              open && 'translate-x-4',
            )}
          />
        </button>
      </div>
    </div>
  )
}
