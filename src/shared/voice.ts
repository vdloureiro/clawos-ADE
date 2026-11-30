/**
 * Modo voz do maestro: o que é dito vira texto (transcrição local), o maestro responde
 * em texto e a resposta é lida em voz alta, frase por frase, pela voz do sistema.
 */

export interface SystemVoice {
  /** Nome que o sistema usa para escolher a voz. */
  id: string
  /** Nome curto, para mostrar. */
  label: string
  /** Idioma, ex.: pt_BR. */
  locale: string
}

/** Instrução que acompanha (sem aparecer na conversa) cada mensagem no modo voz. */
export const VOICE_NOTE =
  '(Modo voz ligado: o usuário está falando com você e vai OUVIR a resposta. Responda como numa conversa, em uma a três frases curtas e naturais, sem listas, sem markdown, sem código e sem citar nomes de ferramentas. Se a mensagem é um relato de um Gerente, conte o resultado em uma ou duas frases.)'

/** Frases curtas ditas na hora quando a resposta demora a começar. */
export const ACKNOWLEDGEMENTS = ['Certo.', 'Um instante.', 'Já vejo isso.', 'Deixa comigo.']

/** Palavras por minuto da voz do sistema na velocidade normal. */
export const BASE_RATE = 185

/** Tira o que não se fala: formatação, código, links, emojis. */
export function speakable(text: string): string {
  return (
    text
      // Blocos de código não são lidos.
      .replace(/```[\s\S]*?(```|$)/g, ' ')
      .replace(/`([^`]*)`/g, (_, code: string) => code.replace(/_/g, ' '))
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/https?:\/\/\S+/g, 'o link')
      // Títulos, citações e marcadores de lista no começo da linha.
      .replace(/^\s{0,3}(#{1,6}|>|[-*+•]|\d+[.)])\s+/gm, '')
      .replace(/\*\*|__|~~|\*|(?<![\p{L}\d])_|_(?![\p{L}\d])/gu, '')
      .replace(/\|/g, ', ')
      .replace(/[\p{Extended_Pictographic}️‍]/gu, '')
      .replace(/\s+/g, ' ')
      .trim()
  )
}

/**
 * Corta em frases o texto que chega aos poucos, para a fala começar na primeira frase
 * sem esperar a resposta inteira. Recebe sempre o texto acumulado e devolve só as frases
 * novas que já terminaram.
 */
export class SentenceSplitter {
  private consumed = 0

  /** Frases completas que apareceram desde a última chamada. */
  push(full: string): string[] {
    const out: string[] = []
    for (;;) {
      const rest = full.slice(this.consumed)
      // Blocos de código não são lidos: só procura o fim de frase antes do bloco, e pula
      // o bloco inteiro quando ele fecha.
      const fence = rest.indexOf('```')
      const match = /[.!?…](?=["')\]]*\s)["')\]]*|\n+/.exec(
        fence >= 0 ? rest.slice(0, fence) : rest,
      )
      if (!match) {
        const close = fence >= 0 ? rest.indexOf('```', fence + 3) : -1
        if (close < 0) break
        const before = speakable(rest.slice(0, fence))
        this.consumed += close + 3
        if (/[\p{L}\d]/u.test(before)) out.push(before)
        continue
      }
      const end = match.index + match[0].length
      const sentence = speakable(rest.slice(0, end))
      this.consumed += end
      if (/[\p{L}\d]/u.test(sentence)) out.push(sentence)
    }
    return out
  }

  /** O que sobrou quando a resposta terminou (a última frase, sem pontuação depois). */
  flush(full: string): string[] {
    const rest = speakable(full.slice(this.consumed))
    this.consumed = full.length
    return /[\p{L}\d]/u.test(rest) ? [rest] : []
  }
}

const NOISE = [
  /^[\s\p{P}]*$/u,
  /^[[(].*[\])]$/,
  /legendas? (pela|por|da) comunidade/i,
  /amara\.org/i,
  /^(obrigad[oa]( por assistir)?|tchau|e aí)[\s\p{P}]*$/iu,
  /inscreva-se/i,
]

/**
 * A transcrição é só ruído? O Whisper inventa frases típicas de legenda ("Obrigado por
 * assistir") quando recebe silêncio ou barulho de fundo.
 */
export function isNoise(transcript: string): boolean {
  const text = transcript.trim()
  return text.length < 2 || NOISE.some((pattern) => pattern.test(text))
}

/** Modelo mais rápido entre os que a sessão oferece (para a pausa ficar curta). */
export function fastModel(options: { value: string; name: string }[]): string | null {
  for (const wanted of [/haiku/i, /sonnet/i]) {
    const found = options.find((o) => wanted.test(o.value) || wanted.test(o.name))
    if (found) return found.value
  }
  return null
}
