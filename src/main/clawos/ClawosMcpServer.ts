import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { McpServerConfig } from '@shared/project'
import { CLAWOS_MCP_NAME, type ClawosTool } from './tools'

/**
 * MCP interno do Clawos: o canal por onde os agentes pedem coisas ao app.
 *
 * Servidor HTTP só em 127.0.0.1, numa porta aleatória. Cada conversa recebe um token
 * próprio (no cabeçalho Authorization da config de MCP daquela sessão); é o token que diz
 * ao servidor qual sessão está chamando — uma conversa não consegue agir em nome de outra.
 * Sem estado entre requisições: cada chamada monta um servidor MCP já preso à sessão.
 */
export class ClawosMcpServer {
  private http: Server | null = null
  private starting: Promise<number> | null = null
  private readonly tokenBySession = new Map<string, string>()
  private readonly sessionByToken = new Map<string, string>()

  /**
   * `tools` pode ser uma função: a lista é montada a cada chamada, para a sessão que está
   * chamando (o maestro e os gerentes têm ferramentas que os outros agentes não têm).
   */
  constructor(private readonly tools: ClawosTool[] | ((sessionId: string) => ClawosTool[])) {}

  /** Config de MCP (formato do project.yaml) para a sessão; sobe o servidor se preciso. */
  async configFor(sessionId: string): Promise<McpServerConfig> {
    const port = await this.start()
    let token = this.tokenBySession.get(sessionId)
    if (!token) {
      token = randomBytes(32).toString('base64url')
      this.tokenBySession.set(sessionId, token)
      this.sessionByToken.set(token, sessionId)
    }
    return {
      type: 'http',
      url: `http://127.0.0.1:${port}/mcp`,
      headers: { Authorization: `Bearer ${token}` },
    }
  }

  /** Invalida o token da sessão (conversa encerrada ou apagada). */
  revoke(sessionId: string): void {
    const token = this.tokenBySession.get(sessionId)
    if (!token) return
    this.tokenBySession.delete(sessionId)
    this.sessionByToken.delete(token)
  }

  async stop(): Promise<void> {
    const http = this.http
    this.http = null
    this.starting = null
    if (http) await new Promise<void>((resolve) => http.close(() => resolve()))
  }

  private start(): Promise<number> {
    this.starting ??= new Promise<number>((resolve, reject) => {
      const http = createServer((req, res) => void this.handle(req, res))
      http.once('error', reject)
      // Só a própria máquina alcança o servidor.
      http.listen(0, '127.0.0.1', () => {
        this.http = http
        resolve((http.address() as AddressInfo).port)
      })
    })
    return this.starting
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const reply = (status: number, message: string) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }))
    }
    try {
      // Páginas web abertas no navegador não podem falar com o servidor (DNS rebinding).
      const host = req.headers.host ?? ''
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) || req.headers.origin)
        return reply(403, 'Origem não permitida.')
      if (new URL(req.url ?? '/', 'http://127.0.0.1').pathname !== '/mcp')
        return reply(404, 'Não encontrado.')
      const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]
      const sessionId = token ? this.sessionByToken.get(token) : undefined
      if (!sessionId) return reply(401, 'Sessão do Clawos desconhecida ou encerrada.')
      // Sem estado: só requisições POST (sem stream de notificações do servidor).
      if (req.method !== 'POST') return reply(405, 'Método não permitido.')

      const server = this.serverFor(sessionId)
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
      res.on('close', () => {
        void transport.close()
        void server.close()
      })
      await server.connect(transport)
      await transport.handleRequest(req, res)
    } catch (error) {
      if (!res.headersSent) reply(500, String((error as Error)?.message ?? error))
    }
  }

  private serverFor(sessionId: string): McpServer {
    const server = new McpServer({ name: CLAWOS_MCP_NAME, version: '1.0.0' })
    for (const tool of typeof this.tools === 'function' ? this.tools(sessionId) : this.tools) {
      server.registerTool(
        tool.name,
        { description: tool.description, inputSchema: tool.input },
        async (args) => {
          try {
            const text = await tool.run((args ?? {}) as Record<string, unknown>, { sessionId })
            return { content: [{ type: 'text' as const, text }] }
          } catch (error) {
            return {
              isError: true,
              content: [
                { type: 'text' as const, text: String((error as Error)?.message ?? error) },
              ],
            }
          }
        },
      )
    }
    return server
  }
}
