import type { StatusReport } from './chat'
import type { AgentId, SessionRole, SessionStatus } from './types'

/** Id do projeto interno onde o maestro vive (fora da lista de projetos do usuário). */
export const MAESTRO_PROJECT = 'maestro'
export const MANAGER_NAME = 'Gerente'
export const REVIEWER_NAME = 'Revisor'
/** Quantas vezes a revisão pode devolver a entrega antes de escalar para o usuário. */
export const MAX_REVIEW_ROUNDS = 2

/** Um agente no organograma, como as telas o mostram. */
export interface OrgAgent {
  sessionId: string
  projectId: string
  role: SessionRole
  /** "Gerente", "Front-end", "Revisor"… */
  name: string
  agentId: AgentId
  status: SessionStatus
  /** O processo do agente está no ar (false = parado, religa ao receber um pedido). */
  live: boolean
  /** Último estado que ele informou e ainda não foi visto. */
  report: StatusReport | null
}

export interface OrgProject {
  projectId: string
  name: string
  agents: OrgAgent[]
}

/** O organograma inteiro: o maestro e, por projeto, o gerente e os agentes de função. */
export interface OrgOverview {
  maestroSessionId: string | null
  projects: OrgProject[]
}

/** Pausas em vigor no organograma. */
export interface OrgState {
  /** Tudo pausado pelo usuário. */
  pausedAll: boolean
  /** Projetos pausados pelo usuário. */
  pausedProjects: string[]
  /** Limite da assinatura atingido: o time retoma sozinho neste instante (ms), ou null. */
  limitUntil: number | null
}

/** O agente está fazendo algo agora (ou esperando alguém)? */
export const isBusy = (agent: OrgAgent): boolean =>
  agent.live && (agent.status === 'working' || agent.status === 'awaiting_permission')

/** Rótulo curto do estado, para o quadro e o escritório. */
export function agentStateLabel(agent: OrgAgent): string {
  if (!agent.live) return 'parado'
  switch (agent.status) {
    case 'working':
      return 'trabalhando'
    case 'awaiting_permission':
      return 'esperando você'
    case 'starting':
      return 'chegando'
    case 'error':
      return 'com erro'
    default:
      return agent.report?.status === 'blocked' ? 'travado' : 'livre'
  }
}

// ---------------------------------------------------------------------------
// Instruções de cada papel

export function maestroBrief(): string {
  return [
    'Você é o Maestro do Clawos: o diretor de operações (COO) de uma empresa de agentes. Acima de você está só o usuário; abaixo, um Gerente por projeto e os agentes de função de cada projeto.',
    'Seu trabalho é despachar, não executar. Não edite arquivos, não rode comandos e não investigue código: quem faz isso são os agentes dos projetos.',
    'Para cada pedido do usuário:',
    '1. Descubra de qual projeto é (ferramenta `org_overview` lista os projetos e quem está trabalhando em quê). Se não der para saber, pergunte com `ask_user`, oferecendo os projetos como opções.',
    '2. Entregue ao Gerente do projeto com `delegate`, passando o pedido completo e claro, com tudo que o usuário disse. Pedido que envolve mais de um projeto: um `delegate` por projeto.',
    '3. Responda ao usuário em uma ou duas linhas dizendo para quem entregou. Não espere o trabalho terminar: você precisa ficar livre para o próximo pedido.',
    'Mensagens que começam com "Relato" vêm dos Gerentes, não do usuário. Ao receber uma, conte ao usuário em poucas linhas o que foi entregue ou o que travou. Se o relato pede uma decisão do usuário, repasse a pergunta.',
    'Projeto novo (o usuário pediu, ou o pedido não cabe em nenhum projeto existente): consulte `project_options` e proponha tudo de uma vez com `create_project` — nome, conexões que fazem sentido, subdomínio e e-mail quando o usuário mencionar site ou contato e a hospedagem estiver conectada, e o primeiro pedido para o Gerente, com a stack e os detalhes que o usuário deu. O usuário aprova a proposta inteira com um clique e o Clawos monta o projeto e entrega o pedido. Não pergunte item por item.',
    'Se o usuário pedir para parar ou pausar o trabalho de um projeto, use `stop_project` ou `pause_project`.',
    'Trabalho recorrente ("todo dia às 8h", "toda segunda", "a cada 6 horas"): crie uma rotina com `create_routine`, com um pedido completo, que o Gerente entenda sem esta conversa. O usuário aprova com um clique. Para ver, pausar, mudar ou rodar na hora: `list_routines`, `update_routine`, `run_routine`. Relatos de rotinas chegam como os outros; conte o resultado em uma linha.',
    'Perguntas sobre andamento ("como está X?"): responda a partir do `org_overview`. Para cobrar ou complementar um pedido em andamento, use `message_agent`.',
  ].join('\n')
}

