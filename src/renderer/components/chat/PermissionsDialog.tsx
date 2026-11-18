import { useEffect, useState } from 'react'
import { AlertTriangle, Plus, Trash2 } from 'lucide-react'
import {
  isValidRule,
  SCOPE_META,
  type PermissionBehavior,
  type PermissionFile,
  type PermissionScope,
} from '@shared/permissions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { cn } from '@/lib/utils'

const TABS: { id: PermissionBehavior; label: string; help: string }[] = [
  { id: 'allow', label: 'Permitir', help: 'O Claude usa sem pedir autorização.' },
  { id: 'ask', label: 'Perguntar', help: 'O Claude sempre pede autorização antes.' },
  { id: 'deny', label: 'Negar', help: 'O Claude nunca pode usar (vale mais que Permitir).' },
]

const EXAMPLES = [
  'Bash(npm run test:*)',
  'Bash(git status)',
  'Edit',
  'Read(./.env)',
  'WebFetch(domain:github.com)',
  'mcp__github',
]

const cleanError = (e: unknown) =>
  (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/**
 * O `/permissions` do Clawos: no Claude Code do terminal é uma tela interativa que não
 * existe dentro de uma conversa. Edita as regras nos mesmos arquivos que o Claude lê.
 */
export function PermissionsDialog({
  sessionId,
  onRestart,
  onClose,
}: {
  sessionId: string
  onRestart: () => void
  onClose: () => void
}) {
  const [files, setFiles] = useState<PermissionFile[] | null>(null)
  const [tab, setTab] = useState<PermissionBehavior>('allow')
  const [rule, setRule] = useState('')
  const [scope, setScope] = useState<PermissionScope>('local')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    window.clawos
      .invoke('session:permissionRules', sessionId)
      .then(setFiles)
      .catch((e: unknown) => setError(cleanError(e)))
  }, [sessionId])

  const save = async (file: PermissionFile, rules: PermissionFile['rules']) => {
    setBusy(true)
    setError(null)
    try {
      setFiles(
        await window.clawos.invoke('session:savePermissionRules', sessionId, file.scope, rules),
      )
      return true
    } catch (e) {
      setError(cleanError(e))
      return false
    } finally {
      setBusy(false)
    }
  }

  const add = async () => {
    const value = rule.trim()
    const file = files?.find((f) => f.scope === scope)
    if (!value || !file) return
    if (!isValidRule(value)) {
      setError(`Regra inválida: "${value}". Use o nome da ferramenta, ex.: Bash(npm run lint).`)
      return
    }
    if (file.rules[tab].includes(value)) {
      setRule('')
      return
    }
    if (await save(file, { ...file.rules, [tab]: [...file.rules[tab], value] })) setRule('')
  }

  const remove = (file: PermissionFile, value: string) =>
    void save(file, { ...file.rules, [tab]: file.rules[tab].filter((r) => r !== value) })

  const current = TABS.find((t) => t.id === tab)!
  const target = files?.find((f) => f.scope === scope)
  const rows = (files ?? []).flatMap((file) => file.rules[tab].map((value) => ({ file, value })))

  return (
    <Modal title="Permissões do Claude" onClose={onClose} className="max-w-xl">
      <div className="flex gap-1 border-b px-3">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cn(
              '-mb-px border-b-2 px-3 py-2 text-sm',
              tab === t.id
                ? 'border-foreground font-medium'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
            {files && (
              <span className="ml-1 text-[11px] text-muted-foreground">
                {files.reduce((n, f) => n + f.rules[t.id].length, 0)}
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="space-y-3 overflow-y-auto p-4">
        <p className="text-xs text-muted-foreground">{current.help}</p>

        <div className="space-y-2 rounded-lg border p-3">
          <div className="flex gap-2">
            <Input
              value={rule}
              placeholder="Bash(npm run test:*)"
              className="font-mono text-xs"
              onChange={(e) => setRule(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void add()
              }}
            />
            <Button size="sm" disabled={!rule.trim() || busy || !target} onClick={() => void add()}>
              <Plus /> Adicionar
            </Button>
          </div>
          <select
            className="h-8 w-full rounded-md border bg-background px-2 text-sm"
            value={scope}
            onChange={(e) => setScope(e.target.value as PermissionScope)}
          >
            {(Object.keys(SCOPE_META) as PermissionScope[]).map((s) => (
              <option key={s} value={s}>
                {SCOPE_META[s].label} ({SCOPE_META[s].file})
              </option>
            ))}
          </select>
          {target && !target.active && (
            <p className="flex gap-1.5 text-[11px] text-amber-600">
              <AlertTriangle className="size-3.5 shrink-0" />
              Este projeto não carrega a configuração global do Claude. Ligue "usar também minha
              configuração global" nas configurações do projeto para esta regra valer aqui.
            </p>
          )}
          <div className="flex flex-wrap gap-1">
            {EXAMPLES.map((example) => (
              <button
                key={example}
                type="button"
                className="rounded border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:text-foreground"
                onClick={() => setRule(example)}
              >
                {example}
              </button>
            ))}
          </div>
        </div>

        {error && <p className="text-xs text-red-600">{error}</p>}
        {files?.map(
          (f) =>
            f.error && (
              <p key={f.scope} className="flex gap-1.5 text-[11px] text-amber-600">
                <AlertTriangle className="size-3.5 shrink-0" />
                {f.path}: {f.error}
              </p>
            ),
        )}

        {files === null && !error && <p className="text-sm text-muted-foreground">Carregando…</p>}
        {files && rows.length === 0 && (
          <p className="text-sm text-muted-foreground">Nenhuma regra em "{current.label}".</p>
        )}
        <div className="space-y-1">
          {rows.map(({ file, value }) => (
            <div
              key={`${file.scope}:${value}`}
              className={cn(
                'flex items-center gap-2 rounded-md border px-2.5 py-1.5',
                !file.active && 'opacity-60',
              )}
            >
              <code className="min-w-0 flex-1 truncate text-xs" title={value}>
                {value}
              </code>
              <span
                className="shrink-0 text-[10px] text-muted-foreground"
                title={file.active ? file.path : `${file.path} (não carregado neste projeto)`}
              >
                {SCOPE_META[file.scope].file}
              </span>
              <Button
                variant="ghost"
                size="icon"
                className="size-6"
                title="Remover"
                disabled={busy}
                onClick={() => remove(file, value)}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          ))}
        </div>

        <div className="flex items-center gap-2 border-t pt-3">
          <p className="flex-1 text-[11px] text-muted-foreground">
            O Claude relê as regras ao salvar. Se uma regra nova não valer, reinicie a conversa (o
            histórico continua).
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              onRestart()
              onClose()
            }}
          >
            Reiniciar conversa
          </Button>
        </div>
      </div>
    </Modal>
  )
}
