import { z } from 'zod'
import { AGENT_IDS } from './agents'

/**
 * Política de autonomia do projeto (`autonomy` no project.yaml).
 *
 * - `supervised`: o agente pede autorização antes de agir, como sempre foi.
 * - `limited`: o agente trabalha sozinho; o Clawos aprova as ações na hora e só para
 *   para perguntar no que é sensível (pagamento novo, exclusão sem volta, expor chaves).
 * - `free`: sem perguntas. As regras seguem como instrução, mas nada é barrado.
 */
export const AUTONOMY_LEVELS = ['supervised', 'limited', 'free'] as const
export type AutonomyLevel = (typeof AUTONOMY_LEVELS)[number]

export const autonomySchema = z.object({
  level: z.enum(AUTONOMY_LEVELS).optional(),
  /** Definição de pronto: o que precisa ser verdade para a tarefa estar entregue. */
  done: z.array(z.string()).optional(),
  /** Regras extras do usuário para "sempre pedir aprovação" (texto livre). */
  alwaysAsk: z.array(z.string()).optional(),
  /**
   * Revisão antes da entrega: um agente Revisor confere o que o gerente entregou contra a
   * definição de pronto antes de chegar ao usuário. Padrão: ligada nos níveis autônomos.
   */
  review: z.boolean().optional(),
  /** Qual agente faz a revisão (padrão: o mesmo do gerente, numa conversa nova). */
  reviewer: z.enum(AGENT_IDS).optional(),
  /** Quantas vezes o Clawos manda o agente continuar sozinho (0 desliga). Padrão: 3. */
  maxContinuations: z.number().int().min(0).max(10).optional(),
})
export type AutonomyConfig = z.infer<typeof autonomySchema>

export const DEFAULT_MAX_CONTINUATIONS = 3

/** A entrega deste projeto passa pelo Revisor? */
export function reviewEnabled(config: AutonomyConfig | undefined): boolean {
  if (config?.review !== undefined) return config.review
  return config?.level === 'limited' || config?.level === 'free'
}

/** Sugestões para a definição de pronto (a tela mostra como caixas de marcar). */
export const DONE_PRESETS = [
  'Os testes passam',
  'O build e a checagem de tipos passam sem erro',
  'As alterações estão em um commit com mensagem clara',
  'Foi conferido rodando de verdade (não só pelos testes)',
  'Está publicado em homologação',
  'Está publicado em produção',
] as const

export const LEVEL_LABEL: Record<AutonomyLevel, { name: string; description: string }> = {
  supervised: {
    name: 'Supervisionado',
    description: 'O agente pede autorização antes de editar arquivos e rodar comandos.',
  },
  limited: {
    name: 'Autônomo com limites',
    description:
      'O agente trabalha sozinho. Só para para pedir aprovação em pagamentos novos, exclusões sem volta e comandos que exporiam chaves.',
  },
  free: {
    name: 'Livre',
    description: 'O agente não pede autorização para nada. As regras valem só como orientação.',
  },
}

// ---------------------------------------------------------------------------
// Classificador de ações (nível "autônomo com limites")

export interface ActionInfo {
  /** Título do pedido (para o Bash do Claude, é o próprio comando). */
  title: string
  /** Tipo da ferramenta no ACP: edit, execute, delete, fetch… */
  kind?: string | null
  /** Entrada bruta da ferramenta (comando, SQL, argumentos do MCP). */
  input?: unknown
  /** Arquivos afetados. */
  paths?: string[]
  /** Pasta da conversa. */
  cwd: string
}

export type ActionDecision = { decision: 'allow' } | { decision: 'ask'; reason: string }

/** Pastas que se regeneram: apagar não perde nada. */
const DISPOSABLE =
  /^(\.\/)?(node_modules|dist|build|out|\.next|\.nuxt|\.turbo|\.cache|\.parcel-cache|coverage|tmp|temp|\.vite|target|__pycache__|\.pytest_cache|\.venv|venv)(\/|$)/

/**
 * Sinais de cobrança nova. Termos escolhidos para não esbarrar no dia a dia de código
 * (`git checkout`, um arquivo `billing.ts`): só verbos de compra e contratação.
 */
