import { z } from 'zod'
import type { StatusReport } from '@shared/chat'
import type { SecretOutcome, SecretScope } from '@shared/types'

/** Nome reservado do MCP interno em toda sessão. */
export const CLAWOS_MCP_NAME = 'clawos'

/**
 * O pedido de permissão é para uma ferramenta do próprio Clawos? (título que o Claude dá:
 * `mcp__clawos__request_secret`). Essas não pedem "Permitir?": ou só leem contexto, ou
 * já passam por uma confirmação do usuário dentro do Clawos.
 */
export function isClawosToolCall(title: string | null | undefined): boolean {
  return /^mcp__clawos__[a-z_]+$/.test(title ?? '')
}

/** Quem está chamando: o servidor resolve a sessão pelo token, nunca por parâmetro. */
export interface ToolCaller {
  sessionId: string
}

/** O que a sessão pode saber sobre o próprio contexto. Nunca inclui valores de segredos. */
export interface SessionContextInfo {
  projeto: { nome: string; pasta: string }
  sessao: {
    titulo: string
    agente: string
    pasta: string
    /** `worktree` = pasta e branch próprias, isoladas das outras conversas. */
    modo: string
    branch: string | null
  }
  /** MCPs ligados nesta conversa. */
  mcps: string[]
  /** Nomes das variáveis guardadas no cofre (os valores não saem do Clawos). */
  variaveis: { projeto: string[]; global: string[] }
  tarefasAbertas: number
}

export interface SecretRequest {
  name: string
  reason: string
  where?: string
  /** Pedir de novo mesmo que já exista (chave errada ou vencida). */
  replace?: boolean
}

/** `exists`: a variável já estava no cofre e não foi pedida de novo. */
export type SecretRequestResult =
  { outcome: 'exists' } | { outcome: SecretOutcome; scope?: SecretScope }

export type { StatusReport }

/** Acesso do servidor ao resto do app; injetado para os testes rodarem sem Electron. */
export interface ClawosToolDeps {
  info: (sessionId: string) => SessionContextInfo
  /** Abre o campo seguro no chat e espera o usuário; o valor nunca passa por aqui. */
  requestSecret: (sessionId: string, request: SecretRequest) => Promise<SecretRequestResult>
  /** Pergunta ao usuário e espera a resposta (null = conversa encerrada sem resposta). */
  askUser: (
    sessionId: string,
    question: { question: string; options: string[]; context?: string },
  ) => Promise<string | null>
  /** Registra que o agente informou o estado (para o Clawos não mandar continuar). */
  reportStatus: (sessionId: string, report: StatusReport) => void
  /** Grava variáveis do cofre num .env da pasta da conversa; devolve só nomes. */
  writeEnvFile: (
    sessionId: string,
    file: string,
    variables: Record<string, string>,
  ) => { path: string; written: string[]; gitignoreUpdated: boolean }
}

export interface ClawosTool {
  name: string
  description: string
  /** Parâmetros (formato zod); vazio para ferramentas sem argumentos. */
  input: z.ZodRawShape
  run: (args: Record<string, unknown>, caller: ToolCaller) => Promise<string> | string
}

/**
 * Ferramentas que o Clawos oferece aos agentes de toda conversa. É por aqui que o agente
 * pede coisas ao app (hoje: o contexto; depois: chaves, tarefas, trabalhadores).
 */
