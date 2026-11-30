import { describe, expect, it } from 'vitest'
import { languageInstruction } from '@shared/language'
import { MissingSecretsError, type ProjectConfig } from '@shared/project'
import type { AgentId } from '@shared/types'
import { compile, GEMINI_NO_MCP, withNpxPrefix, type CompileContext } from './ConfigCompiler'

function ctx(config: ProjectConfig, extra: Partial<CompileContext> = {}): CompileContext {
  return {
    agentId: 'claude',
    projectPath: '/p/dralab',
    config,
    secret: (name) => ({ supabase_token: 'tok-123' })[name] ?? null,
    readText: () => null,
    generatedDir: '/data/gen/s1',
    globalMcp: [],
    ...extra,
  }
}

const supabase: ProjectConfig['mcpServers'] = {
  supabase: {
    command: 'npx',
    args: ['-y', '@supabase/mcp-server-supabase', '--token=${secret:supabase_token}'],
    env: { SUPABASE_ACCESS_TOKEN: '${secret:supabase_token}' },
  },
}

describe('ConfigCompiler — comum', () => {
  it('falha listando todos os segredos ausentes, para qualquer agente', () => {
    const config: ProjectConfig = {
      mcpServers: {
        a: { command: 'x', env: { A: '${secret:um}' } },
        b: { command: 'y', args: ['${secret:dois}'] },
      },
    }
    for (const agentId of ['claude', 'codex', 'gemini'] as AgentId[]) {
      const run = () => compile(ctx(config, { agentId }))
      expect(run).toThrow(MissingSecretsError)
      expect(run).toThrow(/um, dois/)
    }
  })

  it('arquivo de instruções inexistente é erro claro', () => {
    for (const agentId of ['claude', 'codex'] as AgentId[]) {
      expect(() => compile(ctx({ instructions: './nao-existe.md' }, { agentId }))).toThrow(
        /não encontrado/,
      )
    }
  })
})

describe('ConfigCompiler — Claude', () => {
  it('sem configuração: nenhum MCP e modo estrito sem config global', () => {
    const result = compile(ctx({}))
    expect(result.mcpServers).toEqual([])
    expect(result.links).toEqual([])
    expect(result.meta).toEqual({
      claudeCode: { options: { strictMcpConfig: true, settingSources: ['project', 'local'] } },
      systemPrompt: { append: languageInstruction('pt-BR') },
    })
  })

  it('compila MCPs no formato ACP resolvendo segredos', () => {
    expect(compile(ctx({ mcpServers: supabase })).mcpServers).toEqual([
      {
        name: 'supabase',
        command: 'npx',
        args: ['-y', '@supabase/mcp-server-supabase', '--token=tok-123'],
        env: [{ name: 'SUPABASE_ACCESS_TOKEN', value: 'tok-123' }],
      },
    ])
    const http = compile(
      ctx({
        mcpServers: {
          api: {
            type: 'http',
            url: 'https://x/mcp',
            headers: { Authorization: 'Bearer ${secret:supabase_token}' },
          },
        },
      }),
    )
    expect(http.mcpServers).toEqual([
      {
        type: 'http',
        name: 'api',
        url: 'https://x/mcp',
        headers: [{ name: 'Authorization', value: 'Bearer tok-123' }],
      },
    ])
  })

  it('inheritUserConfig liga a configuração global do usuário', () => {
    expect(compile(ctx({ agents: { claude: { inheritUserConfig: true } } })).meta).toMatchObject({
      claudeCode: { options: { settingSources: ['user', 'project', 'local'] } },
    })
  })

  it('skills viram um plugin local gerado fora do repositório', () => {
    const result = compile(ctx({ skills: ['./.clawos/skills/revisao-pr', '/abs/outra'] }))
    expect(result.files.map((f) => f.path)).toEqual([
      '/data/gen/s1/claude-plugin/.claude-plugin/plugin.json',
    ])
    expect(result.links).toEqual([
      {
        path: '/data/gen/s1/claude-plugin/skills/revisao-pr',
        target: '/p/dralab/.clawos/skills/revisao-pr',
        requires: 'SKILL.md',
      },
      {
        path: '/data/gen/s1/claude-plugin/skills/outra',
        target: '/abs/outra',
        requires: 'SKILL.md',
      },
    ])
    expect(result.meta).toMatchObject({
      claudeCode: { options: { plugins: [{ type: 'local', path: '/data/gen/s1/claude-plugin' }] } },
    })
  })

  it('CLAUDE.md na raiz é nativo; outro arquivo vira append no system prompt', () => {
    // CLAUDE.md nativo: o append leva só o idioma.
    expect(compile(ctx({ instructions: './CLAUDE.md' })).meta['systemPrompt']).toEqual({
      append: languageInstruction(undefined),
    })
    const result = compile(
      ctx(
        { instructions: './docs/AGENTS.md' },
        { readText: (p) => (p === '/p/dralab/docs/AGENTS.md' ? 'regras' : null) },
      ),
    )
    expect(result.meta).toMatchObject({
      systemPrompt: { append: `regras\n\n${languageInstruction(undefined)}` },
    })
  })
})

