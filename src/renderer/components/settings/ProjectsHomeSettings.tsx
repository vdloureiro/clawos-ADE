import { useEffect, useState } from 'react'
import { FolderOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cleanIpcError } from '@/lib/dock'

/**
 * Pasta padrão dos projetos: onde o Clawos cria a pasta de cada projeto novo (pelo nome,
 * pelo link do Git ou a pedido do maestro). Trocar não move os projetos que já existem.
 */
export function ProjectsHomeSettings() {
  const [home, setHome] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void window.clawos.invoke('projects:home').then(setHome)
  }, [])

  const change = async () => {
    setError(null)
    const path = await window.clawos.invoke('dialog:pickFolder', 'Pasta padrão dos projetos')
    if (!path) return
    try {
      setHome(await window.clawos.invoke('projects:setHome', path))
    } catch (e) {
      setError(cleanIpcError(e))
    }
  }

  return (
    <div className="space-y-2 px-3">
      <div>
        <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Pasta dos projetos
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          Os projetos novos são criados aqui: você dá o nome (ou o link do repositório) e o Clawos
          cuida da pasta. No Mac, ela fica fora da sincronização do iCloud.
        </p>
      </div>
      <div className="flex items-center gap-3 rounded-md border px-3 py-2">
        <FolderOpen className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-mono text-xs select-text" title={home}>
          {home || '…'}
        </span>
        <Button
          size="sm"
          variant="ghost"
          disabled={!home}
          onClick={() => void window.clawos.invoke('shell:openPath', home)}
        >
          Abrir
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void change()}>
          Alterar…
        </Button>
      </div>
      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  )
}