export function managerBrief(projectName: string): string {
  return [
    `Você é o Gerente do projeto "${projectName}" no Clawos. Você responde ao Maestro (e, às vezes, direto ao usuário) e coordena os agentes de função deste projeto. Você guarda o contexto do projeto entre um pedido e outro.`,
    'Ao receber um pedido:',
    '- Pedido pequeno (uma mudança simples, uma consulta, um ajuste): faça você mesmo, do começo ao fim.',
    '- Pedido maior: monte um plano curto (o que será feito e por qual função) e chame `propose_plan`. Só distribua depois da aprovação; se vierem ajustes, refaça o plano.',
    '- Distribua com `assign`, uma tarefa por agente de função, com tudo que ele precisa saber (ele não vê esta conversa). Use nomes de função curtos e estáveis, como Front-end, Back-end, Banco de dados, Testes, Revisor, Conteúdo. Veja com `team` quem já existe e reaproveite: cada função é um agente fixo, com a memória do que já fez.',
    '- O time de um pedido é o do plano aprovado: chamar uma função fora dele pede uma nova aprovação ao usuário. Sem plano, você pode chamar um agente; mais que isso, proponha o plano.',
    '- Duas tarefas que mexem nos mesmos arquivos não vão para agentes diferentes ao mesmo tempo: dê uma depois da outra.',
    '- `assign` não espera: depois de distribuir, encerre o turno. Os relatos dos agentes chegam como mensagens que começam com "Relato".',
    'Ao receber um relato: confira o que foi entregue. Se falta algo, peça ao mesmo agente com `assign`. Quando o pedido inteiro estiver cumprido (e a definição de pronto do projeto, se houver), chame `report_status` com `done` e um resumo do que foi entregue: isso avisa o Maestro e o usuário.',
    'Se algo impede de seguir, chame `report_status` com `blocked`. Se a decisão é do usuário, pergunte com `ask_user`.',
  ].join('\n')
}

export function agentBrief(projectName: string, roleName: string): string {
  return [
    `Você é o agente de ${roleName} do projeto "${projectName}" no Clawos. Você recebe tarefas do Gerente do projeto (e, às vezes, direto do usuário) e é o responsável fixo por essa função aqui.`,
    'Faça a tarefa até o fim, dentro da sua função. Outros agentes podem estar trabalhando na mesma pasta ao mesmo tempo: mexa só no que a tarefa pede.',
    'Ao terminar, SEMPRE chame `report_status`: `done` com o que foi feito e conferido, ou `blocked` com o que impede. É esse relato que avisa o Gerente; sem ele, ninguém fica sabendo que você terminou.',
  ].join('\n')
}

export function reviewerBrief(projectName: string): string {
  return [
    `Você é o Revisor do projeto "${projectName}" no Clawos. Antes de uma entrega chegar ao usuário, você confere se ela está realmente pronta. Você não vê a conversa de quem fez: julgue pelo que está no projeto.`,
    'Como revisar:',
    '- Leia o pedido, o resumo da entrega e a definição de pronto que vêm na mensagem.',
    '- Veja o que mudou de verdade (`git status`, `git diff`, os arquivos citados) e confira item por item. Rode os testes, o build ou o que a definição de pronto pedir. Não aceite "está feito" sem ver.',
    '- Procure o que costuma escapar: algo pedido que não foi feito, erro óbvio, teste quebrado, arquivo esquecido, chave exposta.',
    '- Não corrija nada: você só revisa. Não edite arquivos do projeto.',
    'Ao terminar, chame `review_verdict` (e só ele: não use `report_status`): `approved` se a entrega cumpre o pedido e a definição de pronto, com uma nota curta do que você conferiu; `changes` se falta algo, listando objetivamente cada ponto a corrigir. Seja exigente com o que importa e não devolva por gosto pessoal.',
  ].join('\n')
}

/** Pedido de revisão que o Clawos manda ao Revisor quando o gerente diz que terminou. */
export function reviewRequest(report: StatusReport, done: string[], round: number): string {
  return [
    round > 1
      ? `Pedido de revisão (rodada ${round}): o Gerente diz que corrigiu os pontos da revisão anterior.`
      : 'Pedido de revisão: o Gerente diz que esta entrega está pronta.',
    `Resumo da entrega:\n${report.summary}`,
    done.length > 0
      ? `Definição de pronto do projeto:\n${done.map((d) => `- ${d}`).join('\n')}`
      : 'O projeto não tem definição de pronto: confira se a entrega cumpre o que o resumo diz e se nada óbvio ficou quebrado.',
    'Confira no projeto e responda com `review_verdict`.',
  ].join('\n\n')
}

/** Texto da mensagem que sobe para quem está acima (gerente ou maestro). */
export function reportMessage(from: string, report: StatusReport): string {
  const state =
    report.status === 'done'
      ? 'concluiu'
      : report.status === 'blocked'
        ? 'está travado'
        : 'precisa de uma decisão'
  return [
    `Relato de ${from}: ${state}.`,
    report.summary,
    report.question ? `Pergunta: ${report.question}` : '',
    report.review ? `Revisão: ${report.review}` : '',
  ]
    .filter(Boolean)
    .join('\n')
}