describe('ConfigCompiler — Codex', () => {
  function codexConfig(result: ReturnType<typeof compile>) {
    return JSON.parse(result.env['CODEX_CONFIG']!) as Record<string, unknown>
  }

  it('MCPs do projeto via CODEX_CONFIG e MCPs globais desligados (sem tocar no CODEX_HOME)', () => {
    const result = compile(
      ctx(
        { mcpServers: { ...supabase, api: { type: 'http', url: 'https://x/mcp' } } },
        {
          agentId: 'codex',
          globalMcp: [
            { name: 'remote_tools', disable: { url: 'https://m/mcp', enabled: false } },
            { name: 'node_repl', disable: { command: 'node', args: [], enabled: false } },
          ],
        },
      ),
    )
    expect(result.mcpServers).toEqual([])
    expect(result.env).not.toHaveProperty('CODEX_HOME')
    expect(codexConfig(result)).toEqual({
      features: { apps: false },
      mcp_servers: {
        remote_tools: { url: 'https://m/mcp', enabled: false },
        node_repl: { command: 'node', args: [], enabled: false },
        supabase: {
          command: 'npx',
          args: ['-y', '@supabase/mcp-server-supabase', '--token=tok-123'],
          env: { SUPABASE_ACCESS_TOKEN: 'tok-123' },
        },
        api: { url: 'https://x/mcp', http_headers: {} },
      },
      developer_instructions: languageInstruction(undefined),
    })
  })

  it('MCP do projeto com o mesmo nome de um global prevalece', () => {
    const result = compile(
      ctx(
        { mcpServers: supabase },
        {
          agentId: 'codex',
          globalMcp: [{ name: 'supabase', disable: { command: 'g', enabled: false } }],
        },
      ),
    )
    expect(
      (codexConfig(result)['mcp_servers'] as Record<string, unknown>)['supabase'],
    ).toMatchObject({ command: 'npx' })
  })

  it('MCP interno do Clawos (HTTP local com token) chega ao Codex com o cabeçalho', () => {
    const clawos = {
      type: 'http' as const,
      url: 'http://127.0.0.1:5123/mcp',
      headers: { Authorization: 'Bearer tok-sessao' },
    }
    const result = compile(ctx({ mcpServers: { clawos } }, { agentId: 'codex' }))
    expect((codexConfig(result)['mcp_servers'] as Record<string, unknown>)['clawos']).toEqual({
      url: 'http://127.0.0.1:5123/mcp',
      http_headers: { Authorization: 'Bearer tok-sessao' },
      tool_timeout_sec: 3600,
    })
    // Com o MCP do Clawos na sessão, o agente recebe as regras de como lidar com chaves.
    expect(codexConfig(result)['developer_instructions']).toContain('request_secret')
  })

  it('recusa SSE com mensagem clara', () => {
    expect(() =>
      compile(
        ctx({ mcpServers: { s: { type: 'sse', url: 'https://x/sse' } } }, { agentId: 'codex' }),
      ),
    ).toThrow(/SSE/)
  })

  it('instruções extras viram developer_instructions; AGENTS.md é nativo', () => {
    expect(
      codexConfig(compile(ctx({ instructions: './AGENTS.md' }, { agentId: 'codex' })))[
        'developer_instructions'
      ],
    ).toBe(languageInstruction(undefined))
    const result = compile(
      ctx({ instructions: './CLAUDE.md' }, { agentId: 'codex', readText: () => 'regras' }),
    )
    expect(codexConfig(result)['developer_instructions']).toBe(
      `regras\n\n${languageInstruction(undefined)}`,
    )
  })

  it('skills fora de .agents/skills entram por um diretório extra gerado', () => {
    const result = compile(
      ctx({ skills: ['./.agents/skills/nativa', './.clawos/skills/extra'] }, { agentId: 'codex' }),
    )
    expect(result.links).toEqual([
      {
        path: '/data/gen/s1/codex/.agents/skills/extra',
        target: '/p/dralab/.clawos/skills/extra',
        requires: 'SKILL.md',
      },
    ])
    expect(result.additionalDirectories).toEqual(['/data/gen/s1/codex'])
  })
})

