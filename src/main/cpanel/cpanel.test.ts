import { describe, expect, it } from 'vitest'
import { cpanelBaseUrl, CpanelClient, fullDnsName, parseZone } from './CpanelClient'
import { cpanelTools, emailSecretName, generatePassword, type CpanelToolDeps } from './cpanelTools'

const b64 = (text: string) => Buffer.from(text).toString('base64')
const line = (index: number, name: string, type: string, data: string[], ttl = 14400) => ({
  line_index: index,
  type: 'record',
  record_type: type,
  dname_b64: b64(name),
  ttl,
  data_b64: data.map(b64),
})

const ZONE = [
  { line_index: 0, type: 'control', text_b64: b64('$TTL 14400') },
  line(1, 'exemplo.com.', 'SOA', [
    'ns1.host.',
    'root.host.',
    '2026113001',
    '3600',
    '1800',
    '1209600',
    '86400',
  ]),
  line(2, 'exemplo.com.', 'NS', ['ns1.host.']),
  line(3, 'exemplo.com.', 'A', ['1.1.1.1']),
  line(4, 'www.exemplo.com.', 'CNAME', ['exemplo.com.']),
  line(5, 'exemplo.com.', 'TXT', ['v=spf1 -all']),
  line(6, 'exemplo.com.', 'TXT', ['google-site-verification=abc']),
]

interface Call {
  path: string
  auth: string
  params: Record<string, string[]>
}

/** cPanel de mentira: registra as chamadas e responde no formato da UAPI. */
function fakeCpanel(responses: Record<string, unknown> = {}) {
  const calls: Call[] = []
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const path = String(url).replace('https://srv.host.com:2083/execute/', '')
    const params: Record<string, string[]> = {}
    for (const [k, v] of new URLSearchParams(String(init?.body ?? ''))) (params[k] ??= []).push(v)
    calls.push({ path, auth: (init?.headers as Record<string, string>)['Authorization']!, params })
    const data = path in responses ? responses[path] : null
    const body =
      data instanceof Error
        ? { status: 0, data: null, errors: [data.message] }
        : { status: 1, data, errors: null }
    return new Response(JSON.stringify(body), { status: 200 })
  }) as typeof fetch
  const client = new CpanelClient({ host: 'srv.host.com', user: 'conta', token: 'TOK' }, fetchImpl)
  return { calls, client }
}

function setup(responses: Record<string, unknown> = {}, approve = true) {
  const { calls, client } = fakeCpanel({ 'DNS/parse_zone': ZONE, ...responses })
  const secrets: Record<string, string> = {}
  const history: Record<string, unknown>[] = []
  const approvals: string[] = []
  const deps: CpanelToolDeps = {
    client: () => client,
    storeSecret: (_id, name, value) => void (secrets[name] = value),
    approve: (_id, title) => {
      approvals.push(title)
      return Promise.resolve(approve)
    },
    history: (entry) => void history.push(entry),
  }
  const tools = cpanelTools(deps)
  const run = (name: string, args: Record<string, unknown> = {}) =>
    Promise.resolve(tools.find((t) => t.name === name)!.run(args, { sessionId: 's1' }))
  return { calls, secrets, history, approvals, run }
}

describe('CpanelClient', () => {
  it('monta o endereço a partir do que o usuário digitou', () => {
    expect(cpanelBaseUrl('br1.hostgator.com.br')).toBe('https://br1.hostgator.com.br:2083')
    expect(cpanelBaseUrl('https://br1.hostgator.com.br:2083/cpsess123/')).toBe(
      'https://br1.hostgator.com.br:2083',
    )
    expect(() => cpanelBaseUrl('servidor com espaço')).toThrow(/inválido/)
  })

  it('manda o token só no cabeçalho e transforma erro da API em mensagem', async () => {
    const { calls, client } = fakeCpanel({ 'Email/list_pops': new Error('Sem permissão.') })
    await expect(client.call('Email', 'list_pops', { a: '1' })).rejects.toThrow('Sem permissão.')
    expect(calls[0]).toMatchObject({ auth: 'cpanel conta:TOK', params: { a: ['1'] } })
    expect(JSON.stringify(calls[0]!.params)).not.toContain('TOK')
    await expect(client.call('Email', '../x')).rejects.toThrow(/inválida/)
  })

  it('lê a zona: nomes sem ponto final, dados decodificados e o número de série', () => {
    const { serial, records } = parseZone(ZONE)
    expect(serial).toBe('2026113001')
    expect(records.find((r) => r.line === 4)).toEqual({
      line: 4,
      name: 'www.exemplo.com',
      type: 'CNAME',
      ttl: 14400,
      data: ['exemplo.com.'],
    })
    expect(fullDnsName('@', 'exemplo.com')).toBe('exemplo.com')
    expect(fullDnsName('app', 'Exemplo.com.')).toBe('app.exemplo.com')
    expect(fullDnsName('app.exemplo.com.', 'exemplo.com')).toBe('app.exemplo.com')
  })
})

