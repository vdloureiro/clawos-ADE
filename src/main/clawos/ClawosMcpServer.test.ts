import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterEach, describe, expect, it } from 'vitest'
import { ClawosMcpServer } from './ClawosMcpServer'
import {
  clawosTools,
  isClawosToolCall,
  type ClawosToolDeps,
  type SessionContextInfo,
} from './tools'

const info = (sessionId: string): SessionContextInfo => ({
  projeto: { nome: `Projeto de ${sessionId}`, pasta: `/tmp/${sessionId}` },
  sessao: {
    titulo: 'Conversa',
    agente: 'claude',
    pasta: `/tmp/${sessionId}`,
    modo: 'shared',
    branch: null,
  },
  mcps: ['clawos'],
  variaveis: { projeto: ['API_KEY'], global: [] },
  tarefasAbertas: 2,
})

const deps = (overrides: Partial<ClawosToolDeps> = {}): ClawosToolDeps => ({
  info,
  requestSecret: () => Promise.resolve({ outcome: 'saved', scope: 'project' }),
  reportStatus: () => {},
  askUser: () => Promise.resolve('sim'),
  writeEnvFile: (_id, file, variables) => ({
    path: file,
    written: Object.keys(variables),
    gitignoreUpdated: true,
  }),
  ...overrides,
})

let server: ClawosMcpServer | undefined
afterEach(async () => {
  await server?.stop()
  server = undefined
})

async function connect(config: { url: string; headers?: Record<string, string> }) {
  const client = new Client({ name: 'teste', version: '0.0.1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(config.url), {
      requestInit: { headers: config.headers },
    }),
  )
  return client
}

function remote(config: unknown): { url: string; headers: Record<string, string> } {
  return config as { url: string; headers: Record<string, string> }
}

