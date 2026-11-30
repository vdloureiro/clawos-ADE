import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { BASE_RATE, type SystemVoice } from '@shared/voice'

const run = promisify(execFile)

/**
 * Fala pela voz do próprio sistema (macOS): sem chave, sem internet, e o texto não sai do
 * computador. O áudio é gerado num arquivo e tocado pela tela, que assim consegue medir o
 * volume para animar a esfera e parar a fala na hora de uma interrupção.
 */

let cached: SystemVoice[] | null = null

/** Vozes instaladas, com as do idioma do sistema primeiro. */
export async function listVoices(language: string): Promise<SystemVoice[]> {
  if (process.platform !== 'darwin') return []
  if (!cached) {
    const { stdout } = await run('say', ['-v', '?'])
    const seen = new Set<string>()
    cached = stdout.split('\n').flatMap((line) => {
      const match = /^(.+?)\s+([a-z]{2}_[A-Za-z0-9]+)\s+#/.exec(line)
      if (!match || seen.has(match[1]!)) return []
      seen.add(match[1]!)
      const id = match[1]!
      // "Luciana (Português (Brasil))" → "Luciana"; as versões melhoradas mantêm o aviso.
      const better = /Enhanced|Premium|Aprimorada/i.test(id)
      const label = id.replace(/\s*\(.*\)\s*$/, '') + (better ? ' (melhorada)' : '')
      return [{ id, label, locale: match[2]! }]
    })
  }
  const wanted = language.slice(0, 2).toLowerCase()
  const exact = language.replace('-', '_')
  const rank = (voice: SystemVoice) =>
    voice.locale === exact ? 0 : voice.locale.startsWith(wanted) ? 1 : 2
  return cached.filter((v) => rank(v) < 2).sort((a, b) => rank(a) - rank(b))
}

/** Gera o áudio (WAV) de uma frase. `speed` 1 = velocidade normal. */
export async function synthesize(
  text: string,
  voice: string | null,
  speed: number,
): Promise<Uint8Array> {
  if (process.platform !== 'darwin')
    throw new Error('A voz do sistema só está disponível no macOS.')
  const dir = join(tmpdir(), 'clawos-voz')
  await mkdir(dir, { recursive: true })
  const base = join(dir, randomUUID())
  const rate = Math.round(BASE_RATE * Math.min(1.6, Math.max(0.6, speed)))
  try {
    // O texto vai por arquivo: como argumento, uma frase começando com "-" viraria opção.
    await writeFile(`${base}.txt`, text.slice(0, 2000))
    await run(
      'say',
      [
        ...(voice ? ['-v', voice] : []),
        '-r',
        String(rate),
        '-o',
        `${base}.wav`,
        '--data-format=LEI16@22050',
        '-f',
        `${base}.txt`,
      ],
      { timeout: 20_000 },
    )
    return new Uint8Array(await readFile(`${base}.wav`))
  } finally {
    void rm(`${base}.txt`, { force: true })
    void rm(`${base}.wav`, { force: true })
  }
}
