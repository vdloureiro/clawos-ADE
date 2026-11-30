import { z } from 'zod'
import { agentStateLabel, type OrgAgent } from '@shared/org'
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
  >
  /** Papel e projeto da sessão que está chamando. */
  caller: (sessionId: string) => { role: SessionRole | null; projectId: string }
  /** Pergunta ao usuário pela caixa de decisões (aprovação do plano). */
  askUser: (
    sessionId: string,
    question: { question: string; options: string[]; context?: string },
  ) => Promise<string | null>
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
export function orgTools(deps: OrgToolDeps): { maestro: ClawosTool[]; manager: ClawosTool[] } {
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
      name: 'create_project',
      description:
        'Cria um projeto novo no Clawos: a pasta (na pasta padrão dos projetos) ou o clone de um repositório, já com a equipe pronta para receber pedidos. Use quando o usuário pedir, ou quando um pedido não couber em nenhum projeto existente. O Clawos pede a autorização do usuário antes de criar.',
      input: {
        name: z.string().describe('Nome do projeto, curto e claro'),
        git_url: z
          .string()
          .optional()
          .describe('Link do repositório a clonar, se o projeto já existe no Git'),
        reason: z
          .string()
          .describe('Por que vale criar este projeto, em uma frase, para o usuário'),
      },
      run: async (args, caller) => {
        const name = (args['name'] as string).trim()
        const gitUrl = (args['git_url'] as string | undefined)?.trim() || undefined
        const answer = await deps.askUser(caller.sessionId, {
          question: `Criar o projeto "${name}"?`,
          context:
            `${args['reason'] as string}\n` +
            (gitUrl
              ? `O repositório ${gitUrl} será clonado para a pasta do Clawos.`
              : 'Uma pasta nova será criada na pasta do Clawos.'),
          options: ['Criar projeto', 'Não criar'],
        })
        if (answer !== 'Criar projeto')
          return answer === null || answer === 'Não criar'
            ? `O usuário não autorizou criar o projeto "${name}".`
            : `O usuário respondeu: ${answer}\nAjuste e, se fizer sentido, proponha de novo.`
        const project = await deps.org.createProject(name, gitUrl)
        return `Projeto "${project.name}" criado em ${project.path}. Use \`delegate\` para entregar o primeiro pedido ao Gerente dele.`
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

  return { maestro, manager }
}