describe('ClawosMcpServer', () => {
  it('lista as ferramentas e responde com o contexto da sessão dona do token', async () => {
    server = new ClawosMcpServer(clawosTools(deps()))
    const a = await connect(remote(await server.configFor('sessao-a')))
    const b = await connect(remote(await server.configFor('sessao-b')))

    expect((await a.listTools()).tools.map((t) => t.name)).toContain('clawos_info')

    const call = async (client: Client) => {
      const result = await client.callTool({ name: 'clawos_info', arguments: {} })
      const [first] = result.content as { type: string; text: string }[]
      return JSON.parse(first!.text) as SessionContextInfo
    }
    // Cada conversa só enxerga o próprio contexto: quem decide é o token, não um parâmetro.
    expect((await call(a)).projeto.nome).toBe('Projeto de sessao-a')
    expect((await call(b)).projeto.nome).toBe('Projeto de sessao-b')
    await a.close()
    await b.close()
  })

  it('mantém o mesmo token ao reabrir a sessão e recusa depois de revogado', async () => {
    server = new ClawosMcpServer(clawosTools(deps()))
    const first = remote(await server.configFor('s1'))
    expect(remote(await server.configFor('s1')).headers).toEqual(first.headers)

    server.revoke('s1')
    await expect(connect(first)).rejects.toThrow()
    // Reaberta, a sessão ganha um token novo; o antigo continua inválido.
    const again = remote(await server.configFor('s1'))
    expect(again.headers).not.toEqual(first.headers)
    await (await connect(again)).close()
  })

  it('recusa token inválido, ausência de token e chamadas vindas de páginas web', async () => {
    server = new ClawosMcpServer(clawosTools(deps()))
    const { url, headers } = remote(await server.configFor('s1'))
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    const post = (extra: Record<string, string>) =>
      fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...extra,
        },
        body,
      }).then((r) => r.status)

    expect(await post({})).toBe(401)
    expect(await post({ Authorization: 'Bearer errado' })).toBe(401)
    expect(await post({ ...headers, Origin: 'https://site-malicioso.example' })).toBe(403)
    expect(await fetch(url, { headers }).then((r) => r.status)).toBe(405)
  })

  it('erro numa ferramenta volta como erro da ferramenta, sem derrubar o servidor', async () => {
    server = new ClawosMcpServer(
      clawosTools(
        deps({
          info: () => {
            throw new Error('Sessão não encontrada.')
          },
        }),
      ),
    )
    const client = await connect(remote(await server.configFor('s1')))
    const result = await client.callTool({ name: 'clawos_info', arguments: {} })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain('Sessão não encontrada.')
    await client.close()
  })

  it('request_secret e write_env_file respondem só com nomes, nunca com valores', async () => {
    const asked: unknown[] = []
    const written: unknown[] = []
    server = new ClawosMcpServer(
      clawosTools(
        deps({
          requestSecret: (sessionId, request) => {
            asked.push({ sessionId, ...request })
            return Promise.resolve(
              request.name === 'JA_EXISTE'
                ? { outcome: 'exists' }
                : request.name === 'PULADA'
                  ? { outcome: 'skipped' }
                  : { outcome: 'saved', scope: 'global' },
            )
          },
          writeEnvFile: (sessionId, file, variables) => {
            written.push({ sessionId, file, variables })
            return { path: file, written: Object.keys(variables), gitignoreUpdated: true }
          },
        }),
      ),
    )
    const client = await connect(remote(await server.configFor('s1')))
    const text = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args })
      return (result.content as { text: string }[])[0]!.text
    }

    expect(await text('request_secret', { name: 'API_KEY', reason: 'Enviar e-mails' })).toMatch(
      /API_KEY guardada.*todos os projetos/,
    )
    expect(await text('request_secret', { name: 'JA_EXISTE', reason: 'x' })).toMatch(/já está/)
    expect(await text('request_secret', { name: 'PULADA', reason: 'x' })).toMatch(/não informar/)
    expect(asked[0]).toEqual({ sessionId: 's1', name: 'API_KEY', reason: 'Enviar e-mails' })

    // Nome inválido é barrado antes de chegar ao app.
    const invalid = await client.callTool({
      name: 'request_secret',
      arguments: { name: 'com espaço', reason: 'x' },
    })
    expect(invalid.isError).toBe(true)

    expect(await text('write_env_file', { variables: { API_KEY: 'API_KEY' } })).toBe(
      'Gravado em .env: API_KEY. O arquivo foi adicionado ao .gitignore.',
    )
    expect(written).toEqual([{ sessionId: 's1', file: '.env', variables: { API_KEY: 'API_KEY' } }])
    await client.close()
  })

  it('ask_user devolve a resposta do usuário e report_status registra o estado', async () => {
    const asked: unknown[] = []
    const reports: unknown[] = []
    server = new ClawosMcpServer(
      clawosTools(
        deps({
          askUser: (sessionId, question) => {
            asked.push({ sessionId, ...question })
            return Promise.resolve(question.question.includes('cancelada') ? null : 'Postgres')
          },
          reportStatus: (sessionId, report) => void reports.push({ sessionId, ...report }),
        }),
      ),
    )
    const client = await connect(remote(await server.configFor('s1')))
    const text = async (name: string, args: Record<string, unknown>) =>
      ((await client.callTool({ name, arguments: args })).content as { text: string }[])[0]!.text

    expect(
      await text('ask_user', { question: 'Qual banco?', options: ['Postgres', 'SQLite'] }),
    ).toBe('Resposta do usuário: Postgres')
    expect(asked[0]).toEqual({
      sessionId: 's1',
      question: 'Qual banco?',
      options: ['Postgres', 'SQLite'],
      context: undefined,
    })
    expect(await text('ask_user', { question: 'pergunta cancelada' })).toMatch(/não respondeu/)

    await text('report_status', { status: 'done', summary: 'Login pronto e testado' })
    expect(reports).toEqual([
      { sessionId: 's1', status: 'done', summary: 'Login pronto e testado' },
    ])
    await client.close()
  })

  it('reconhece só as ferramentas do próprio Clawos para dispensar o "Permitir?"', () => {
    expect(isClawosToolCall('mcp__clawos__request_secret')).toBe(true)
    expect(isClawosToolCall('mcp__github__create_issue')).toBe(false)
    expect(isClawosToolCall('echo mcp__clawos__request_secret')).toBe(false)
    expect(isClawosToolCall(null)).toBe(false)
  })
})
