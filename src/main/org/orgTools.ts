import { z } from 'zod'
import { agentStateLabel, type OrgAgent } from '@shared/org'
import type { McpServerConfig } from '@shared/project'
import type { SessionRole } from '@shared/types'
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
