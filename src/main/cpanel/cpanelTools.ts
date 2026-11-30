import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { ClawosTool } from '../clawos/tools'
import {
  dnsName,
  editZone,
  fullDnsName,
  readZone,
  type CpanelClient,
  type DnsRecord,
} from './CpanelClient'

export interface CpanelToolDeps {
  /** Cliente da conta conectada, ou null se o usuário ainda não conectou o cPanel. */
  client: () => CpanelClient | null
  /** Guarda um valor no cofre do projeto da conversa (senhas de e-mail criadas aqui). */
  storeSecret: (sessionId: string, name: string, value: string) => void
  /** Pede aprovação ao usuário no chat (ações sem volta). */
  approve: (sessionId: string, title: string) => Promise<boolean>
  /** Registra o estado anterior de uma alteração, para dar para desfazer. */
  history: (entry: Record<string, unknown>) => void
}

const NOT_CONNECTED =
  'O cPanel (HostGator) não está conectado. Peça ao usuário para conectar em Configurações do Clawos → HostGator (cPanel).'

/** Funções da API liberadas no `cpanel_read`: só as que consultam. */
const READ_ONLY =
  /^(list|get|fetch|parse|has|is|count|check|lookup|resolve|read|stats|query|verify|search|browse|dump)/i

/** Tipos que derrubam o domínio inteiro se mexidos errado: fora das ferramentas de DNS. */
const PROTECTED_TYPES = new Set(['SOA', 'NS'])

function splitEmail(email: string): { local: string; domain: string } {
  const match = /^([^@\s]+)@([^@\s]+\.[^@\s]+)$/.exec(email.trim().toLowerCase())
  if (!match) throw new Error(`E-mail inválido: ${email}`)
  return { local: match[1]!, domain: match[2]! }
}

/** Nome da variável do cofre para a senha de uma caixa: `EMAIL_CONTATO_EXEMPLO_COM_PASSWORD`. */
export function emailSecretName(email: string): string {
  return `EMAIL_${email.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_PASSWORD`
}

/** Senha forte que passa na política do cPanel (maiúscula, minúscula, número e símbolo). */
export function generatePassword(): string {
  return `${randomBytes(18).toString('base64url')}aZ9!`
}

const json = (value: unknown) => JSON.stringify(value, null, 2)

/**
 * Ferramentas de cPanel para os agentes: e-mails, subdomínios e DNS da conta conectada.
 * Regra de autonomia: criar e alterar é automático (com o estado anterior guardado);
 * apagar o que não tem volta pede aprovação no chat.
 */
