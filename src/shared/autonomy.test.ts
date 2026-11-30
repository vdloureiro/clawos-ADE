import { describe, expect, it } from 'vitest'
import {
  autonomyInstructions,
  classifyAction,
  continuationDecision,
  continuationPrompt,
  type ActionInfo,
} from './autonomy'

const cwd = '/Users/x/proj'
const bash = (command: string): ActionInfo => ({
  title: command,
  kind: 'execute',
  input: { command },
  cwd,
})
const decide = (command: string) => classifyAction(bash(command)).decision

describe('classifyAction', () => {
  it('deixa passar o trabalho normal', () => {
    for (const command of [
      'npm test',
      'pnpm build && pnpm lint',
      'git add -A && git commit -m "feat: x"',
      'git push origin main',
      'git push -u origin feature/x',
      'rm -rf node_modules dist',
      'rm -rf ./.next',
      'rm src/old.ts',
      'rm -f /Users/x/proj/tmp/a.log',
      'git reset --hard HEAD~1',
      'vercel deploy --prod',
      'echo "pronto"',
      'echo $HOME',
      'cat package.json',
      'grep -r "environment" src',
      'supabase db push',
      'cat .envrc.example.md',
    ])
      expect(decide(command), command).toBe('allow')
  })

  it('pede aprovação para exclusões sem volta', () => {
    for (const command of [
      'git push --force origin main',
      'git push -f',
      'git push origin +main',
      'git push origin --delete release',
      'git clean -fdx',
      'rm -rf src',
      'rm -rf .',
      'rm -rf ~/Documents/x',
      'rm /etc/hosts',
      'rm -rf ../outro-projeto',
      'psql -c "DROP TABLE users"',
      'psql -c "delete from orders where id > 0"',
      'supabase db reset',
      'npx prisma migrate reset',
      'terraform destroy -auto-approve',
      'docker volume rm pgdata',
      'gh repo delete x/y --yes',
      'cd api && rm -rf migrations',
    ])
      expect(decide(command), command).toBe('ask')
  })

  it('pede aprovação para o que exporia chaves', () => {
    for (const command of [
      'printenv',
      'env',
      'env | grep STRIPE',
      'cat .env',
      'cat apps/web/.env.local',
      'grep KEY .env',
      'echo $STRIPE_SECRET_KEY',
      'echo "token: ${API_TOKEN}"',
      'cat ~/.aws/credentials',
    ])
      expect(decide(command), command).toBe('ask')
  })

  it('pede aprovação para o que pode gerar cobrança, inclusive em ferramentas de MCP', () => {
    expect(decide('stripe subscriptions create --customer cus_1')).toBe('ask')
    expect(decide('vercel billing upgrade-plan pro')).toBe('ask')
    expect(
      classifyAction({
        title: 'mcp__hostinger__execute',
        kind: 'other',
        input: { operation: 'domains_purchaseNewDomainV1', domain: 'x.com' },
        cwd,
      }),
    ).toMatchObject({ decision: 'ask', reason: expect.stringContaining('cobrança') })
    expect(
      classifyAction({
        title: 'mcp__hostinger__execute',
        input: { operation: 'DNS_getRecordsV1' },
        cwd,
      }).decision,
    ).toBe('allow')
  })

  it('SQL destrutivo num MCP também é barrado; apagar arquivo fora do projeto idem', () => {
    expect(
      classifyAction({
        title: 'mcp__supabase__execute_sql',
        input: { query: 'TRUNCATE TABLE logs' },
        cwd,
      }).decision,
    ).toBe('ask')
    expect(
      classifyAction({ title: 'Delete file', kind: 'delete', paths: ['/Users/x/outro/a.txt'], cwd })
        .decision,
    ).toBe('ask')
    expect(
      classifyAction({ title: 'Delete file', kind: 'delete', paths: ['/Users/x/proj/a.txt'], cwd })
        .decision,
    ).toBe('allow')
  })

  it('código sobre pagamento não é confundido com um pagamento de verdade', () => {
    expect(
      classifyAction({
        title: 'Edit src/checkout/purchase.ts',
        kind: 'edit',
        input: { new_string: 'await stripe.subscriptions.create(...)' },
        paths: ['/Users/x/proj/src/checkout/purchase.ts'],
        cwd,
      }).decision,
    ).toBe('allow')
    expect(decide('git checkout -b feature/billing')).toBe('allow')
    expect(decide('npm test src/billing.test.ts')).toBe('allow')
  })

  it('regras do projeto pedem aprovação quando o trecho aparece', () => {
    expect(classifyAction(bash('npm run deploy:prod'), ['deploy:prod'])).toEqual({
      decision: 'ask',
      reason: 'Regra do projeto: "deploy:prod"',
    })
    expect(classifyAction(bash('npm test'), ['deploy:prod', 'ab']).decision).toBe('allow')
  })
})

describe('instruções', () => {
  it('supervisionado só leva a definição de pronto; sem nada, não acrescenta texto', () => {
    expect(autonomyInstructions(undefined)).toBeUndefined()
    expect(autonomyInstructions({ level: 'supervised' })).toBeUndefined()
    expect(autonomyInstructions({ level: 'supervised', done: ['Os testes passam'] })).toMatch(
      /^Definição de pronto[\s\S]*- Os testes passam$/,
    )
  })

  it('autônomo traz as regras, as regras extras e o report_status', () => {
    const text = autonomyInstructions({
      level: 'limited',
      done: ['Build ok'],
      alwaysAsk: ['mexer no cron'],
    })!
    expect(text).toContain('cobrança nova')
    expect(text).toContain('exclusão sem volta')
    expect(text).toContain('mexer no cron')
    expect(text).toContain('report_status')
    expect(text).toContain('- Build ok')
    expect(continuationPrompt({ done: ['Build ok'] })).toContain('Build ok')
  })
})

describe('continuação automática', () => {
  const base = {
    autonomy: { level: 'limited' as const },
    stopReason: 'end_turn',
    worked: true,
    reported: false,
    count: 0,
    queued: false,
  }

  it('manda continuar quando o agente trabalhou e parou sem informar o estado', () => {
    expect(continuationDecision(base)).toBe('continue')
    expect(continuationDecision({ ...base, autonomy: { level: 'free' } })).toBe('continue')
  })

  it('não insiste em resposta simples, tarefa informada, cancelamento ou modo supervisionado', () => {
    expect(continuationDecision({ ...base, worked: false })).toBe('none')
    expect(continuationDecision({ ...base, reported: true })).toBe('none')
    expect(continuationDecision({ ...base, stopReason: 'cancelled' })).toBe('none')
    expect(continuationDecision({ ...base, queued: true })).toBe('none')
    expect(continuationDecision({ ...base, autonomy: { level: 'supervised' } })).toBe('none')
    expect(continuationDecision({ ...base, autonomy: undefined })).toBe('none')
  })

  it('respeita o limite do projeto e o desligado', () => {
    expect(continuationDecision({ ...base, count: 2 })).toBe('continue')
    expect(continuationDecision({ ...base, count: 3 })).toBe('limit')
    expect(
      continuationDecision({
        ...base,
        count: 1,
        autonomy: { level: 'limited', maxContinuations: 1 },
      }),
    ).toBe('limit')
    expect(
      continuationDecision({ ...base, autonomy: { level: 'limited', maxContinuations: 0 } }),
    ).toBe('none')
  })
})
