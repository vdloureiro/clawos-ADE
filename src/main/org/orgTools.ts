import { z } from 'zod'
import { agentStateLabel, type OrgAgent } from '@shared/org'
import type { McpServerConfig } from '@shared/project'
import type { SessionRole } from '@shared/types'
import {
  describeSchedule,
  normalizeSchedule,
  OUTCOME_LABEL,
  parseDays,
  type Routine,
  type RoutineInput,
  type RoutineSchedule,
} from '@shared/routines'
import type { ClawosTool } from '../clawos/tools'
import type { OrgManager } from './OrgManager'

export interface OrgToolDeps {
  org: Pick<
    OrgManager,
    | 'overview'
    | 'team'
    | 'delegate'
    | 'assign'
    | 'message'
    | 'approveTeam'
    | 'teamAllows'
    | 'extendTeam'
    | 'teamSize'
    | 'pause'
    | 'stop'
    | 'findProject'
    | 'createProject'
    | 'reviewVerdict'
  >
  /** Papel e projeto da sessão que está chamando. */
  caller: (sessionId: string) => { role: SessionRole | null; projectId: string }
  /** O que dá para montar junto com um projeto novo (conexões e hospedagem). */
  setup?: ProjectSetup
  /** Rotinas agendadas (o maestro cria e gerencia). */
  routines?: {
    list: () => Routine[]
    save: (input: RoutineInput) => Routine
    runNow: (id: string) => Promise<Routine>
    delete: (id: string) => void
  }
  /** Pergunta ao usuário pela caixa de decisões (aprovação do plano). */
  askUser: (
    sessionId: string,
    question: { question: string; options: string[]; context?: string },
  ) => Promise<string | null>
}

/** Conexão do catálogo que pode ser ligada sem o usuário digitar nada. */
export interface SetupConnection {
  id: string
  name: string
  description: string
  /** Já vale para todos os projetos (conexão global). */
  global: boolean
}

export interface ProjectSetup {
  connections: () => SetupConnection[]
  /** Configuração da conexão para o project.yaml, ou null se ela pede dados do usuário. */
  buildConnection: (id: string) => { name: string; server: McpServerConfig } | null
  /** Domínios da hospedagem conectada, ou null sem hospedagem. */
  hosting: () => Promise<{ domains: string[] } | null>
  createSubdomain: (label: string, domain: string) => Promise<string>
  /** Cria a caixa e guarda a senha no cofre do projeto. */
  createEmail: (projectId: string, email: string) => Promise<string>
}

const APPROVE = 'Aprovar o plano'
const APPROVE_ROUTINE = 'Criar a rotina'
const APPROVE_CHANGE = 'Aprovar a mudança'

const SCHEDULE_INPUT = {
  frequency: z
    .enum(['daily', 'weekly', 'interval'])
    .describe('daily = todo dia; weekly = dias da semana escolhidos; interval = a cada N horas'),
  time: z.string().optional().describe('Horário local HH:MM (para daily e weekly)'),
  days: z
    .array(z.string())
    .optional()
    .describe('Dias da semana para weekly: seg, ter, qua, qui, sex, sab, dom'),
  every_hours: z.number().optional().describe('Intervalo em horas (para interval), de 1 a 168'),
}

/** Monta o agendamento a partir dos argumentos da ferramenta. */
function scheduleFrom(args: Record<string, unknown>): RoutineSchedule {
  const frequency = args['frequency'] as RoutineSchedule['kind']
  const time = (args['time'] as string | undefined) ?? ''
  if (frequency === 'interval')
    return normalizeSchedule({ kind: 'interval', hours: Number(args['every_hours'] ?? 0) })
  if (!time) throw new Error('Informe o horário (time) no formato HH:MM.')
  if (frequency === 'weekly')
    return normalizeSchedule({
      kind: 'weekly',
      time,
      days: parseDays((args['days'] as string[] | undefined) ?? []),
    })
  return normalizeSchedule({ kind: 'daily', time })
}