export function cpanelTools(deps: CpanelToolDeps): ClawosTool[] {
  const client = (): CpanelClient => {
    const current = deps.client()
    if (!current) throw new Error(NOT_CONNECTED)
    return current
  }

  return [
    {
      name: 'cpanel_list_domains',
      description:
        'Domínios da conta cPanel/HostGator conectada: principal, adicionais, estacionados e subdomínios.',
      input: {},
      run: async () => json(await client().call('DomainInfo', 'list_domains')),
    },
    {
      name: 'cpanel_list_emails',
      description: 'Caixas de e-mail da conta cPanel, opcionalmente só de um domínio.',
      input: { domain: z.string().optional().describe('Filtrar por domínio, ex.: exemplo.com') },
      run: async (args) => {
        const domain = (args['domain'] as string | undefined)?.toLowerCase()
        const boxes = await client().call<{ email: string; suspended_login: number }[]>(
          'Email',
          'list_pops',
        )
        return json(
          boxes
            .filter((b) => !domain || b.email.toLowerCase().endsWith(`@${domain}`))
            .map((b) => ({ email: b.email, suspensa: b.suspended_login === 1 })),
        )
      },
    },
    {
      name: 'cpanel_create_email',
      description:
        'Cria uma caixa de e-mail no cPanel. A senha é gerada pelo Clawos e guardada no cofre do projeto; você recebe só o nome da variável (use write_env_file se o código precisar dela).',
      input: {
        email: z.string().describe('Endereço completo, ex.: contato@exemplo.com'),
        quota_mb: z.number().optional().describe('Cota em MB (padrão: 1024; 0 = ilimitada)'),
      },
      run: async (args, caller) => {
        const { local, domain } = splitEmail(args['email'] as string)
        const password = generatePassword()
        await client().call('Email', 'add_pop', {
          email: local,
          domain,
          password,
          quota: (args['quota_mb'] as number | undefined) ?? 1024,
        })
        const secret = emailSecretName(`${local}@${domain}`)
        deps.storeSecret(caller.sessionId, secret, password)
        return `Caixa ${local}@${domain} criada. A senha está no cofre do projeto como ${secret} (o valor não é mostrado). Servidor de entrada/saída: mail.${domain}.`
      },
    },
    {
      name: 'cpanel_reset_email_password',
      description:
        'Troca a senha de uma caixa de e-mail por uma nova gerada pelo Clawos, guardada no cofre do projeto.',
      input: { email: z.string().describe('Endereço completo da caixa') },
      run: async (args, caller) => {
        const { local, domain } = splitEmail(args['email'] as string)
        const password = generatePassword()
        await client().call('Email', 'passwd_pop', { email: local, domain, password })
        const secret = emailSecretName(`${local}@${domain}`)
        deps.storeSecret(caller.sessionId, secret, password)
        return `Senha de ${local}@${domain} trocada. A nova está no cofre do projeto como ${secret}.`
      },
    },
    {
      name: 'cpanel_delete_email',
      description:
        'Apaga uma caixa de e-mail e TODAS as mensagens dela. Não tem volta: o Clawos pede aprovação ao usuário antes.',
      input: { email: z.string().describe('Endereço completo da caixa') },
      run: async (args, caller) => {
        const { local, domain } = splitEmail(args['email'] as string)
        const api = client()
        const approved = await deps.approve(
          caller.sessionId,
          `Apagar a caixa de e-mail ${local}@${domain} e todas as mensagens (sem volta)`,
        )
        if (!approved) return `O usuário não aprovou apagar ${local}@${domain}. Nada foi alterado.`
        await api.call('Email', 'delete_pop', { email: local, domain })
        return `Caixa ${local}@${domain} apagada.`
      },
    },
    {
      name: 'cpanel_add_forwarder',
      description: 'Cria um redirecionamento: mensagens para um endereço seguem para outro.',
      input: {
        email: z.string().describe('Endereço de origem, ex.: vendas@exemplo.com'),
        forward_to: z.string().describe('Endereço de destino'),
      },
      run: async (args) => {
        const { local, domain } = splitEmail(args['email'] as string)
        const target = splitEmail(args['forward_to'] as string)
        await client().call('Email', 'add_forwarder', {
          domain,
          email: local,
          fwdopt: 'fwd',
          fwdemail: `${target.local}@${target.domain}`,
        })
        return `Redirecionamento criado: ${local}@${domain} → ${target.local}@${target.domain}.`
      },
    },
    {
      name: 'cpanel_create_subdomain',
      description: 'Cria um subdomínio num domínio da conta, apontando para uma pasta do servidor.',
      input: {
        subdomain: z.string().describe('Só a parte nova, ex.: app (para app.exemplo.com)'),
        domain: z.string().describe('Domínio existente na conta, ex.: exemplo.com'),
        dir: z
          .string()
          .optional()
          .describe('Pasta dos arquivos, relativa à home (padrão: public_html/<subdomínio>)'),
      },
      run: async (args) => {
        const sub = (args['subdomain'] as string).trim().toLowerCase()
        const domain = dnsName(args['domain'] as string)
        if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(sub))
          throw new Error(`Subdomínio inválido: ${sub}`)
        const dir = (args['dir'] as string | undefined)?.trim() || `public_html/${sub}`
        await client().call('SubDomain', 'addsubdomain', { domain: sub, rootdomain: domain, dir })
        return `Subdomínio ${sub}.${domain} criado, servindo a pasta ${dir}.`
      },
    },
    {
      name: 'cpanel_dns_list',
      description:
        'Registros DNS de uma zona (domínio) da conta. Cada registro traz a `line`, usada para editar ou remover.',
      input: {
        zone: z.string().describe('Domínio da zona, ex.: exemplo.com'),
        type: z.string().optional().describe('Filtrar por tipo: A, CNAME, TXT, MX…'),
        name: z.string().optional().describe('Filtrar por nome, ex.: www ou www.exemplo.com'),
      },
      run: async (args) => {
        const zone = args['zone'] as string
        const type = (args['type'] as string | undefined)?.toUpperCase()
        const name = args['name'] ? fullDnsName(args['name'] as string, zone) : undefined
        const { records } = await readZone(client(), zone)
        return json(records.filter((r) => (!type || r.type === type) && (!name || r.name === name)))
      },
    },
    {
      name: 'cpanel_dns_set',
      description:
        'Cria ou altera um registro DNS. Se já existe um registro com o mesmo nome e tipo, ele é alterado (o valor anterior fica guardado pelo Clawos para desfazer); se existem vários, informe a `line`. Não mexe em NS nem SOA.',
      input: {
        zone: z.string().describe('Domínio da zona, ex.: exemplo.com'),
        name: z.string().describe('Nome do registro: @, www, ou o nome completo'),
        type: z.string().describe('A, AAAA, CNAME, TXT, MX, SRV, CAA'),
        data: z
          .array(z.string())
          .describe('Valores, na ordem do tipo. A: ["1.2.3.4"]; MX: ["10", "mail.exemplo.com"]'),
        ttl: z.number().optional().describe('TTL em segundos (padrão: 14400)'),
        line: z.number().optional().describe('Linha exata a alterar, quando há mais de uma'),
        add: z
          .boolean()
          .optional()
          .describe('true para acrescentar mais um registro com o mesmo nome e tipo (ex.: TXT)'),
      },
      run: async (args) => {
        const zone = dnsName(args['zone'] as string)
        const type = (args['type'] as string).toUpperCase()
        if (PROTECTED_TYPES.has(type))
          throw new Error(
            `Registros ${type} não são alterados pelo Clawos (risco de derrubar o domínio).`,
          )
        const name = fullDnsName(args['name'] as string, zone)
        const data = args['data'] as string[]
        const line = args['line'] as number | undefined
        const api = client()
        const { serial, records } = await readZone(api, zone)
        const same = records.filter((r) => r.name === name && r.type === type)
        const target =
          line !== undefined
            ? records.find((r) => r.line === line)
            : args['add']
              ? undefined
              : same[0]
        if (line !== undefined && !target) throw new Error(`Não há registro na linha ${line}.`)
        if (line === undefined && !args['add'] && same.length > 1)
          throw new Error(
            `Há ${same.length} registros ${type} para ${name}. Informe a "line" do que deve mudar (veja cpanel_dns_list) ou use add: true.`,
          )
        if (target && PROTECTED_TYPES.has(target.type))
          throw new Error(
            `A linha ${target.line} é um registro ${target.type}, que o Clawos não altera.`,
          )
        const next = {
          name,
          type,
          ttl: (args['ttl'] as number | undefined) ?? target?.ttl ?? 14400,
          data,
        }
        if (target) {
          deps.history({ action: 'dns_edit', zone, before: target, after: next })
          await editZone(api, zone, serial, { edit: { ...next, line: target.line } })
          return `Registro ${type} de ${name} alterado: ${target.data.join(' ')} → ${data.join(' ')}. O valor anterior ficou guardado.`
        }
        deps.history({ action: 'dns_add', zone, after: next })
        await editZone(api, zone, serial, { add: next })
        return `Registro ${type} criado: ${name} → ${data.join(' ')}.`
      },
    },
    {
      name: 'cpanel_dns_remove',
      description:
        'Remove um registro DNS pela `line`. O registro removido fica guardado pelo Clawos para dar para recriar. Não remove NS nem SOA.',
      input: {
        zone: z.string().describe('Domínio da zona'),
        line: z.number().describe('Linha do registro (veja cpanel_dns_list)'),
      },
      run: async (args) => {
        const zone = dnsName(args['zone'] as string)
        const api = client()
        const { serial, records } = await readZone(api, zone)
        const target: DnsRecord | undefined = records.find((r) => r.line === args['line'])
        if (!target) throw new Error(`Não há registro na linha ${String(args['line'])}.`)
        if (PROTECTED_TYPES.has(target.type))
          throw new Error(`Registros ${target.type} não são removidos pelo Clawos.`)
        deps.history({ action: 'dns_remove', zone, before: target })
        await editZone(api, zone, serial, { remove: target.line })
        return `Registro removido: ${target.type} ${target.name} → ${target.data.join(' ')}. Ficou guardado para recriar se precisar.`
      },
    },
    {
      name: 'cpanel_read',
      description:
        'Consulta qualquer função de LEITURA da API do cPanel (UAPI) que não tenha ferramenta própria, ex.: Email/list_forwarders, SSL/installed_hosts, Mysql/list_databases. Funções que alteram algo são recusadas.',
      input: {
        module: z.string().describe('Módulo UAPI, ex.: Email'),
        function: z.string().describe('Função de consulta, ex.: list_forwarders'),
        params: z.record(z.string(), z.string()).optional().describe('Parâmetros da função'),
      },
      run: async (args) => {
        const fn = args['function'] as string
        if (!READ_ONLY.test(fn))
          throw new Error(`"${fn}" não é uma função de consulta. O cpanel_read só lê.`)
        return json(
          await client().call(
            args['module'] as string,
            fn,
            (args['params'] ?? {}) as Record<string, string>,
          ),
        )
      },
    },
  ]
}
