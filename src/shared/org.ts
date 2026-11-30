import type { StatusReport } from './chat'
import type { AgentId, SessionRole, SessionStatus } from './types'

/** Id do projeto interno onde o maestro vive (fora da lista de projetos do usuário). */
export const MAESTRO_PROJECT = 'maestro'
export const MANAGER_NAME = 'Gerente'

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
    'Se o pedido não couber em nenhum projeto existente, ou o usuário pedir um projeto novo, use `create_project` (o Clawos pede a autorização dele) e depois entregue o pedido ao Gerente do projeto criado.',
    'Se o usuário pedir para parar ou pausar o trabalho de um projeto, use `stop_project` ou `pause_project`.',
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
  ]
    .filter(Boolean)
    .join('\n')
}
