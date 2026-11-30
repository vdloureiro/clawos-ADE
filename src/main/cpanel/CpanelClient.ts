/** Acesso a uma conta cPanel (HostGator e outras hospedagens) por token de API. */
export interface CpanelCredentials {
  /** Servidor do cPanel, ex.: `br123.hostgator.com.br` (porta 2083 se não vier outra). */
  host: string
  user: string
  token: string
}

type Params = Record<string, string | number | string[] | undefined>

interface UapiResponse<T> {
  status: number
  data: T
  errors: string[] | null
}

/** `https://servidor:2083` a partir do que o usuário digitou (com ou sem https e porta). */
export function cpanelBaseUrl(host: string): string {
  const clean = host
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
  if (!/^[\w.-]+(:\d+)?$/.test(clean)) throw new Error(`Servidor do cPanel inválido: ${host}`)
  return `https://${clean.includes(':') ? clean : `${clean}:2083`}`
}

/**
 * Cliente da API do cPanel (UAPI). O token vai só no cabeçalho, daqui para o servidor:
 * os agentes usam as ferramentas do Clawos e nunca recebem a credencial.
 */
export class CpanelClient {
  private readonly base: string

  constructor(
    private readonly credentials: CpanelCredentials,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.base = cpanelBaseUrl(credentials.host)
  }

  async call<T = unknown>(module: string, fn: string, params: Params = {}): Promise<T> {
    if (!/^\w+$/.test(module) || !/^\w+$/.test(fn))
      throw new Error(`Função do cPanel inválida: ${module}/${fn}`)
    const body = new URLSearchParams()
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined) continue
      for (const item of Array.isArray(value) ? value : [value]) body.append(key, String(item))
    }
    let response: Response
    try {
      response = await this.fetchImpl(`${this.base}/execute/${module}/${fn}`, {
        method: 'POST',
        headers: {
          Authorization: `cpanel ${this.credentials.user}:${this.credentials.token}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
        signal: AbortSignal.timeout(30_000),
      })
    } catch (error) {
      throw new Error(
        `Não foi possível falar com o cPanel (${this.base}): ${String((error as Error)?.message ?? error)}`,
        { cause: error },
      )
    }
    if (response.status === 401 || response.status === 403)
      throw new Error('O cPanel recusou o acesso: confira o usuário e o token de API.')
    if (!response.ok) throw new Error(`O cPanel respondeu com erro ${response.status}.`)
    const json = (await response.json()) as UapiResponse<T>
    if (json.status !== 1)
      throw new Error(json.errors?.join(' ') || `O cPanel recusou ${module}/${fn}.`)
    return json.data
  }
}

// ---------------------------------------------------------------------------
// DNS

export interface DnsRecord {
  /** Linha na zona: é ela que identifica o registro para editar ou remover. */
  line: number
  name: string
  type: string
  ttl: number
  data: string[]
}

interface ZoneLine {
  line_index: number
  type: string
  record_type?: string
  dname_b64?: string
  ttl?: number
  data_b64?: string[]
}

const decode = (value: string): string => Buffer.from(value, 'base64').toString('utf8')

/** Nome sem ponto final e em minúsculas, para comparar. */
export const dnsName = (name: string): string => name.trim().toLowerCase().replace(/\.$/, '')

/** Nome completo dentro da zona: `@` é a própria zona, `www` vira `www.zona`. */
export function fullDnsName(name: string, zone: string): string {
  const clean = dnsName(name)
  const root = dnsName(zone)
  if (clean === '@' || clean === '' || clean === root) return root
  return clean.endsWith(`.${root}`) ? clean : `${clean}.${root}`
}

export function parseZone(lines: ZoneLine[]): { serial: string; records: DnsRecord[] } {
  const records = lines
    .filter((l) => l.type === 'record' && l.record_type && l.dname_b64)
    .map((l) => ({
      line: l.line_index,
      name: dnsName(decode(l.dname_b64!)),
      type: l.record_type!,
      ttl: l.ttl ?? 14400,
      data: (l.data_b64 ?? []).map(decode),
    }))
  const serial = records.find((r) => r.type === 'SOA')?.data[2]
  if (!serial) throw new Error('Zona sem registro SOA: não é possível editar.')
  return { serial, records }
}

export async function readZone(client: CpanelClient, zone: string) {
  return parseZone(await client.call<ZoneLine[]>('DNS', 'parse_zone', { zone: dnsName(zone) }))
}

/** Uma alteração na zona. O número de série evita gravar por cima de outra edição. */
export async function editZone(
  client: CpanelClient,
  zone: string,
  serial: string,
  change: {
    add?: Omit<DnsRecord, 'line'>
    edit?: DnsRecord
    remove?: number
  },
): Promise<void> {
  const record = (r: Omit<DnsRecord, 'line'> & { line?: number }) =>
    JSON.stringify({
      ...(r.line !== undefined && { line_index: r.line }),
      // Ponto final: nome absoluto, sem o cPanel acrescentar a zona de novo.
      dname: `${dnsName(r.name)}.`,
      ttl: r.ttl,
      record_type: r.type,
      data: r.data,
    })
  await client.call('DNS', 'mass_edit_zone', {
    zone: dnsName(zone),
    serial,
    add: change.add ? [record(change.add)] : undefined,
    edit: change.edit ? [record(change.edit)] : undefined,
    remove: change.remove !== undefined ? [String(change.remove)] : undefined,
  })
}