describe('ferramentas de cPanel', () => {
  it('cria e-mail com senha gerada, que vai para o cofre e não aparece na resposta', async () => {
    const { calls, secrets, run } = setup()
    const text = await run('cpanel_create_email', { email: 'Contato@Exemplo.com' })
    const sent = calls[0]!
    expect(sent.path).toBe('Email/add_pop')
    expect(sent.params).toMatchObject({
      email: ['contato'],
      domain: ['exemplo.com'],
      quota: ['1024'],
    })
    const password = sent.params['password']![0]!
    expect(secrets).toEqual({ EMAIL_CONTATO_EXEMPLO_COM_PASSWORD: password })
    expect(text).toContain('EMAIL_CONTATO_EXEMPLO_COM_PASSWORD')
    expect(text).not.toContain(password)
    expect(emailSecretName('a.b-c@x.io')).toBe('EMAIL_A_B_C_X_IO_PASSWORD')
    expect(generatePassword()).toMatch(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^\w]).{20,}$/)
  })

  it('apagar e-mail pede aprovação; negado, não chama o cPanel', async () => {
    const denied = setup({}, false)
    expect(await denied.run('cpanel_delete_email', { email: 'x@exemplo.com' })).toMatch(
      /não aprovou/,
    )
    expect(denied.approvals[0]).toContain('x@exemplo.com')
    expect(denied.calls).toEqual([])

    const allowed = setup()
    await allowed.run('cpanel_delete_email', { email: 'x@exemplo.com' })
    expect(allowed.calls[0]).toMatchObject({
      path: 'Email/delete_pop',
      params: { email: ['x'], domain: ['exemplo.com'] },
    })
  })

  it('DNS: altera o registro existente guardando o valor anterior', async () => {
    const { calls, history, run } = setup()
    const text = await run('cpanel_dns_set', {
      zone: 'exemplo.com',
      name: '@',
      type: 'a',
      data: ['9.9.9.9'],
    })
    const edit = calls.find((c) => c.path === 'DNS/mass_edit_zone')!
    expect(edit.params['serial']).toEqual(['2026113001'])
    expect(JSON.parse(edit.params['edit']![0]!)).toEqual({
      line_index: 3,
      dname: 'exemplo.com.',
      ttl: 14400,
      record_type: 'A',
      data: ['9.9.9.9'],
    })
    expect(history[0]).toMatchObject({ action: 'dns_edit', before: { line: 3, data: ['1.1.1.1'] } })
    expect(text).toContain('1.1.1.1 → 9.9.9.9')
  })

  it('DNS: cria quando não existe; com vários iguais exige a linha ou add', async () => {
    const { calls, run } = setup()
    await run('cpanel_dns_set', {
      zone: 'exemplo.com',
      name: 'app',
      type: 'A',
      data: ['2.2.2.2'],
      ttl: 300,
    })
    expect(JSON.parse(calls.at(-1)!.params['add']![0]!)).toEqual({
      dname: 'app.exemplo.com.',
      ttl: 300,
      record_type: 'A',
      data: ['2.2.2.2'],
    })

    await expect(
      run('cpanel_dns_set', { zone: 'exemplo.com', name: '@', type: 'TXT', data: ['novo'] }),
    ).rejects.toThrow(/Há 2 registros TXT/)
    await run('cpanel_dns_set', {
      zone: 'exemplo.com',
      name: '@',
      type: 'TXT',
      data: ['novo'],
      add: true,
    })
    expect(calls.at(-1)!.params['add']).toHaveLength(1)
    await run('cpanel_dns_set', {
      zone: 'exemplo.com',
      name: '@',
      type: 'TXT',
      data: ['x'],
      line: 6,
    })
    expect(JSON.parse(calls.at(-1)!.params['edit']![0]!)).toMatchObject({ line_index: 6 })
  })

  it('DNS: não mexe em NS nem SOA, e remover guarda o registro', async () => {
    const { calls, history, run } = setup()
    await expect(
      run('cpanel_dns_set', { zone: 'exemplo.com', name: '@', type: 'NS', data: ['x.'] }),
    ).rejects.toThrow(/NS/)
    await expect(run('cpanel_dns_remove', { zone: 'exemplo.com', line: 2 })).rejects.toThrow(/NS/)
    await expect(
      run('cpanel_dns_set', { zone: 'exemplo.com', name: '@', type: 'A', data: ['x'], line: 1 }),
    ).rejects.toThrow(/SOA/)

    await run('cpanel_dns_remove', { zone: 'exemplo.com', line: 4 })
    expect(calls.at(-1)!.params['remove']).toEqual(['4'])
    expect(history.at(-1)).toMatchObject({
      action: 'dns_remove',
      before: { name: 'www.exemplo.com' },
    })
  })

  it('cpanel_read só aceita funções de consulta', async () => {
    const { calls, run } = setup({ 'Email/list_forwarders': [] })
    await run('cpanel_read', {
      module: 'Email',
      function: 'list_forwarders',
      params: { domain: 'exemplo.com' },
    })
    expect(calls[0]!.path).toBe('Email/list_forwarders')
    await expect(run('cpanel_read', { module: 'Email', function: 'delete_pop' })).rejects.toThrow(
      /só lê/,
    )
    await expect(
      run('cpanel_read', { module: 'Mysql', function: 'create_database' }),
    ).rejects.toThrow(/só lê/)
  })

  it('sem conta conectada, explica onde conectar', async () => {
    const tools = cpanelTools({
      client: () => null,
      storeSecret: () => {},
      approve: () => Promise.resolve(true),
      history: () => {},
    })
    await expect(
      Promise.resolve().then(() => tools[0]!.run({}, { sessionId: 's1' })),
    ).rejects.toThrow(/Configurações do Clawos/)
  })
})