export function clawosTools(deps: ClawosToolDeps): ClawosTool[] {
  return [
    {
      name: 'clawos_info',
      description:
        'Contexto desta conversa no Clawos: projeto e pasta, modo da sessão (pasta ' +
        'compartilhada ou worktree isolada), MCPs ligados, nomes das variáveis/segredos ' +
        'disponíveis (sem os valores) e quantidade de tarefas abertas do projeto.',
      input: {},
      run: (_args, caller) => JSON.stringify(deps.info(caller.sessionId), null, 2),
    },
    {
      name: 'request_secret',
      description:
        'Pede ao usuário uma chave, token ou senha por um campo seguro do Clawos. Use ' +
        'SEMPRE isto em vez de pedir a chave no chat. O valor vai para o cofre do Clawos e ' +
        'você recebe só a confirmação de que a variável existe — nunca o valor. Se a ' +
        'variável já existir, retorna na hora sem incomodar o usuário. Depois use ' +
        '`write_env_file` para colocá-la no .env, ou referencie `${secret:NOME}` na ' +
        'configuração de um MCP do projeto.',
      input: {
        name: z
          .string()
          .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
          .describe('Nome da variável, ex.: STRIPE_SECRET_KEY'),
        reason: z.string().describe('Para que a chave serve, em uma frase, para o usuário'),
        where: z
          .string()
          .optional()
          .describe('Onde o usuário encontra ou gera a chave (painel, URL), se você souber'),
        replace: z
          .boolean()
          .optional()
          .describe('true para pedir de novo uma variável que já existe (errada ou vencida)'),
      },
      run: async (args, caller) => {
        const request = args as unknown as SecretRequest
        const result = await deps.requestSecret(caller.sessionId, request)
        switch (result.outcome) {
          case 'exists':
            return `A variável ${request.name} já está no cofre do Clawos. Use-a pelo nome (passe replace: true se ela estiver errada).`
          case 'saved':
            return `Variável ${request.name} guardada no cofre do Clawos (${result.scope === 'global' ? 'todos os projetos' : 'este projeto'}). Use-a pelo nome; o valor não é mostrado.`
          case 'skipped':
            return `O usuário preferiu não informar ${request.name} agora. Siga sem ela ou explique o que fica pendente.`
          default:
            return `O pedido de ${request.name} foi cancelado (a conversa foi encerrada).`
        }
      },
    },
    {
      name: 'ask_user',
      description:
        'Faz uma pergunta objetiva ao usuário e espera a resposta, sem encerrar o turno. ' +
        'Use quando uma decisão é realmente do usuário (escolha de produto, de custo, de ' +
        'direção) e você não consegue resolver pelo pedido, pelo código ou por um padrão ' +
        'sensato. Ofereça opções prontas sempre que der; a recomendada vem primeiro. A ' +
        'pergunta aparece na caixa de decisões do Clawos, e a resposta volta para você ' +
        'continuar o trabalho.',
      input: {
        question: z.string().describe('A pergunta, completa e curta, que se entende sozinha'),
        options: z
          .array(z.string())
          .max(6)
          .optional()
          .describe('Respostas prontas (2 a 4); o usuário também pode escrever outra'),
        context: z
          .string()
          .optional()
          .describe('O mínimo que o usuário precisa saber para decidir (1 a 3 frases)'),
      },
      run: async (args, caller) => {
        const answer = await deps.askUser(caller.sessionId, {
          question: args['question'] as string,
          options: (args['options'] as string[] | undefined) ?? [],
          context: args['context'] as string | undefined,
        })
        return answer === null
          ? 'O usuário não respondeu (a conversa foi encerrada).'
          : `Resposta do usuário: ${answer}`
      },
    },
    {
      name: 'report_status',
      description:
        'Informe o estado ao concluir um pedido que envolveu trabalho. `done`: terminou e ' +
        'conferiu a definição de pronto do projeto. `need_user`: depende de uma decisão ' +
        'do usuário (mande a pergunta objetiva em `question`). `blocked`: algo impede de ' +
        'continuar. Sem isso, o Clawos entende que você parou no meio e manda continuar.',
      input: {
        status: z.enum(['done', 'need_user', 'blocked']),
        summary: z
          .string()
          .describe('O que foi entregue e conferido (done) ou o que impede de seguir'),
        question: z.string().optional().describe('Pergunta objetiva para o usuário (need_user)'),
      },
      run: (args, caller) => {
        const report = args as unknown as StatusReport
        deps.reportStatus(caller.sessionId, report)
        return report.status === 'done'
          ? 'Registrado: tarefa concluída. Encerre com um resumo curto para o usuário.'
          : 'Registrado. Explique ao usuário, em poucas linhas, o que você precisa dele, e encerre o turno.'
      },
    },
    {
      name: 'write_env_file',
      description:
        'Grava variáveis do cofre do Clawos num arquivo .env dentro da pasta da conversa, ' +
        'sem mostrar os valores. Mescla com o arquivo existente (outras linhas ficam ' +
        'intactas) e garante que o arquivo está no .gitignore. Não leia nem imprima o ' +
        'arquivo depois.',
      input: {
        variables: z
          .record(z.string(), z.string())
          .describe(
            'Mapa nome-no-arquivo → nome-no-cofre, ex.: {"STRIPE_SECRET_KEY": "STRIPE_SECRET_KEY"}',
          ),
        file: z.string().optional().describe('Caminho relativo do arquivo (padrão: .env)'),
      },
      run: (args, caller) => {
        const { variables, file } = args as { variables: Record<string, string>; file?: string }
        const result = deps.writeEnvFile(caller.sessionId, file ?? '.env', variables)
        return (
          `Gravado em ${result.path}: ${result.written.join(', ')}.` +
          (result.gitignoreUpdated ? ' O arquivo foi adicionado ao .gitignore.' : '')
        )
      },
    },
  ]
}