describe('ConfigCompiler — Gemini', () => {
  it('MCPs via ACP e lista de permitidos só com os do projeto', () => {
    const result = compile(ctx({ mcpServers: supabase }, { agentId: 'gemini' }))
    expect(result.mcpServers.map((s) => s.name)).toEqual(['supabase'])
    expect(result.args).toEqual(['--acp', '--allowed-mcp-server-names', 'supabase'])
  })

  it('sem MCPs no projeto, bloqueia todos os globais com um nome sentinela', () => {
    expect(compile(ctx({}, { agentId: 'gemini' })).args).toEqual([
      '--acp',
      '--allowed-mcp-server-names',
      GEMINI_NO_MCP,
    ])
  })

  it('avisa sobre skills fora das pastas que o Gemini lê', () => {
    const result = compile(
      ctx(
        { skills: ['./.agents/skills/ok', './.gemini/skills/ok2', './.clawos/skills/fora'] },
        { agentId: 'gemini' },
      ),
    )
    expect(result.links).toEqual([])
    expect(result.warnings).toEqual([expect.stringContaining('fora')])
  })

  it('instruções em outro arquivo do projeto entram como arquivo de contexto', () => {
    const result = compile(ctx({ instructions: './CLAUDE.md' }, { agentId: 'gemini' }))
    expect(result.env).toEqual({
      GEMINI_CLI_SYSTEM_SETTINGS_PATH: '/data/gen/s1/gemini-settings.json',
    })
    expect(JSON.parse(result.files[0]!.content)).toEqual({
      context: { fileName: ['GEMINI.md', 'CLAUDE.md'] },
    })
    expect(compile(ctx({ instructions: './GEMINI.md' }, { agentId: 'gemini' })).env).toEqual({})
  })
})

describe('idioma das respostas', () => {
  it('padrão em português, e a escolha do projeto vale para Claude e Codex', () => {
    expect(languageInstruction(undefined)).toContain('português do Brasil')
    const claude = compile(ctx({ language: 'en' }))
    expect(claude.meta['systemPrompt']).toEqual({ append: languageInstruction('en') })
    expect(languageInstruction('en')).toContain('ALWAYS reply to the user in English')
    const codex = compile(ctx({ language: 'es' }, { agentId: 'codex' }))
    expect(JSON.parse(codex.env['CODEX_CONFIG']!)['developer_instructions']).toBe(
      languageInstruction('es'),
    )
  })
})

describe('withNpxPrefix', () => {
  const prefix = '/dados/mcp-npx'

  it('npx -y roda de uma pasta neutra (não lê o projeto, que pode estar na nuvem)', () => {
    expect(withNpxPrefix('npx', ['-y', '@supabase/mcp-server-supabase'], prefix)).toEqual([
      '--prefix',
      prefix,
      '-y',
      '@supabase/mcp-server-supabase',
    ])
    expect(withNpxPrefix('/usr/local/bin/npx', ['--yes', 'pkg'], prefix)[0]).toBe('--prefix')
    expect(withNpxPrefix('npx.cmd', ['-y', 'pkg'], prefix)[0]).toBe('--prefix')
  })

  it('não mexe em outros comandos, npx sem -y ou --prefix já definido', () => {
    expect(withNpxPrefix('node', ['-y', 'x'], prefix)).toEqual(['-y', 'x'])
    expect(withNpxPrefix('npx', ['ferramenta-local'], prefix)).toEqual(['ferramenta-local'])
    expect(withNpxPrefix('npx', ['--prefix', '/a', '-y', 'x'], prefix)).toEqual([
      '--prefix',
      '/a',
      '-y',
      'x',
    ])
    expect(withNpxPrefix('npx', ['-y', 'x'], undefined)).toEqual(['-y', 'x'])
  })
})