const error = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const line = (agent: OrgAgent): string =>
  `- ${agent.name}: ${agentStateLabel(agent)}` +
  (agent.report
    ? ` (último relato: ${agent.report.status} — ${agent.report.summary.slice(0, 160)})`
    : '')

/**
 * Ferramentas do organograma. O maestro despacha para os gerentes; o gerente monta o
 * plano e distribui para os agentes de função. Nenhuma delas espera o trabalho terminar:
 * quem delega fica livre, e o resultado volta depois como um "Relato".
 */
export function orgTools(deps: OrgToolDeps): {
  maestro: ClawosTool[]
  manager: ClawosTool[]
  reviewer: ClawosTool[]
} {
  const maestro: ClawosTool[] = [
    {
      name: 'org_overview',
      description:
        'O organograma agora: todos os projetos e, em cada um, o Gerente e os agentes de função, com o que cada um está fazendo. Use para descobrir de qual projeto é um pedido e para responder sobre andamento.',
      input: {},
      run: () => {
        const { projects } = deps.org.overview()
        if (projects.length === 0) return 'Nenhum projeto cadastrado no Clawos ainda.'
        return projects
          .map(
            (p) =>
              `Projeto "${p.name}":\n` +
              (p.agents.length > 0
                ? p.agents.map(line).join('\n')
                : '- (nenhum agente ainda; o Gerente surge no primeiro pedido)'),
          )
          .join('\n\n')
      },
    },
    {
      name: 'delegate',
      description:
        'Entrega um pedido ao Gerente de um projeto e volta na hora, sem esperar o trabalho. O Gerente planeja, distribui para os agentes e avisa com um "Relato" quando concluir.',
      input: {
        project: z.string().describe('Nome do projeto, como aparece no org_overview'),
        request: z
          .string()
          .describe(
            'O pedido completo e claro, com tudo que o usuário disse (o Gerente não vê esta conversa)',
          ),
      },
      run: (args) => deps.org.delegate(args['project'] as string, args['request'] as string),
    },
    {
      name: 'message_agent',
      description:
        'Manda uma mensagem a um agente de um projeto (o Gerente, se você não disser qual), para complementar ou cobrar um pedido em andamento. Não espera resposta.',
      input: {
        project: z.string().describe('Nome do projeto'),
        agent: z
          .string()
          .optional()
          .describe('Função do agente, ex.: Front-end (padrão: o Gerente)'),
        message: z.string(),
      },
      run: (args) =>
        deps.org.message(
          args['project'] as string,
          args['agent'] as string | undefined,
          args['message'] as string,
        ),
    },
  ]

  maestro.push(
    {
      name: 'pause_project',
      description:
        'Pausa ou retoma o trabalho de um projeto. Pausar interrompe os agentes e segura as filas; retomar manda continuar de onde pararam.',
      input: {
        project: z.string().describe('Nome do projeto'),
        paused: z.boolean().describe('true para pausar, false para retomar'),
      },
      run: (args) => {
        const project = deps.org.findProject(args['project'] as string)
        deps.org.pause(project.id, args['paused'] as boolean)
        return args['paused']
          ? `Projeto "${project.name}" pausado.`
          : `Projeto "${project.name}" retomado.`
      },
    },
    {
      name: 'project_options',
      description:
        'O que dá para deixar pronto junto com um projeto novo: as conexões (MCPs) que podem ser ligadas sem pedir nada ao usuário, as que já valem para todos os projetos, e os domínios disponíveis para criar subdomínio e e-mail. Consulte antes de `create_project`.',
      input: {},
      run: async () => {
        const setup = deps.setup
        if (!setup) return 'Nenhuma opção extra disponível: crie o projeto só com o nome.'
        const connections = setup.connections()
        const hosting = await setup.hosting().catch(() => null)
        const list = (items: typeof connections) =>
          items.map((c) => `- ${c.id}: ${c.description}`).join('\n') || '- (nenhuma)'
        return [
          'Conexões que já valem para todos os projetos (não precisa pedir):',
          list(connections.filter((c) => c.global)),
          '',
          'Conexões que podem ser ligadas no projeto novo (parâmetro `connections`, pelo id):',
          list(connections.filter((c) => !c.global)),
          '',
          hosting
            ? `Hospedagem (cPanel) conectada. Domínios para subdomínio e e-mail: ${hosting.domains.join(', ') || 'nenhum'}.`
            : 'Hospedagem (cPanel) não conectada: não dá para criar subdomínio nem e-mail junto com o projeto.',
          'Outras conexões (as que pedem chave, como Supabase ou Stripe) o Gerente liga depois, pedindo a chave ao usuário pelo campo seguro.',
        ].join('\n')
      },
    },
    {
      name: 'create_project',
      description:
        'Cria um projeto novo no Clawos, completo, com UMA autorização do usuário: a pasta (ou o clone de um repositório), as conexões, o subdomínio e o e-mail (se a hospedagem estiver conectada), a equipe pronta e o primeiro pedido já entregue ao Gerente. Use quando o usuário pedir um projeto novo, ou quando um pedido não couber em nenhum projeto existente. Proponha tudo de uma vez: o usuário vê a proposta inteira e aprova ou ajusta.',
      input: {
        name: z.string().describe('Nome do projeto, curto e claro'),
        reason: z.string().describe('O que é o projeto e por que criá-lo, em uma ou duas frases'),
        git_url: z
          .string()
          .optional()
          .describe('Link do repositório a clonar, se o projeto já existe no Git'),
        connections: z
          .array(z.string())
          .optional()
          .describe(
            'Ids de conexões a ligar no projeto (veja project_options), só as que fazem sentido',
          ),
        subdomain: z
          .string()
          .optional()
          .describe(
            'Subdomínio a criar, completo: app.exemplo.com (o domínio precisa estar no project_options)',
          ),
        email: z
          .string()
          .optional()
          .describe('Caixa de e-mail a criar, completa: contato@exemplo.com'),
        first_request: z
          .string()
          .optional()
          .describe(
            'O primeiro pedido para o Gerente do projeto: o que construir, com a stack e os detalhes que o usuário deu',
          ),
      },
      run: async (args, caller) => {
        const name = (args['name'] as string).trim()
        const gitUrl = (args['git_url'] as string | undefined)?.trim() || undefined
        const ids = [...new Set((args['connections'] as string[] | undefined) ?? [])]
        const subdomain =
          (args['subdomain'] as string | undefined)?.trim().toLowerCase() || undefined
        const email = (args['email'] as string | undefined)?.trim().toLowerCase() || undefined
        const first = (args['first_request'] as string | undefined)?.trim() || undefined

        // Confere tudo antes de perguntar: o usuário só aprova uma proposta que dá para cumprir.
        const available = deps.setup?.connections() ?? []
        const unknown = ids.filter((id) => !available.some((c) => c.id === id && !c.global))
        if (unknown.length > 0)
          return `Conexões indisponíveis: ${unknown.join(', ')}. Use os ids do project_options (as globais já valem e as que pedem chave ficam para o Gerente).`
        let sub: { label: string; domain: string } | undefined
        if (subdomain || email) {
          const hosting = await deps.setup?.hosting().catch(() => null)
          if (!hosting)
            return 'A hospedagem (cPanel) não está conectada: proponha o projeto sem subdomínio e sem e-mail.'
          const owns = (host: string) =>
            hosting.domains.find((d) => host.endsWith(`.${d}`) || host === d)
          if (subdomain) {
            const domain = hosting.domains.find((d) => subdomain.endsWith(`.${d}`))
            if (!domain)
              return `O subdomínio ${subdomain} não é de nenhum domínio da hospedagem (${hosting.domains.join(', ')}).`
            sub = { label: subdomain.slice(0, -domain.length - 1), domain }
          }
          if (email && !owns(email.split('@')[1] ?? ''))
            return `O e-mail ${email} não é de nenhum domínio da hospedagem (${hosting.domains.join(', ')}).`
        }

        const proposal = [
          args['reason'] as string,
          '',
          gitUrl
            ? `• Pasta: clone de ${gitUrl}, na pasta do Clawos`
            : '• Pasta: nova, na pasta do Clawos, com repositório git',
          '• Autonomia: autônomo com limites (pagamentos novos e exclusões sem volta pedem aprovação)',
          ids.length > 0
            ? `• Conexões: ${ids.map((id) => available.find((c) => c.id === id)!.name).join(', ')}`
            : '',
          subdomain ? `• Subdomínio: ${subdomain}` : '',
          email ? `• E-mail: ${email} (a senha vai para o cofre do projeto)` : '',
          first ? `• Primeiro pedido para o Gerente: ${first}` : '',
        ]
          .filter((line) => line !== '')
          .join('\n')
        const answer = await deps.askUser(caller.sessionId, {
          question: `Criar o projeto "${name}"?`,
          context: proposal,
          options: ['Criar projeto', 'Não criar'],
        })
        if (answer !== 'Criar projeto')
          return answer === null || answer === 'Não criar'
            ? `O usuário não autorizou criar o projeto "${name}".`
            : `O usuário pediu ajustes na proposta: ${answer}\nAjuste e proponha de novo com create_project.`

        const servers = Object.fromEntries(
          ids.map((id) => {
            const built = deps.setup!.buildConnection(id)!
            return [built.name, built.server]
          }),
        )
        const project = await deps.org.createProject(name, gitUrl, servers)
        const done = [`Projeto "${project.name}" criado em ${project.path}.`]
        if (ids.length > 0) done.push(`Conexões ligadas: ${ids.join(', ')}.`)
        // A partir daqui cada passo é independente: uma falha é relatada e o resto segue.
        const step = async (label: string, run: () => Promise<string>) => {
          try {
            done.push(await run())
          } catch (error) {
            done.push(`FALHOU ${label}: ${String((error as Error)?.message ?? error)}`)
          }
        }
        if (sub)
          await step('criar o subdomínio', () => deps.setup!.createSubdomain(sub.label, sub.domain))
        if (email) await step('criar o e-mail', () => deps.setup!.createEmail(project.id, email))
        if (first)
          await step('entregar o primeiro pedido', () => deps.org.delegate(project.id, first))
        else done.push('Use `delegate` para entregar o primeiro pedido ao Gerente dele.')
        return done.join('\n')
      },
    },
    {
      name: 'stop_project',
      description:
        'Encerra o trabalho em andamento de um projeto: para os agentes e descarta o que estava na fila. Use quando o usuário desistir de um pedido.',
      input: { project: z.string().describe('Nome do projeto') },
      run: (args) => {
        const project = deps.org.findProject(args['project'] as string)
        deps.org.stop(project.id)
        return `Trabalho do projeto "${project.name}" encerrado. Os agentes pararam e as filas foram esvaziadas.`
      },
    },
  )

  if (deps.routines) maestro.push(...routineTools(deps, deps.routines))

  const manager: ClawosTool[] = [
    {
      name: 'team',
      description:
        'Os agentes de função que já existem neste projeto e o que cada um está fazendo. Reaproveite as funções existentes ao distribuir tarefas.',
      input: {},
      run: (_args, caller) => {
        const team = deps.org.team(deps.caller(caller.sessionId).projectId)
        const others = team.filter((a) => a.role === 'agent')
        return others.length > 0
          ? others.map(line).join('\n')
          : 'Ainda não há agentes de função neste projeto. `assign` cria o primeiro.'
      },
    },
    {
      name: 'propose_plan',
      description:
        'Mostra o plano de um pedido maior ao usuário e espera a aprovação (aparece na caixa de decisões do Clawos). Chame antes de distribuir tarefas. Se a resposta trouxer ajustes, refaça o plano e proponha de novo.',
      input: {
        request: z.string().describe('O pedido, em uma linha'),
        plan: z
          .string()
          .describe('O plano: o que será feito, por qual função, em que ordem. Curto e concreto.'),
        roles: z
          .array(z.string())
          .describe(
            'As funções (agentes) que o plano usa, ex.: ["Front-end", "Testes"]. É o time que será aprovado.',
          ),
      },
      run: async (args, caller) => {
        const roles = (args['roles'] as string[] | undefined) ?? []
        const answer = await deps.askUser(caller.sessionId, {
          question: `Aprovar o plano? ${args['request'] as string}`,
          context:
            `${args['plan'] as string}\n\nTime: ${roles.length > 0 ? roles.join(', ') : 'só o gerente'}` +
            ` (${roles.length} agente${roles.length === 1 ? '' : 's'}).`,
          options: [APPROVE, 'Não fazer'],
        })
        if (answer === null) return 'O usuário não respondeu (a conversa foi encerrada).'
        if (answer === APPROVE) {
          deps.org.approveTeam(deps.caller(caller.sessionId).projectId, roles)
          return 'Plano aprovado. Distribua as tarefas com `assign`, só para as funções do plano.'
        }
        if (answer === 'Não fazer')
          return 'O usuário decidiu não fazer. Não distribua nada; avise com `report_status` (blocked) que o pedido foi cancelado pelo usuário.'
        return `O usuário pediu ajustes no plano: ${answer}\nRefaça o plano e chame propose_plan de novo.`
      },
    },
    {
      name: 'assign',
      description:
        'Entrega uma tarefa ao agente fixo de uma função deste projeto (cria o agente se a função ainda não existe) e volta na hora. O relato dele chega depois, como uma mensagem "Relato".',
      input: {
        role: z
          .string()
          .describe('Função do agente, curta e estável: Front-end, Back-end, Testes, Revisor…'),
        task: z
          .string()
          .describe(
            'A tarefa completa: o que fazer, onde, e como saber que terminou (o agente não vê esta conversa)',
          ),
      },
      run: async (args, caller) => {
        const role = args['role'] as string
        const { projectId } = deps.caller(caller.sessionId)
        // Trava contra descontrole: função fora do time aprovado precisa do usuário.
        if (!deps.org.teamAllows(projectId, role)) {
          const size = deps.org.teamSize(projectId)
          const answer = await deps.askUser(caller.sessionId, {
            question: `Acrescentar o agente de ${role} ao time?`,
            context: `O gerente quer chamar uma função além do time em andamento (${size} agente${size === 1 ? '' : 's'}). Cada agente a mais consome o limite da sua assinatura.`,
            options: ['Permitir', 'Não acrescentar'],
          })
          if (answer !== 'Permitir')
            return `O usuário não liberou o agente de ${role}. Siga com o time atual ou proponha um novo plano com propose_plan.`
          deps.org.extendTeam(projectId, role)
        }
        return deps.org.assign(caller.sessionId, role, args['task'] as string)
      },
    },
  ]

  const reviewer: ClawosTool[] = [
    {
      name: 'review_verdict',
      description:
        'Registra o seu parecer sobre a entrega em revisão. `approved`: cumpre o pedido e a definição de pronto; ela é liberada para o usuário. `changes`: falta algo; os pontos vão para o Gerente corrigir. Sem este parecer a entrega fica retida.',
      input: {
        verdict: z.enum(['approved', 'changes']),
        notes: z
          .string()
          .describe(
            'approved: o que você conferiu, em poucas linhas. changes: cada ponto a corrigir, objetivo e verificável.',
          ),
      },
      run: (args, caller) =>
        deps.org.reviewVerdict(
          caller.sessionId,
          args['verdict'] as 'approved' | 'changes',
          args['notes'] as string,
        ),
    },
  ]

  return { maestro, manager, reviewer }
}

