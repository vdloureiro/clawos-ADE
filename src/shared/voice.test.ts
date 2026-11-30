import { describe, expect, it } from 'vitest'
import { fastModel, isNoise, SentenceSplitter, speakable } from './voice'

describe('speakable', () => {
  it('tira formatação, código e links', () => {
    expect(speakable('**Pronto!** Entreguei ao `report_status` do [Gerente](https://x.y).')).toBe(
      'Pronto! Entreguei ao report status do Gerente.',
    )
    expect(speakable('## Título\n- item um\n- item dois')).toBe('Título item um item dois')
    expect(speakable('Veja:\n```js\nconst a = 1\n```\nFim.')).toBe('Veja: Fim.')
    expect(speakable('Abra https://exemplo.com/pagina agora 🚀')).toBe('Abra o link agora')
  })
})

describe('SentenceSplitter', () => {
  it('entrega cada frase assim que ela termina', () => {
    const splitter = new SentenceSplitter()
    expect(splitter.push('Certo, entre')).toEqual([])
    expect(splitter.push('Certo, entreguei ao gerente. Ele av')).toEqual([
      'Certo, entreguei ao gerente.',
    ])
    expect(splitter.push('Certo, entreguei ao gerente. Ele avisa quando terminar')).toEqual([])
    expect(splitter.flush('Certo, entreguei ao gerente. Ele avisa quando terminar')).toEqual([
      'Ele avisa quando terminar',
    ])
  })

  it('não corta números nem lê código', () => {
    const splitter = new SentenceSplitter()
    expect(splitter.push('A versão 1.5 saiu! Veja:\n```\nnpm i\n')).toEqual([
      'A versão 1.5 saiu!',
      'Veja:',
    ])
    expect(splitter.push('A versão 1.5 saiu! Veja:\n```\nnpm i\n```\nPronto. ')).toEqual([
      'Pronto.',
    ])
  })
})

describe('isNoise', () => {
  it('descarta as frases que o Whisper inventa no silêncio', () => {
    expect(isNoise('Legendas pela comunidade Amara.org')).toBe(true)
    expect(isNoise('Obrigado.')).toBe(true)
    expect(isNoise('[Música]')).toBe(true)
    expect(isNoise(' ... ')).toBe(true)
    expect(isNoise('Obrigado, pode entregar ao gerente.')).toBe(false)
    expect(isNoise('Como está o projeto da loja?')).toBe(false)
  })
})

describe('fastModel', () => {
  it('prefere o modelo mais rápido disponível', () => {
    const options = [
      { value: 'opus', name: 'Opus' },
      { value: 'sonnet', name: 'Sonnet' },
      { value: 'claude-haiku', name: 'Haiku' },
    ]
    expect(fastModel(options)).toBe('claude-haiku')
    expect(fastModel(options.slice(0, 2))).toBe('sonnet')
    expect(fastModel([{ value: 'gpt', name: 'GPT' }])).toBeNull()
  })
})