const PAYMENT =
  /(?<![a-z])(purchase|checkout[-_. ]?sessions?|billing[-_. ]?(upgrade|plan|subscribe)|subscri(be|ptions?)[-_. ]?(create|new|add)|subscriptions?\s+create|upgrade[-_ ]?plan|create[-_ ]?(order|charge|payment|subscription|invoice)|(order|charge|invoice)s?[-_ ](create|confirm|pay)|register[-_ ]?(new[-_ ]?)?domain|domains?[-_ ]?(purchase|register|renew)|comprar|contratar|assinatura[-_ ]nova|pagamento)/i

/** Tipos de ferramenta que só mexem em arquivos: não geram cobrança. */
const FILE_KINDS = new Set(['edit', 'read', 'search', 'delete', 'move', 'think'])

const IRREVERSIBLE: [RegExp, string][] = [
  [
    /\bgit\s+push\b[^|;&]*(\s--force\b|\s-f\b|\s--force-with-lease\b|\s\+\S)/,
    'git push forçado reescreve o histórico remoto',
  ],
  [/\bgit\s+push\b[^|;&]*(\s--delete\b|\s-d\b|\s:\S)/, 'apaga uma branch ou tag no remoto'],
  [/\bgit\s+clean\b[^|;&]*\s-\w*[fdx]/, 'git clean apaga arquivos que não estão no git'],
  [
    /\b(drop\s+(table|database|schema|index|view)|truncate\s+(table\s+)?\w|delete\s+from\s+\w)/i,
    'apaga dados do banco',
  ],
  [
    /\b(dropdb|supabase\s+db\s+reset|prisma\s+migrate\s+reset|prisma\s+db\s+push\b[^|;&]*--force-reset|rails\s+db:(drop|reset)|artisan\s+migrate:(fresh|reset))\b/i,
    'recria o banco e apaga os dados',
  ],
  [
    /\bterraform\s+destroy\b|\bpulumi\s+destroy\b|\bkubectl\s+delete\b|\bhelm\s+uninstall\b/i,
    'destrói infraestrutura',
  ],
  [
    /\bdocker\s+(volume\s+(rm|prune)|system\s+prune\b[^|;&]*(-a\b[^|;&]*--volumes|--volumes))/i,
    'apaga volumes do Docker (dados)',
  ],
  [
    /\b(gh\s+repo\s+delete|npm\s+unpublish|vercel\s+(rm|remove)\b|railway\s+(delete|down)\b|fly(ctl)?\s+(apps\s+)?destroy|heroku\s+apps:destroy|aws\s+s3\s+(rb|rm)\b|gsutil\s+(rm|rb)\b)/i,
    'apaga um recurso publicado',
  ],
  [/\b(mkfs|diskutil\s+erase|dd\s+if=)\b|>\s*\/dev\/(sd|disk|nvme)/i, 'apaga um disco'],
]

const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|SENHA|CREDENTIAL|PRIVATE)/i

