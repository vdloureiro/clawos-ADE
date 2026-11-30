import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mergeEnv, quoteEnvValue, resolveInside, writeEnvFile } from './envFile'

describe('envFile', () => {
  it('troca o valor no lugar, mantém o resto e acrescenta as novas no fim', () => {
    const before = '# banco\nDB_URL=antigo\nexport API_KEY = velho\nOUTRA=1\n'
    expect(mergeEnv(before, { DB_URL: 'novo', API_KEY: 'k2', NOVA: 'x y' })).toBe(
      '# banco\nDB_URL=novo\nAPI_KEY=k2\nOUTRA=1\nNOVA="x y"\n',
    )
    expect(mergeEnv('', { A: '1' })).toBe('A=1\n')
  })

  it('põe aspas e escapa quando o valor precisa', () => {
    expect(quoteEnvValue('sk_live_abc-123')).toBe('sk_live_abc-123')
    expect(quoteEnvValue('a b')).toBe('"a b"')
    expect(quoteEnvValue('p#ss"w$rd')).toBe('"p#ss\\"w\\$rd"')
  })

  it('não escreve fora da pasta da conversa', () => {
    expect(() => resolveInside('/proj', '../fora/.env')).toThrow(/dentro da pasta/)
    expect(() => resolveInside('/proj', '/etc/passwd')).toThrow(/dentro da pasta/)
    expect(resolveInside('/proj', 'apps/web/.env.local')).toBe('/proj/apps/web/.env.local')
  })

  it('grava o arquivo e protege no .gitignore uma vez só', () => {
    const root = mkdtempSync(join(tmpdir(), 'clawos-env-'))
    writeFileSync(join(root, '.gitignore'), 'node_modules')
    const first = writeEnvFile(root, '.env', { API_KEY: 'segredo' })
    expect(first).toEqual({ path: '.env', written: ['API_KEY'], gitignoreUpdated: true })
    expect(readFileSync(join(root, '.env'), 'utf8')).toBe('API_KEY=segredo\n')
    expect(readFileSync(join(root, '.gitignore'), 'utf8')).toContain('node_modules\n')
    expect(readFileSync(join(root, '.gitignore'), 'utf8')).toContain('/.env\n')
    expect(writeEnvFile(root, '.env', { OUTRA: '2' }).gitignoreUpdated).toBe(false)
    expect(readFileSync(join(root, '.env'), 'utf8')).toBe('API_KEY=segredo\nOUTRA=2\n')
  })

  it('respeita um .gitignore que já cobre .env', () => {
    const root = mkdtempSync(join(tmpdir(), 'clawos-env-'))
    writeFileSync(join(root, '.gitignore'), '.env*\n')
    expect(writeEnvFile(root, '.env.local', { A: '1' }).gitignoreUpdated).toBe(false)
  })
})
