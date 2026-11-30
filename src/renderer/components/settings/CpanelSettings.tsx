import { useEffect, useState } from 'react'
import { CheckCircle2, Server } from 'lucide-react'
import type { CpanelStatus } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { Input, Label } from '@/components/ui/input'
import { cleanIpcError } from '@/lib/dock'

/**
 * Conexão global com o cPanel (HostGator): conectada uma vez aqui, os agentes de qualquer
 * projeto passam a criar e-mails, subdomínios e registros DNS pelas ferramentas `cpanel_*`.
 * O token fica no cofre e nunca é entregue aos agentes.
 */
export function CpanelSettings() {
  const [status, setStatus] = useState<CpanelStatus | null>(null)
  const [editing, setEditing] = useState(false)
  const [host, setHost] = useState('')
  const [user, setUser] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void window.clawos.invoke('cpanel:status').then((s) => {
      setStatus(s)
      setHost(s.host ?? '')
      setUser(s.user ?? '')
    })
  }, [])

  const connect = async () => {
    setBusy(true)
    setError(null)
    try {
      const next = await window.clawos.invoke('cpanel:connect', host, user, token || null)
      setStatus(next)
      setToken('')
      setEditing(false)
    } catch (e) {
      setError(cleanIpcError(e))
    } finally {
      setBusy(false)
    }
  }

  const disconnect = async () => {
    if (!confirm('Desconectar o cPanel? Os agentes deixam de ter as ferramentas de hospedagem.'))
      return
    await window.clawos.invoke('cpanel:disconnect')
    setStatus({ connected: false, host: null, user: null })
    setHost('')
    setUser('')
    setEditing(false)
  }

  const connected = status?.connected ?? false
  const showForm = editing || !connected

  return (
    <div className="space-y-2 px-3">
      <div>
        <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          HostGator (cPanel)
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          Conecte a sua conta uma vez e os agentes de todos os projetos passam a criar e-mails,
          subdomínios e registros DNS. O token fica no cofre do Clawos; os agentes não têm acesso a
          ele. Apagar caixas de e-mail sempre pede a sua aprovação.
        </p>
      </div>

      {connected && !editing && (
        <div className="flex items-center gap-3 rounded-md border px-3 py-2">
          <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
          <div className="min-w-0 flex-1 text-sm">
            <div className="truncate">
              Conectado como <span className="font-mono text-xs">{status?.user}</span>
            </div>
            <div className="truncate text-xs text-muted-foreground">
              {status?.host}
              {status?.domains !== undefined &&
                ` · ${status.domains} domínio${status.domains === 1 ? '' : 's'}`}
            </div>
          </div>
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
            Alterar
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-red-600 dark:text-red-400"
            onClick={() => void disconnect()}
          >
            Desconectar
          </Button>
        </div>
      )}

      {showForm && status && (
        <div className="space-y-3 rounded-md border p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cpanel-host">Servidor</Label>
              <Input
                id="cpanel-host"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="br123.hostgator.com.br"
                spellCheck={false}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cpanel-user">Usuário do cPanel</Label>
              <Input
                id="cpanel-user"
                value={user}
                onChange={(e) => setUser(e.target.value)}
                placeholder="hg1abc23"
                spellCheck={false}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cpanel-token">Token de API</Label>
            <Input
              id="cpanel-token"
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={connected ? 'Deixe em branco para manter o token atual' : 'Cole o token'}
              autoComplete="off"
              spellCheck={false}
            />
            <p className="text-[11px] text-muted-foreground">
              No cPanel: Segurança → Gerenciar tokens de API → Criar. O servidor é o endereço que
              aparece no navegador ao abrir o cPanel.
            </p>
          </div>
          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              disabled={busy || !host.trim() || !user.trim() || (!token.trim() && !connected)}
              onClick={() => void connect()}
            >
              <Server /> {busy ? 'Testando…' : 'Testar e conectar'}
            </Button>
            {editing && (
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancelar
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