const EXPOSES_SECRETS: [RegExp, string][] = [
  [
    /(^|[;&|(]\s*)(printenv|env)\s*($|[|;&>)])/m,
    'lista todas as variáveis de ambiente, incluindo chaves',
  ],
  [
    /\b(cat|less|more|head|tail|bat|nl|strings|xxd|base64|grep|rg|awk|sed|open|code|pbcopy\s*<)\b[^|;&]*(^|[\s/"'=])\.env(\.[\w.-]+)?(\s|$|["'])/m,
    'mostra o conteúdo de um arquivo .env',
  ],
  [
    /\bsecurity\s+find-(generic|internet)-password\b|\b(cat|less|head|tail)\b[^|;&]*(id_rsa|id_ed25519|\.pem\b|\.aws\/credentials|\.netrc|\.npmrc)/,
    'mostra credenciais do computador',
  ],
]

function commandOf(action: ActionInfo): string {
  const input = action.input
  if (input && typeof input === 'object') {
    const command = (input as Record<string, unknown>)['command']
    if (typeof command === 'string') return command
    if (Array.isArray(command)) return command.join(' ')
  }
  return action.title
}

/** Texto completo para as buscas: comando + argumentos (SQL de um MCP, por exemplo). */
function haystack(action: ActionInfo): string {
  const extra = (): string => {
    try {
      return action.input === undefined ? '' : JSON.stringify(action.input)
    } catch {
      return ''
    }
  }
  return `${action.title}\n${commandOf(action)}\n${extra()}`.slice(0, 20_000)
}

const isInside = (cwd: string, path: string): boolean => {
  const root = cwd.replace(/\/+$/, '')
  return path === root || path.startsWith(`${root}/`)
}

/** `rm` recursivo: sem volta, a não ser que só remova pastas que se regeneram. */
function riskyRm(command: string, cwd: string): string | null {
  for (const part of command.split(/&&|\|\||[;|\n]/)) {
    const match = /(?:^|\s)(?:sudo\s+)?rm\s+(.*)$/.exec(part.trim())
    if (!match) continue
    const args = match[1]!.split(/\s+/).filter(Boolean)
    const flags = args.filter((a) => /^-/.test(a)).join('')
    const targets = args.filter((a) => !/^-/.test(a)).map((a) => a.replace(/^["']|["']$/g, ''))
    for (const target of targets) {
      const outside =
        target.startsWith('~') ||
        target.includes('..') ||
        target.includes('$') ||
        (target.startsWith('/') && !isInside(cwd, target))
      if (outside) return `apaga arquivos fora da pasta do projeto (${target})`
    }
    if (!/[rR]/.test(flags)) continue
    const risky = targets.filter((t) => {
      const rel = t.startsWith('/') ? t.slice(cwd.replace(/\/+$/, '').length + 1) : t
      return rel === '' || rel === '.' || rel === '*' || !DISPOSABLE.test(rel)
    })
    if (risky.length > 0) return `apaga pastas inteiras sem volta (${risky.slice(0, 3).join(', ')})`
  }
  return null
}

/** Uma variável com cara de chave sendo impressa: `echo $STRIPE_SECRET_KEY`. */
function echoesSecret(command: string): boolean {
  const match = /\b(echo|printf)\b[^|;&]*\$\{?([A-Za-z_][A-Za-z0-9_]*)/.exec(command)
  return Boolean(match && SECRET_NAME.test(match[2]!))
}

/**
 * Decide se uma ação roda sozinha ou precisa de aprovação, no nível "autônomo com
 * limites". Na dúvida, pergunta: um falso positivo custa um clique; um falso negativo
 * pode custar dinheiro ou dados.
 */
export function classifyAction(action: ActionInfo, extraRules: string[] = []): ActionDecision {
  const command = commandOf(action)
  const text = haystack(action)

  for (const [pattern, reason] of EXPOSES_SECRETS)
    if (pattern.test(command)) return { decision: 'ask', reason: `Expõe chaves: ${reason}` }
  if (echoesSecret(command))
    return { decision: 'ask', reason: 'Expõe chaves: imprime o valor de uma variável secreta' }

  // Escrever um arquivo que contém "DROP TABLE" não apaga nada: só o que executa conta.
  const executes = !FILE_KINDS.has(action.kind ?? '')
  if (executes)
    for (const [pattern, reason] of IRREVERSIBLE)
      if (pattern.test(text)) return { decision: 'ask', reason: `Sem volta: ${reason}` }
  const rm = riskyRm(command, action.cwd)
  if (rm) return { decision: 'ask', reason: `Sem volta: ${rm}` }
  if (action.kind === 'delete') {
    const outside = (action.paths ?? []).filter(
      (p) => p.startsWith('/') && !isInside(action.cwd, p),
    )
    if (outside.length > 0)
      return {
        decision: 'ask',
        reason: `Sem volta: apaga arquivos fora do projeto (${outside[0]})`,
      }
  }

  if (executes && PAYMENT.test(text))
    return { decision: 'ask', reason: 'Pode gerar cobrança: contratação, compra ou pagamento' }

  // Regras do usuário: palavras ou trechos que, se aparecerem na ação, pedem aprovação.
  for (const rule of extraRules) {
    const needle = rule.trim().toLowerCase()
    if (needle.length >= 3 && text.toLowerCase().includes(needle))
      return { decision: 'ask', reason: `Regra do projeto: "${rule.trim()}"` }
  }
  return { decision: 'allow' }
}

// ---------------------------------------------------------------------------
// Instruções para o agente

/** Texto que entra na instrução de sistema da conversa conforme a política do projeto. */
export function autonomyInstructions(config: AutonomyConfig | undefined): string | undefined {
  const level = config?.level
  if (!level || level === 'supervised') return doneBlock(config)
  const lines = [
    'Autonomia (regras do Clawos para este projeto):',
    '- Trabalhe até o fim sem pedir confirmação para passos normais (editar, rodar comandos, testar, commitar, publicar). Não termine o turno perguntando "posso continuar?" ou "quer que eu publique?": continue.',
    '- PARE e peça aprovação antes de qualquer coisa que gere cobrança nova: contratar serviço ou ferramenta ainda não conectada, subir de plano, comprar domínio ou créditos. Usar o que já está conectado e pago não precisa de aprovação. Se não der para saber se gera cobrança, pergunte.',
    '- PARE e peça aprovação antes de apagar dados ou fazer qualquer exclusão sem volta (banco, arquivos fora do git, caixas de e-mail, histórico com push forçado).',
    '- Publicar em produção é permitido quando há como reverter (versão anterior disponível). Se não houver como voltar atrás, peça aprovação. Alterar DNS é permitido.',
    ...(config?.alwaysAsk ?? [])
      .filter((r) => r.trim())
      .map((r) => `- Peça aprovação também quando: ${r.trim()}`),
    '- Quando uma decisão for realmente do usuário, pergunte com a ferramenta `ask_user` do MCP `clawos` (com opções prontas) e continue assim que a resposta chegar. Não encerre o turno com a pergunta em texto.',
    '- Ao concluir um pedido que envolveu trabalho (não uma simples pergunta), chame a ferramenta `report_status` do MCP `clawos`: `done` com o resumo do que foi entregue e conferido; `blocked` quando algo impede de continuar; `need_user` só quando precisar que o usuário faça algo fora do Clawos.',
  ]
  return [lines.join('\n'), doneBlock(config)].filter(Boolean).join('\n\n')
}

function doneBlock(config: AutonomyConfig | undefined): string | undefined {
  const done = (config?.done ?? []).map((d) => d.trim()).filter(Boolean)
  if (done.length === 0) return undefined
  return [
    'Definição de pronto deste projeto — uma tarefa só está entregue quando TUDO abaixo é verdade (confira cada item antes de dizer que terminou):',
    ...done.map((d) => `- ${d}`),
  ].join('\n')
}

/**
 * O turno acabou: o Clawos manda continuar sozinho? `continue` = sim; `limit` = já mandou
 * o máximo de vezes (avisa o usuário); `none` = não é o caso.
 */
export function continuationDecision(turn: {
  autonomy: AutonomyConfig | undefined
  /** Motivo do fim do turno no ACP (`end_turn`, `cancelled`, …). */
  stopReason: string
  /** O turno editou arquivos ou rodou comandos (não foi só uma resposta). */
  worked: boolean
  /** O agente chamou `report_status` neste turno. */
  reported: boolean
  /** Continuações automáticas já feitas desde a última mensagem do usuário. */
  count: number
  /** Já há uma mensagem na fila para esta conversa. */
  queued: boolean
}): 'continue' | 'limit' | 'none' {
  const level = turn.autonomy?.level
  if (turn.stopReason !== 'end_turn' || (level !== 'limited' && level !== 'free')) return 'none'
  if (!turn.worked || turn.reported || turn.queued) return 'none'
  const max = turn.autonomy?.maxContinuations ?? DEFAULT_MAX_CONTINUATIONS
  if (max === 0) return 'none'
  return turn.count >= max ? 'limit' : 'continue'
}

/** Mensagem que o Clawos manda quando o agente para sem informar o estado. */
export function continuationPrompt(config: AutonomyConfig | undefined): string {
  const done = (config?.done ?? []).map((d) => d.trim()).filter(Boolean)
  return [
    'Mensagem automática do Clawos: você encerrou o turno sem informar o estado da tarefa.',
    done.length > 0
      ? `Confira a definição de pronto (${done.join('; ')}). Se falta algo, continue trabalhando até cumprir.`
      : 'Se ainda falta algo para concluir o que foi pedido, continue trabalhando.',
    'Quando terminar, chame `report_status` com `done` e o resumo. Se depende de uma decisão do usuário, chame `report_status` com `need_user` e a pergunta. Não responda só com texto.',
  ].join(' ')
}
