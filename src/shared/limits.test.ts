import { describe, expect, it } from 'vitest'
import { DEFAULT_LIMIT_WAIT, detectLimit } from './limits'

const MIN = 60_000
// 10:00 de um dia qualquer, no fuso local (as mensagens citam o horário local).
const now = new Date(2026, 10, 30, 10, 0, 0).getTime()
const at = (h: number, m = 0, day = 30) => new Date(2026, 10, day, h, m, 0).getTime()

describe('detectLimit', () => {
  it('ignora texto comum e respostas longas que só mencionam o assunto', () => {
    expect(detectLimit('Pronto, criei o arquivo.', now)).toBeNull()
    expect(detectLimit('Implementei o rate limit da API. '.repeat(40), now)).toBeNull()
  })

  it('usa o horário de renovação citado na mensagem', () => {
    expect(detectLimit('Claude usage limit reached. Your limit will reset at 3pm.', now)).toBe(
      at(15) + MIN,
    )
    expect(detectLimit('Usage limit reached — resets 11:30am', now)).toBe(at(11, 30) + MIN)
    // Horário que já passou hoje: é amanhã (limitado ao teto de espera de 6 h).
    expect(detectLimit('Limit reached. Resets at 9am.', now)).toBe(now + 6 * 60 * MIN)
  })

  it('usa a duração citada, ou o padrão quando não há nenhuma', () => {
    expect(detectLimit('Rate limit exceeded. Try again in 5 minutes.', now)).toBe(now + 6 * MIN)
    expect(detectLimit('429 Too Many Requests', now)).toBe(now + DEFAULT_LIMIT_WAIT + MIN)
    expect(detectLimit('Você atingiu o limite de uso. Tente em 2 horas.', now)).toBe(
      now + 121 * MIN,
    )
  })

  it('sobrecarga passageira espera pouco', () => {
    expect(detectLimit('API Error: 529 Overloaded', now)).toBe(now + 3 * MIN)
  })
})