/**
 * Rotinas agendadas, pelo maestro. Criar (ou mudar o que a rotina faz) pede a aprovação do
 * usuário: ela vai trabalhar sem ninguém olhando. Pausar, religar e rodar agora não pedem.
 */
function routineTools(
  deps: OrgToolDeps,
  routines: NonNullable<OrgToolDeps['routines']>,
): ClawosTool[] {
  const find = (ref: string): Routine => {
    const all = routines.list()
    const wanted = ref.trim().toLowerCase()
    const found =
      all.find((r) => r.id === ref) ??
      all.find((r) => r.title.toLowerCase() === wanted) ??
      all.find((r) => r.title.toLowerCase().includes(wanted))
    if (!found)
      throw new Error(
        `Rotina não encontrada: "${ref}". Rotinas: ${all.map((r) => r.title).join(', ') || 'nenhuma'}.`,
      )
    return found
  }
  const projectName = (id: string): string => {
    try {
      return deps.org.findProject(id).name
    } catch {
      return 'projeto removido'
    }
  }

  return [
    {
      name: 'list_routines',
      description:
        'Lista as rotinas agendadas (trabalhos que rodam sozinhos num horário recorrente): projeto, horário, se está ligada e o resultado da última execução.',
      input: {},
      run: () => {
        const all = routines.list()
        if (all.length === 0) return 'Nenhuma rotina agendada.'
        return all
          .map(
            (r) =>
              `- "${r.title}" (${projectName(r.projectId)}): ${describeSchedule(r.schedule).toLowerCase()}, ${r.enabled ? 'ligada' : 'pausada'}` +
              (r.lastOutcome
                ? `; última execução: ${OUTCOME_LABEL[r.lastOutcome].toLowerCase()}`
                : '') +
              `\n  Pedido: ${r.prompt.slice(0, 200)}`,
          )
          .join('\n')
      },
    },
    {
      name: 'create_routine',
      description:
        'Agenda um trabalho recorrente: na hora marcada, o Clawos entrega o pedido ao Gerente do projeto, sem ninguém pedir. Use quando o usuário quiser algo "todo dia", "toda segunda", "a cada N horas". O usuário aprova a rotina antes de ela valer. As rotinas só rodam com o Clawos aberto.',
      input: {
        project: z.string().describe('Nome do projeto'),
        title: z.string().describe('Título curto da rotina, ex.: "Erros do PostHog"'),
        request: z
          .string()
          .describe(
            'O pedido que o Gerente recebe a cada execução, completo e autossuficiente: o que verificar e o que fazer com o que encontrar',
          ),
        ...SCHEDULE_INPUT,
      },
      run: async (args, caller) => {
        let schedule: RoutineSchedule
        let project
        try {
          project = deps.org.findProject(args['project'] as string)
          schedule = scheduleFrom(args)
        } catch (e) {
          return error(e)
        }
        const title = (args['title'] as string).trim()
        const request = (args['request'] as string).trim()
        const answer = await deps.askUser(caller.sessionId, {
          question: `Criar a rotina "${title}" no projeto "${project.name}"?`,
          options: [APPROVE_ROUTINE, 'Não criar'],
          context: [
            `• Quando: ${describeSchedule(schedule).toLowerCase()}`,
            `• Pedido ao Gerente: ${request}`,
            '',
            'Ela roda sozinha, dentro da autonomia do projeto, e o resultado de cada execução chega em Decisões.',
          ].join('\n'),
        })
        if (answer === null) return 'O usuário não respondeu. A rotina não foi criada.'
        if (answer !== APPROVE_ROUTINE)
          return `O usuário não aprovou a rotina como proposta. Resposta dele: ${answer}`
        try {
          const routine = routines.save({
            projectId: project.id,
            title,
            prompt: request,
            schedule,
            enabled: true,
          })
          return `Rotina "${routine.title}" criada: ${describeSchedule(routine.schedule).toLowerCase()}, no projeto "${project.name}".`
        } catch (e) {
          return error(e)
        }
      },
    },
    {
      name: 'update_routine',
      description:
        'Altera uma rotina: pausar ou religar (`enabled`), mudar o horário, o pedido ou o título, ou apagar (`delete`). Pausar e religar valem na hora; mudar o que ela faz, o horário ou apagar pede a aprovação do usuário.',
      input: {
        routine: z.string().describe('Título da rotina (veja list_routines)'),
        enabled: z.boolean().optional().describe('false pausa, true religa'),
        title: z.string().optional(),
        request: z.string().optional().describe('Novo pedido ao Gerente'),
        frequency: SCHEDULE_INPUT.frequency.optional(),
        time: SCHEDULE_INPUT.time,
        days: SCHEDULE_INPUT.days,
        every_hours: SCHEDULE_INPUT.every_hours,
        delete: z.boolean().optional().describe('true apaga a rotina'),
      },
      run: async (args, caller) => {
        let current: Routine
        let schedule: RoutineSchedule
        try {
          current = find(args['routine'] as string)
          schedule = args['frequency'] ? scheduleFrom(args) : current.schedule
        } catch (e) {
          return error(e)
        }
        const remove = args['delete'] === true
        const title = (args['title'] as string | undefined)?.trim() || current.title
        const prompt = (args['request'] as string | undefined)?.trim() || current.prompt
        const enabled = (args['enabled'] as boolean | undefined) ?? current.enabled
        const scheduleChanged = JSON.stringify(schedule) !== JSON.stringify(current.schedule)
        if (remove || scheduleChanged || prompt !== current.prompt) {
          const answer = await deps.askUser(caller.sessionId, {
            question: remove
              ? `Apagar a rotina "${current.title}"?`
              : `Alterar a rotina "${current.title}"?`,
            options: [APPROVE_CHANGE, 'Deixar como está'],
            context: remove
              ? 'A rotina e o histórico dela são apagados.'
              : [
                  scheduleChanged
                    ? `• Quando: ${describeSchedule(schedule).toLowerCase()} (antes: ${describeSchedule(current.schedule).toLowerCase()})`
                    : '',
                  prompt !== current.prompt ? `• Novo pedido ao Gerente: ${prompt}` : '',
                ]
                  .filter(Boolean)
                  .join('\n'),
          })
          if (answer !== APPROVE_CHANGE)
            return `O usuário não aprovou a mudança. Resposta dele: ${answer ?? 'sem resposta'}`
        }
        try {
          if (remove) {
            routines.delete(current.id)
            return `Rotina "${current.title}" apagada.`
          }
          const saved = routines.save({ ...current, title, prompt, schedule, enabled })
          return `Rotina "${saved.title}": ${describeSchedule(saved.schedule).toLowerCase()}, ${saved.enabled ? 'ligada' : 'pausada'}.`
        } catch (e) {
          return error(e)
        }
      },
    },
    {
      name: 'run_routine',
      description:
        'Roda uma rotina agora, fora do horário: entrega o pedido dela ao Gerente do projeto. Não muda a próxima execução agendada.',
      input: { routine: z.string().describe('Título da rotina') },
      run: async (args) => {
        try {
          const routine = await routines.runNow(find(args['routine'] as string).id)
          return routine.lastOutcome === 'delivered'
            ? `Rotina "${routine.title}" entregue ao Gerente. O relato chega quando ele terminar.`
            : `A rotina "${routine.title}" não rodou agora (${OUTCOME_LABEL[routine.lastOutcome ?? 'error'].toLowerCase()}).`
        } catch (e) {
          return error(e)
        }
      },
    },
  ]
}
