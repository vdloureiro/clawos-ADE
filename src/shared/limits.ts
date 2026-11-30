/**
 * Limite da assinatura do agente (Claude, Codex): reconhece a mensagem de "limite
 * atingido" e estima quando dá para retomar, para o Clawos pausar o time e voltar sozinho.
 */

const LIMIT =
  /(usage limit|rate limit|limit reached|limit will reset|out of (extra )?usage|quota exceeded|too many requests|\b429\b|limite de uso|limite atingido)/i
/** Sobrecarga passageira do provedor: vale esperar pouco. */
const TRANSIENT = /(overloaded|\b529\b|temporarily unavailable|service unavailable)/i

const MINUTE = 60_000
/** Sem horário na mensagem, tenta de novo depois deste tempo. */
export const DEFAULT_LIMIT_WAIT = 15 * MINUTE
const TRANSIENT_WAIT = 2 * MINUTE
/** Nunca espera mais que isto de uma vez (o limite semanal pode citar um dia distante). */
const MAX_WAIT = 6 * 60 * MINUTE

/** Horário citado na mensagem ("resets at 3pm", "reset at 15:30") → próximo instante assim. */
function resetAt(text: string, now: number): number | null {
  const match =
    /reset(?:s|ting)?(?:\s+\w+){0,3}?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i.exec(text)
  if (!match) return null
  let hour = Number(match[1])
  const minute = Number(match[2] ?? 0)
  const period = match[3]?.toLowerCase()
  if (period === 'pm' && hour < 12) hour += 12
  if (period === 'am' && hour === 12) hour = 0
  if (hour > 23 || minute > 59) return null
  const date = new Date(now)
  date.setHours(hour, minute, 0, 0)
  if (date.getTime() <= now) date.setDate(date.getDate() + 1)
  return date.getTime()
}

/** "try again in 5 minutes", "in 2 hours", "em 30 minutos" → duração em ms. */
function waitFor(text: string): number | null {
  const match =
    /\b(?:in|em|after|daqui a)\s+(\d+)\s*(second|segundo|minute|minuto|min|hour|hora|h)\w*/i.exec(
      text,
    )
  if (!match) return null
  const amount = Number(match[1])
  const unit = match[2]!.toLowerCase()
  if (unit.startsWith('s')) return Math.max(MINUTE, amount * 1000)
  return unit.startsWith('h') ? amount * 60 * MINUTE : amount * MINUTE
}

/**
 * Se `text` é um aviso de limite, devolve até quando esperar (ms desde 1970); senão null.
 * Textos longos não contam: uma resposta que só menciona "rate limit" não é o aviso.
 */
export function detectLimit(text: string, now: number): number | null {
  if (text.length > 600) return null
  const limited = LIMIT.test(text)
  if (!limited && !TRANSIENT.test(text)) return null
  const until =
    resetAt(text, now) ??
    (waitFor(text) !== null ? now + waitFor(text)! : null) ??
    now + (limited ? DEFAULT_LIMIT_WAIT : TRANSIENT_WAIT)
  // Um minuto de folga: retomar em cima da hora costuma bater no limite de novo.
  return Math.min(until + MINUTE, now + MAX_WAIT)
}
