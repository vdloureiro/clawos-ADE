import { LEVEL_LABEL, type AutonomyLevel } from '@shared/autonomy'
import {
  DEFAULT_LANGUAGE,
  LANGUAGE_OPTIONS,
  languageLabel,
  type ResponseLanguage,
} from '@shared/language'
import { SKILL_CATALOG, skillInstallPath } from '@shared/skillCatalog'
import { SkillCatalogGrid } from '@/components/skills/SkillCatalogGrid'
import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  FileText,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Languages,
  Loader2,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react'
import { AGENT_IDS, AGENT_META } from '@shared/agents'
import { isRemoteMcp, type McpServerConfig, type ProjectConfig } from '@shared/project'
import {
  PROJECT_COLORS,
  type AgentId,
  type FolderInspection,
  type PermissionDefault,
} from '@shared/types'
import { AgentIcon } from '@/components/agents/AgentIcon'
import {
  McpCatalogGrid,
  McpStatusBadge,
  runMcpTest,
  type McpStatus,
} from '@/components/mcp/McpCatalogGrid'
import { McpIcon } from '@/components/mcp/McpIcon'
import { McpEditor } from '@/components/settings/ProjectSettings'
import { Button } from '@/components/ui/button'
import { Input, Label } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { cleanIpcError, newSessionInDock } from '@/lib/dock'
import { emptyMcpForm, fromForm, type McpForm } from '@/lib/mcpForm'
import { pickFolder } from '@/lib/platform'
import { cn } from '@/lib/utils'
import { useAgentsStore } from '@/stores/agents'
import { useProjectsStore } from '@/stores/projects'
import { useSessionsStore } from '@/stores/sessions'

type Step = 'projeto' | 'agentes' | 'permissoes' | 'idioma' | 'mcps' | 'skills' | 'revisao'

const STEPS: { id: Step; label: string }[] = [
  { id: 'projeto', label: 'Projeto' },
  { id: 'agentes', label: 'Agentes' },
  { id: 'permissoes', label: 'Permissões' },
  { id: 'idioma', label: 'Idioma' },
  { id: 'mcps', label: 'MCPs' },
  { id: 'skills', label: 'Skills' },
  { id: 'revisao', label: 'Revisão' },
]

interface ChosenMcp {
  name: string
  server: McpServerConfig
  secrets: Record<string, string>
  origin: 'catálogo' | 'personalizado' | 'existente'
}

interface SkillChoice {
  path: string
  checked: boolean
}

function summary(server: McpServerConfig): string {
  return isRemoteMcp(server) ? server.url : [server.command, ...(server.args ?? [])].join(' ')
}

/** Assistente de novo projeto: pasta, agentes, MCPs e skills numa configuração inicial. */
export function NewProjectWizard({ onClose }: { onClose: () => void }) {
  const created = useProjectsStore((s) => s.created)
  const statuses = useAgentsStore((s) => s.statuses)
  const [step, setStep] = useState<Step>('projeto')
  const [inspection, setInspection] = useState<FolderInspection | null>(null)
  const [name, setName] = useState('')
  const [color, setColor] = useState<string>(PROJECT_COLORS[0])
  const [defaultAgent, setDefaultAgent] = useState<AgentId>('claude')
  const [enabled, setEnabled] = useState<Record<AgentId, boolean>>({
    claude: true,
    codex: true,
    gemini: false,
  })
  const [customInstructions, setCustomInstructions] = useState('')
  const [mcps, setMcps] = useState<ChosenMcp[]>([])
  const [skills, setSkills] = useState<SkillChoice[]>([])
  const [openChat, setOpenChat] = useState(true)
  // Projetos novos nascem "autônomos com limites" (o agente trabalha sozinho e só para
  // em pagamentos novos e exclusões sem volta).
  const [level, setLevel] = useState<AutonomyLevel>('limited')
  const permission: PermissionDefault = level === 'free' ? 'auto' : 'ask'
  const [language, setLanguage] = useState<ResponseLanguage>(DEFAULT_LANGUAGE)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const index = STEPS.findIndex((s) => s.id === step)
  const canAdvance = step !== 'projeto' || (inspection !== null && name.trim() !== '')

  const chooseFolder = async () => {
    const path = await pickFolder('Pasta do projeto')
    if (path) await adopt(path)
  }

  /** Projeto novo: o Clawos cria a pasta (pelo nome) ou clona o repositório (pelo link). */
  const createInHome = async (kind: 'novo' | 'git', value: string) => {
    setError(null)
    setBusy(true)
    try {
      const path =
        kind === 'novo'
          ? await window.clawos.invoke('projects:newFolder', value)
          : await window.clawos.invoke('projects:clone', value)
      await adopt(path)
      if (kind === 'novo') setName(value.trim())
    } catch (e) {
      setError(cleanIpcError(e))
    } finally {
      setBusy(false)
    }
  }

  /** Usa a pasta como o projeto: lê o que já existe nela e preenche o assistente. */
  const adopt = async (path: string) => {
    setError(null)
    try {
      const info = await window.clawos.invoke('projects:inspect', path)
      const config = info.config.config
      setInspection(info)
      setName(info.alreadyAdded?.name ?? info.suggestedName)
      if (info.alreadyAdded) setColor(info.alreadyAdded.color)
      if (config.autonomy?.level) setLevel(config.autonomy.level)
      else if (info.alreadyAdded?.permissionDefault)
        setLevel(info.alreadyAdded.permissionDefault === 'auto' ? 'free' : 'supervised')
      setLanguage(config.language ?? DEFAULT_LANGUAGE)
      setDefaultAgent(config.defaultAgent ?? 'claude')
      setEnabled({
        claude: config.agents?.['claude']?.enabled !== false,
        codex: config.agents?.['codex']?.enabled !== false,
        gemini: config.agents?.['gemini']?.enabled === true,
      })
      setCustomInstructions(config.instructions ?? '')
      setMcps(
        Object.entries(config.mcpServers ?? {}).map(([n, server]) => ({
          name: n,
          server,
          secrets: {},
          origin: 'existente',
        })),
      )
      const configured = new Set(config.skills ?? [])
      const found = [...new Set([...info.skills, ...configured])]
      // .claude/skills o Claude já lê sozinho; marcar serve para levá-las também ao Codex.
      setSkills(
        found.map((p) => ({ path: p, checked: configured.has(p) || !p.startsWith('./.claude/') })),
      )
    } catch (e) {
      setError(cleanIpcError(e))
    }
  }

  const addSkillFolder = async () => {
    const folder = await pickFolder('Pasta da skill (com SKILL.md)')
    if (!folder || !inspection) return
    const base = inspection.path.endsWith('/') ? inspection.path : `${inspection.path}/`
    const entry = folder.startsWith(base) ? `./${folder.slice(base.length)}` : folder
    setSkills((s) => (s.some((x) => x.path === entry) ? s : [...s, { path: entry, checked: true }]))
  }

  const create = async () => {
    if (!inspection) return
    setBusy(true)
    setError(null)
    const checkedSkills = skills.filter((s) => s.checked).map((s) => s.path)
    // A política de autonomia mora no project.yaml, então ele é sempre gravado.
    const writeConfig = true
    const config: ProjectConfig = {
      ...inspection.config.config,
      name: name.trim(),
      defaultAgent,
      instructions: customInstructions.trim() || undefined,
      language: language === DEFAULT_LANGUAGE ? undefined : language,
      skills: checkedSkills.length ? checkedSkills : undefined,
      mcpServers: mcps.length ? Object.fromEntries(mcps.map((m) => [m.name, m.server])) : undefined,
      agents: Object.fromEntries(
        AGENT_IDS.map((id) => [
          id,
          { ...inspection.config.config.agents?.[id], enabled: enabled[id] },
        ]),
      ),
      autonomy: { ...inspection.config.config.autonomy, level },
    }
    try {
      const project = await window.clawos.invoke('projects:create', {
        path: inspection.path,
        name: name.trim(),
        color,
        config,
        secrets: Object.assign({}, ...mcps.map((m) => m.secrets)),
        writeConfig,
        permissionDefault: permission,
      })
      await created(project)
      await useSessionsStore.getState().loadProject(project.id)
      onClose()
      if (openChat) void newSessionInDock(project.id, { agentId: defaultAgent })
    } catch (e) {
      setError(cleanIpcError(e))
      setBusy(false)
    }
  }

  return (
    <Modal title="Novo projeto" onClose={onClose} className="h-[86vh] max-w-3xl">
      <div className="flex h-full min-h-0 flex-col">
        <ol className="flex items-center gap-1 border-b px-4 py-3 text-xs">
          {STEPS.map((s, i) => (
            <li key={s.id} className="flex items-center gap-1">
              <button
                type="button"
                disabled={!inspection && i > 0}
                onClick={() => setStep(s.id)}
                className={cn(
                  'flex items-center gap-1.5 rounded-full px-2.5 py-1 transition-colors disabled:opacity-40',
                  s.id === step
                    ? 'bg-accent font-medium text-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <span
                  className={cn(
                    'flex size-4 items-center justify-center rounded-full border text-[10px]',
                    i < index && 'border-emerald-500 bg-emerald-500 text-white',
                  )}
                >
                  {i < index ? <Check className="size-2.5" /> : i + 1}
                </span>
                {s.label}
              </button>
              {i < STEPS.length - 1 && <span className="text-muted-foreground/40">—</span>}
            </li>
          ))}
        </ol>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {step === 'projeto' && (
            <ProjectStep
              inspection={inspection}
              name={name}
              color={color}
              onChoose={() => void chooseFolder()}
              onCreate={(kind, value) => void createInHome(kind, value)}
              busy={busy}
              onName={setName}
              onColor={setColor}
            />
          )}
          {step === 'agentes' && inspection && (
            <AgentsStep
              inspection={inspection}
              defaultAgent={defaultAgent}
              enabled={enabled}
              customInstructions={customInstructions}
              installed={(id) => statuses.find((s) => s.id === id)?.installed ?? false}
              onDefault={(id) => {
                setDefaultAgent(id)
                setEnabled((e) => ({ ...e, [id]: true }))
              }}
              onEnabled={(id, value) => setEnabled((e) => ({ ...e, [id]: value }))}
              onInstructions={setCustomInstructions}
            />
          )}
          {step === 'permissoes' && <PermissionStep value={level} onChange={setLevel} />}
          {step === 'idioma' && <LanguageStep value={language} onChange={setLanguage} />}
          {step === 'mcps' && (
            <McpStep mcps={mcps} setMcps={setMcps} cwd={inspection?.path ?? null} />
          )}
          {step === 'skills' && (
            <SkillsStep
              skills={skills}
              setSkills={setSkills}
              projectPath={inspection?.path ?? null}
              onAdd={() => void addSkillFolder()}
            />
          )}
          {step === 'revisao' && inspection && (
            <ReviewStep
              inspection={inspection}
              name={name}
              color={color}
              defaultAgent={defaultAgent}
              enabled={enabled}
              customInstructions={customInstructions}
              level={level}
              language={language}
              mcps={mcps}
              skills={skills.filter((s) => s.checked).map((s) => s.path)}
              openChat={openChat}
              onOpenChat={setOpenChat}
            />
          )}
        </div>

        <div className="flex items-center gap-3 border-t px-5 py-3">
          {error ? (
            <span
              className="min-w-0 flex-1 truncate text-xs text-red-600 dark:text-red-400"
              title={error}
            >
              {error}
            </span>
          ) : (
            <span className="flex-1 text-xs text-muted-foreground">
              {inspection
                ? `Passo ${index + 1} de ${STEPS.length}`
                : 'Escolha a pasta do projeto para começar.'}
            </span>
          )}
          {index > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setStep(STEPS[index - 1]!.id)}
              disabled={busy}
            >
              <ArrowLeft /> Voltar
            </Button>
          )}
          {step !== 'revisao' ? (
            <Button size="sm" onClick={() => setStep(STEPS[index + 1]!.id)} disabled={!canAdvance}>
              Próximo <ArrowRight />
            </Button>
          ) : (
            <Button size="sm" onClick={() => void create()} disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : <Check />}
              {inspection?.alreadyAdded ? 'Salvar projeto' : 'Criar projeto'}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------

type Source = 'novo' | 'git' | 'pasta'

const SOURCES: { id: Source; label: string; hint: string }[] = [
  { id: 'novo', label: 'Projeto novo', hint: 'Só o nome: o Clawos cria a pasta.' },
  { id: 'git', label: 'Do Git', hint: 'Cole o link: o Clawos clona o repositório.' },
  { id: 'pasta', label: 'Pasta existente', hint: 'Uma pasta que já está no computador.' },
]

/**
 * De onde vem o projeto. Por padrão o Clawos cuida da pasta: os projetos ficam todos na
 * pasta padrão (Documentos/Clawos), e basta dar o nome ou o link do repositório.
 */
function ProjectSource({
  onChoose,
  onCreate,
  busy,
}: {
  onChoose: () => void
  onCreate: (kind: 'novo' | 'git', value: string) => void
  busy: boolean
}) {
  const [source, setSource] = useState<Source>('novo')
  const [value, setValue] = useState('')
  const [home, setHome] = useState('')
  useEffect(() => {
    void window.clawos.invoke('projects:home').then(setHome)
  }, [])
  const submit = () => {
    if (source !== 'pasta' && value.trim() && !busy) onCreate(source, value.trim())
  }
  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="flex gap-1" role="tablist" aria-label="Origem do projeto">
        {SOURCES.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={source === s.id}
            onClick={() => {
              setSource(s.id)
              setValue('')
            }}
            className={cn(
              'flex-1 rounded-md px-2 py-1.5 text-sm transition-colors',
              source === s.id
                ? 'bg-accent font-medium'
                : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
            )}
          >
            {s.label}
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{SOURCES.find((s) => s.id === source)!.hint}</p>
      {source === 'pasta' ? (
        <Button variant="outline" onClick={onChoose}>
          <FolderOpen /> Escolher pasta…
        </Button>
      ) : (
        <>
          <div className="flex gap-2">
            <Input
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submit()}
              placeholder={
                source === 'novo' ? 'Nome do projeto' : 'https://github.com/usuario/repositorio.git'
              }
              spellCheck={false}
              aria-label={source === 'novo' ? 'Nome do projeto' : 'Link do repositório'}
            />
            <Button disabled={busy || !value.trim()} onClick={submit}>
              {busy ? <Loader2 className="animate-spin" /> : <FolderPlus />}
              {source === 'novo' ? 'Criar' : busy ? 'Clonando…' : 'Clonar'}
            </Button>
          </div>
          {home && (
            <p className="truncate font-mono text-[11px] text-muted-foreground" title={home}>
              Vai ficar em {home.replace(/\.nosync$/, '')}/
            </p>
          )}
        </>
      )}
    </div>
  )
}

function ProjectStep({
  inspection,
  name,
  color,
  onChoose,
  onCreate,
  busy,
  onName,
  onColor,
}: {
  inspection: FolderInspection | null
  name: string
  color: string
  onChoose: () => void
  onCreate: (kind: 'novo' | 'git', value: string) => void
  busy: boolean
  onName: (name: string) => void
  onColor: (color: string) => void
}) {
  return (
    <div className="max-w-xl space-y-6">
      <div className="space-y-2">
        <Label>Pasta do projeto</Label>
        {inspection ? (
          <div className="flex items-center gap-3 rounded-md border p-3">
            <FolderOpen className="size-5 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="truncate font-mono text-sm" title={inspection.path}>
                {inspection.path}
              </div>
              <div className="mt-1 flex flex-wrap gap-3 text-xs text-muted-foreground">
                {inspection.isGit ? (
                  <span className="flex items-center gap-1">
                    <GitBranch className="size-3" /> repositório git
                  </span>
                ) : (
                  <span>sem git (worktrees indisponíveis)</span>
                )}
                {inspection.config.exists && <span>já tem .clawos/project.yaml</span>}
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={onChoose}>
              Trocar
            </Button>
          </div>
        ) : (
          <ProjectSource onChoose={onChoose} onCreate={onCreate} busy={busy} />
        )}
        {inspection?.alreadyAdded && (
          <p className="text-xs text-amber-600 dark:text-amber-400">
            Esta pasta já está no Clawos como “{inspection.alreadyAdded.name}”. Salvar vai atualizar
            a configuração dele.
          </p>
        )}
        {inspection?.config.error && (
          <p className="text-xs text-amber-600 dark:text-amber-400">{inspection.config.error}</p>
        )}
      </div>

      {inspection && (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="project-name">Nome</Label>
            <Input
              id="project-name"
              value={name}
              onChange={(e) => onName(e.target.value)}
              autoFocus
            />
          </div>
          <div className="space-y-2">
            <Label>Cor</Label>
            <div className="flex gap-2">
              {PROJECT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => onColor(c)}
                  className={cn(
                    'size-6 rounded-full',
                    color === c && 'ring-2 ring-ring ring-offset-2 ring-offset-background',
                  )}
                  style={{ background: c }}
                  title={c}
                />
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function AgentsStep({
  inspection,
  defaultAgent,
  enabled,
  customInstructions,
  installed,
  onDefault,
  onEnabled,
  onInstructions,
}: {
  inspection: FolderInspection
  defaultAgent: AgentId
  enabled: Record<AgentId, boolean>
  customInstructions: string
  installed: (id: AgentId) => boolean
  onDefault: (id: AgentId) => void
  onEnabled: (id: AgentId, value: boolean) => void
  onInstructions: (path: string) => void
}) {
  return (
    <div className="max-w-xl space-y-7">
      <div className="space-y-2">
        <Label>Agentes neste projeto</Label>
        <div className="space-y-2">
          {AGENT_IDS.map((id) => (
            <div key={id} className="flex items-center gap-3 rounded-md border px-3 py-2.5">
              <input
                type="checkbox"
                checked={enabled[id]}
                disabled={id === defaultAgent}
                onChange={(e) => onEnabled(id, e.target.checked)}
                aria-label={`Habilitar ${AGENT_META[id].name}`}
              />
              <AgentIcon agentId={id} className="size-6" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{AGENT_META[id].name}</div>
                <div className="text-xs text-muted-foreground">
                  {installed(id) ? 'instalado' : 'não instalado neste computador'}
                  {id === 'gemini' && ' · requer API key'}
                </div>
              </div>
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <input
                  type="radio"
                  name="default-agent"
                  checked={defaultAgent === id}
                  onChange={() => onDefault(id)}
                />
                padrão
              </label>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <Label>Instruções</Label>
        {inspection.instructionFiles.length > 0 ? (
          <p className="flex flex-wrap items-center gap-1.5 text-sm">
            <FileText className="size-4 text-muted-foreground" /> Encontrados na pasta:
            {inspection.instructionFiles.map((f) => (
              <code key={f} className="rounded bg-muted px-1.5 py-0.5 text-xs">
                {f}
              </code>
            ))}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            Nenhum CLAUDE.md, AGENTS.md ou GEMINI.md na pasta.
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          Cada agente lê o seu arquivo nativo automaticamente. Para entregar um mesmo arquivo a
          todos os agentes, informe o caminho:
        </p>
        <Input
          value={customInstructions}
          placeholder="opcional — ex.: ./docs/instrucoes.md"
          className="font-mono"
          onChange={(e) => onInstructions(e.target.value)}
        />
      </div>
    </div>
  )
}

function McpStep({
  mcps,
  setMcps,
  cwd,
}: {
  mcps: ChosenMcp[]
  setMcps: React.Dispatch<React.SetStateAction<ChosenMcp[]>>
  cwd: string | null
}) {
  const [custom, setCustom] = useState<McpForm | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [status, setStatus] = useState<Record<string, McpStatus>>({})
  const [globals, setGlobals] = useState<string[]>([])
  const taken = new Set(mcps.map((m) => m.name))

  useEffect(() => {
    void window.clawos.invoke('mcp:sharedList').then((r) => setGlobals(Object.keys(r.servers)))
  }, [])

  // Testa de verdade (lista as ferramentas do MCP) para mostrar o ✓ de conectado.
  const test = async (mcp: Pick<ChosenMcp, 'name' | 'server' | 'secrets'>) => {
    setStatus((s) => ({ ...s, [mcp.name]: { state: 'testing', since: Date.now() } }))
    const next = await runMcpTest(() =>
      window.clawos.invoke('mcp:testConfig', mcp.server, mcp.secrets, cwd),
    )
    setStatus((s) => ({ ...s, [mcp.name]: next }))
  }

  const others = mcps.filter((m) => m.origin !== 'catálogo')

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Conecte os serviços que os agentes vão usar neste projeto. Tokens ficam no cofre do sistema
        — nunca no project.yaml.
        {globals.length > 0 && ' Os marcados como "ativo em todos os projetos" já entram sozinhos.'}
      </p>

      <McpCatalogGrid
        added={new Set(mcps.filter((m) => m.origin === 'catálogo').map((m) => m.name))}
        globalNames={globals}
        statusOf={(id) => status[id] ?? { state: 'idle' }}
        onAdd={async (selection) => {
          setMcps((list) => [
            ...list.filter((m) => m.name !== selection.name),
            { ...selection, origin: 'catálogo' },
          ])
          await test(selection)
        }}
        onRemove={(id) => setMcps((list) => list.filter((m) => m.name !== id))}
        onRetry={(id) => {
          const mcp = mcps.find((m) => m.name === id)
          if (mcp) void test(mcp)
        }}
      />

      {others.length > 0 && (
        <div className="space-y-2">
          <Label>Outros MCPs deste projeto</Label>
          {others.map((m) => (
            <div key={m.name} className="flex items-center gap-3 rounded-md border px-3 py-2">
              <McpIcon id={m.name} className="size-7" />
              <span className="text-sm font-medium">{m.name}</span>
              <span
                className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground"
                title={summary(m.server)}
              >
                {summary(m.server)}
              </span>
              <McpStatusBadge
                status={status[m.name] ?? { state: 'idle' }}
                onRetry={() => void test(m)}
              />
              <button
                type="button"
                className="rounded p-1 text-muted-foreground hover:bg-accent"
                title="Remover"
                onClick={() => setMcps((list) => list.filter((x) => x.name !== m.name))}
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-2">
        <Label>Personalizado</Label>
        {custom ? (
          <McpEditor
            form={custom}
            error={formError}
            onChange={setCustom}
            onCancel={() => {
              setCustom(null)
              setFormError(null)
            }}
            onSubmit={() => {
              try {
                const [mcpName, server] = fromForm(custom)
                if (taken.has(mcpName)) throw new Error(`Já existe um MCP chamado "${mcpName}".`)
                const mcp: ChosenMcp = {
                  name: mcpName,
                  server,
                  secrets: {},
                  origin: 'personalizado',
                }
                setMcps((list) => [...list, mcp])
                setCustom(null)
                setFormError(null)
                void test(mcp)
              } catch (e) {
                setFormError((e as Error).message)
              }
            }}
          />
        ) : (
          <Button variant="outline" size="sm" onClick={() => setCustom(emptyMcpForm)}>
            <Plus /> MCP personalizado
          </Button>
        )}
      </div>
    </div>
  )
}

function SkillsStep({
  skills,
  setSkills,
  projectPath,
  onAdd,
}: {
  skills: SkillChoice[]
  setSkills: React.Dispatch<React.SetStateAction<SkillChoice[]>>
  projectPath: string | null
  onAdd: () => void
}) {
  const catalogPaths = new Set(SKILL_CATALOG.map((s) => skillInstallPath(s.id)))
  const added = new Set(
    SKILL_CATALOG.map((s) => s.id).filter((id) =>
      skills.some((x) => x.checked && x.path === skillInstallPath(id)),
    ),
  )
  const own = skills.filter((s) => !catalogPaths.has(s.path))
  return (
    <div className="max-w-2xl space-y-4">
      <p className="text-sm text-muted-foreground">
        Skills são pastas com um <code>SKILL.md</code>. As marcadas ficam disponíveis para os
        agentes deste projeto.
      </p>
      {own.length === 0 && (
        <p className="text-sm text-muted-foreground">Nenhuma skill encontrada na pasta.</p>
      )}
      {own.map((skill) => (
        <label key={skill.path} className="flex items-center gap-3 rounded-md border px-3 py-2.5">
          <input
            type="checkbox"
            checked={skill.checked}
            onChange={(e) =>
              setSkills((list) =>
                list.map((s) => (s.path === skill.path ? { ...s, checked: e.target.checked } : s)),
              )
            }
          />
          <Sparkles className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate font-mono text-xs">{skill.path}</span>
          {skill.path.startsWith('./.claude/') && (
            <span className="text-[11px] text-muted-foreground">
              já lida pelo Claude; marque para o Codex
            </span>
          )}
        </label>
      ))}
      <Button variant="outline" size="sm" onClick={onAdd}>
        <FolderPlus /> Adicionar pasta de skill
      </Button>
      <p className="text-xs text-muted-foreground">
        Dica: skills em <code>.agents/skills/</code> são lidas por Claude, Codex e Gemini.
      </p>
      {projectPath && (
        <div className="space-y-2 border-t pt-4">
          <div>
            <div className="text-sm font-medium">Skills prontas</div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              De fontes abertas e conhecidas. Ao adicionar, a skill é baixada para{' '}
              <code>.clawos/skills/</code> do projeto.
            </p>
          </div>
          <SkillCatalogGrid
            projectPath={projectPath}
            added={added}
            onInstalled={(_, path) =>
              setSkills((list) => [...list.filter((x) => x.path !== path), { path, checked: true }])
            }
            onRemove={(id) =>
              setSkills((list) => list.filter((x) => x.path !== skillInstallPath(id)))
            }
          />
        </div>
      )}
    </div>
  )
}

const PERMISSION_OPTIONS: {
  value: AutonomyLevel
  title: string
  description: string
  hint: string
}[] = [
  {
    value: 'limited',
    title: 'Autônomo com limites (recomendado)',
    description:
      'O agente trabalha sozinho até terminar. Só para para pedir sua aprovação em pagamentos novos, exclusões sem volta e comandos que exporiam chaves.',
    hint: 'Você não precisa ficar aprovando cada passo, e o que é arriscado continua passando por você.',
  },
  {
    value: 'supervised',
    title: 'Supervisionado',
    description:
      'Antes de editar arquivos ou rodar comandos, o agente pergunta e espera você aprovar no chat.',
    hint: 'Mais controle, porém mais lento: o trabalho para a cada ação até você responder.',
  },
  {
    value: 'free',
    title: 'Livre',
    description:
      'O agente não pede autorização para nada. As regras de segurança valem só como orientação.',
    hint: 'Só para projetos em que qualquer mudança pode ser desfeita (Git, backup) e nada custa dinheiro.',
  },
]

function PermissionStep({
  value,
  onChange,
}: {
  value: AutonomyLevel
  onChange: (value: AutonomyLevel) => void
}) {
  return (
    <div className="max-w-xl space-y-3">
      <div>
        <h3 className="text-sm font-medium">Como os agentes devem trabalhar neste projeto?</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Vale para todas as conversas novas do projeto, com qualquer agente.
        </p>
      </div>
      {PERMISSION_OPTIONS.map((option) => {
        const selected = option.value === value
        const Icon = option.value === 'supervised' ? ShieldCheck : Zap
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className={cn(
              'flex w-full items-start gap-3 rounded-lg border p-4 text-left transition-colors',
              selected ? 'border-foreground/40 bg-accent' : 'hover:bg-accent/50',
            )}
          >
            <span
              className={cn(
                'flex size-9 shrink-0 items-center justify-center rounded-lg',
                option.value === 'free'
                  ? 'bg-amber-500/15 text-amber-500'
                  : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
              )}
            >
              <Icon className="size-4.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{option.title}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                {option.description}
              </span>
              <span className="mt-1.5 block text-[11px] text-muted-foreground/80">
                {option.hint}
              </span>
            </span>
            <span
              className={cn(
                'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border',
                selected && 'border-foreground bg-foreground text-background',
              )}
            >
              {selected && <Check className="size-3" />}
            </span>
          </button>
        )
      })}
      <p className="text-[11px] text-muted-foreground">
        Dá para mudar quando quiser: em cada conversa (barra do chat) ou nas configurações do
        projeto.
      </p>
    </div>
  )
}

function LanguageStep({
  value,
  onChange,
}: {
  value: ResponseLanguage
  onChange: (value: ResponseLanguage) => void
}) {
  return (
    <div className="max-w-xl space-y-3">
      <div>
        <h3 className="text-sm font-medium">Em que idioma os agentes devem responder?</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Vai como instrução de sistema para todos os agentes do projeto, então vale em toda
          resposta, mesmo com código, arquivos e ferramentas em inglês.
        </p>
      </div>
      {LANGUAGE_OPTIONS.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className={cn(
              'flex w-full items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors',
              selected ? 'border-foreground/40 bg-accent' : 'hover:bg-accent/50',
            )}
          >
            <Languages className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">
                {option.label}
                {option.value === DEFAULT_LANGUAGE && (
                  <span className="ml-2 text-[11px] font-normal text-muted-foreground">
                    recomendado
                  </span>
                )}
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                {option.description}
              </span>
            </span>
            <span
              className={cn(
                'flex size-4 shrink-0 items-center justify-center rounded-full border',
                selected && 'border-foreground bg-foreground text-background',
              )}
            >
              {selected && <Check className="size-3" />}
            </span>
          </button>
        )
      })}
      <p className="text-[11px] text-muted-foreground">
        Dá para mudar depois nas configurações do projeto.
      </p>
    </div>
  )
}

function ReviewStep({
  inspection,
  name,
  color,
  defaultAgent,
  enabled,
  customInstructions,
  level,
  language,
  mcps,
  skills,
  openChat,
  onOpenChat,
}: {
  inspection: FolderInspection
  name: string
  color: string
  defaultAgent: AgentId
  enabled: Record<AgentId, boolean>
  customInstructions: string
  level: AutonomyLevel
  language: ResponseLanguage
  mcps: ChosenMcp[]
  skills: string[]
  openChat: boolean
  onOpenChat: (value: boolean) => void
}) {
  const row = 'flex gap-4 border-b py-3 text-sm last:border-0'
  const key = 'w-32 shrink-0 text-muted-foreground'
  const secretCount = mcps.reduce((n, m) => n + Object.keys(m.secrets).length, 0)
  return (
    <div className="max-w-xl">
      <div className="rounded-md border px-4">
        <div className={row}>
          <span className={key}>Projeto</span>
          <span className="flex min-w-0 items-center gap-2">
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: color }} />
            <span className="font-medium">{name}</span>
          </span>
        </div>
        <div className={row}>
          <span className={key}>Pasta</span>
          <span className="min-w-0 truncate font-mono text-xs">{inspection.path}</span>
        </div>
        <div className={row}>
          <span className={key}>Agentes</span>
          <span>
            {AGENT_IDS.filter((id) => enabled[id])
              .map((id) => AGENT_META[id].name + (id === defaultAgent ? ' (padrão)' : ''))
              .join(', ')}
          </span>
        </div>
        <div className={row}>
          <span className={key}>Autonomia</span>
          <span className="flex items-center gap-1.5">
            {level === 'supervised' ? (
              <ShieldCheck className="size-3.5" />
            ) : (
              <Zap className="size-3.5 text-amber-500" />
            )}{' '}
            {LEVEL_LABEL[level].name}
          </span>
        </div>
        <div className={row}>
          <span className={key}>Idioma</span>
          <span className="flex items-center gap-1.5">
            <Languages className="size-3.5" /> {languageLabel(language)}
          </span>
        </div>
        <div className={row}>
          <span className={key}>Instruções</span>
          <span>{customInstructions || 'arquivos nativos de cada agente'}</span>
        </div>
        <div className={row}>
          <span className={key}>MCPs</span>
          <span>{mcps.length ? mcps.map((m) => m.name).join(', ') : 'nenhum'}</span>
        </div>
        <div className={row}>
          <span className={key}>Skills</span>
          <span className="min-w-0">
            {skills.length ? skills.map((s) => s.split('/').pop()).join(', ') : 'nenhuma'}
          </span>
        </div>
        {secretCount > 0 && (
          <div className={row}>
            <span className={key}>Segredos</span>
            <span>{secretCount} token(s) no cofre do sistema</span>
          </div>
        )}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        A configuração é salva em <code>.clawos/project.yaml</code> dentro da pasta — versionável no
        git, sem os tokens.
      </p>
      <label className="mt-5 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={openChat} onChange={(e) => onOpenChat(e.target.checked)} />
        Abrir uma conversa com o {AGENT_META[defaultAgent].name} ao criar
      </label>
    </div>
  )
}
