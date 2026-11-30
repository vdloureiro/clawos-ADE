import { memo } from 'react'

/**
 * Pixel art do escritório, desenhada no código: cada sprite é uma grade de caracteres e
 * cada caractere é uma cor da paleta (`.` = transparente). Sem imagens externas.
 */
export type Palette = Record<string, string>

interface SpriteProps {
  rows: readonly string[]
  palette: Palette
  /** Tamanho de cada pixel do sprite, em px de tela. */
  scale?: number
  className?: string
}

/** Desenha um sprite como SVG de retângulos, com bordas nítidas em qualquer zoom. */
export const PixelSprite = memo(function PixelSprite({
  rows,
  palette,
  scale = 4,
  className,
}: SpriteProps) {
  const width = rows[0]?.length ?? 0
  const rects: { x: number; y: number; w: number; fill: string }[] = []
  rows.forEach((row, y) => {
    // Junta pixels vizinhos da mesma cor num retângulo só.
    let x = 0
    while (x < row.length) {
      const char = row[x]!
      let end = x + 1
      while (end < row.length && row[end] === char) end++
      const fill = palette[char]
      if (fill) rects.push({ x, y, w: end - x, fill })
      x = end
    }
  })
  return (
    <svg
      className={className}
      width={width * scale}
      height={rows.length * scale}
      viewBox={`0 0 ${width} ${rows.length}`}
      shapeRendering="crispEdges"
      aria-hidden
    >
      {rects.map((r) => (
        <rect key={`${r.x}-${r.y}`} x={r.x} y={r.y} width={r.w} height={1} fill={r.fill} />
      ))}
    </svg>
  )
})

// ---------------------------------------------------------------------------
// Personagens (10 × 14). H cabelo, S pele, E olho, T roupa, U roupa escura, P calça, B sapato.

/** Sentado à mesa, mãos no teclado. Dois quadros para a animação de digitar. */
export const PERSON_TYPING: readonly (readonly string[])[] = [
  [
    '..HHHHHH..',
    '.HHHHHHHH.',
    '.HHSSSSHH.',
    '.HSESSESH.',
    '.SSSSSSSS.',
    '..SSSSSS..',
    '.TTTUUTTT.',
    'TTTTUUTTTT',
    'TTTTTTTTTT',
    'TSTTTTTTST',
    '.SSTTTTSS.',
  ],
  [
    '..HHHHHH..',
    '.HHHHHHHH.',
    '.HHSSSSHH.',
    '.HSESSESH.',
    '.SSSSSSSS.',
    '..SSSSSS..',
    '.TTTUUTTT.',
    'TTTTUUTTTT',
    'TTTTTTTTTT',
    'TTSTTTTSTT',
    '.TSSTTSST.',
  ],
]

/** Sentado, parado (livre): mãos no colo. O segundo quadro pisca os olhos. */
export const PERSON_IDLE: readonly (readonly string[])[] = [
  [
    '..HHHHHH..',
    '.HHHHHHHH.',
    '.HHSSSSHH.',
    '.HSESSESH.',
    '.SSSSSSSS.',
    '..SSSSSS..',
    '.TTTUUTTT.',
    'TTTTUUTTTT',
    'TTTTTTTTTT',
    'TTTTTTTTTT',
    '.TTSSSSTT.',
  ],
  [
    '..HHHHHH..',
    '.HHHHHHHH.',
    '.HHSSSSHH.',
    '.HSSSSSSH.',
    '.SSSSSSSS.',
    '..SSSSSS..',
    '.TTTUUTTT.',
    'TTTTUUTTTT',
    'TTTTTTTTTT',
    'TTTTTTTTTT',
    '.TTSSSSTT.',
  ],
]

/** Dormindo sobre a mesa (agente parado): cabeça baixa. */
export const PERSON_ASLEEP: readonly string[] = [
  '..........',
  '..........',
  '..........',
  '..HHHHHH..',
  '.HHHHHHHH.',
  '.HHHHHHHH.',
  '.TTHHHHTT.',
  'TTTTUUTTTT',
  'TTTTTTTTTT',
  'TTTTTTTTTT',
  '.TTSSSSTT.',
]

/** Coroa do gerente (vai acima da cabeça). */
export const CROWN: readonly string[] = ['Y.Y.Y.Y', 'YYYYYYY', 'YRYYYRY']

// ---------------------------------------------------------------------------
// Móveis

/** Mesa com notebook de costas para nós (22 × 10). G = luz do notebook. */
export const DESK: readonly string[] = [
  '.......LLLLLLLL.......',
  '.......LLLGGLLL.......',
  '.......LLLGGLLL.......',
  '.......LLLLLLLL.......',
  'WWWWWWWWWWWWWWWWWWWWWW',
  'WWCCWWWWWWWWWWWWWWNNWW',
  'DDDDDDDDDDDDDDDDDDDDDD',
  'DDDDDDDDDDDDDDDDDDDDDD',
  'D....................D',
  'D....................D',
]

/** Mesa grande do maestro (30 × 11), com dois monitores. */
export const BIG_DESK: readonly string[] = [
  '....LLLLLLLL......LLLLLLLL....',
  '....LLGGGGLL......LLGGGGLL....',
  '....LLGGGGLL......LLGGGGLL....',
  '....LLLLLLLL......LLLLLLLL....',
  'WWWWWWWWWWWWWWWWWWWWWWWWWWWWWW',
  'WWCCWWWWWWWWWWWWWWWWWWWWWWNNWW',
  'WWWWWWWWWWWWWWWWWWWWWWWWWWWWWW',
  'DDDDDDDDDDDDDDDDDDDDDDDDDDDDDD',
  'DDDDDDDDDDDDDDDDDDDDDDDDDDDDDD',
  'D............................D',
  'D............................D',
]

/** Planta de vaso (8 × 12). */
export const PLANT: readonly string[] = [
  '..F..F..',
  '.FF.FF..',
  '.FFFFFF.',
  'FFfFFfFF',
  '.FFFFFF.',
  '..FffF..',
  '...ff...',
  '..VVVV..',
  '..VVVV..',
  '..VvvV..',
  '..VVVV..',
  '...VV...',
]

/** Bebedouro (7 × 13). */
export const COOLER: readonly string[] = [
  '..AAA..',
  '.AaaaA.',
  '.AaaaA.',
  '.AaaaA.',
  '.AAAAA.',
  'KKKKKKK',
  'KkkkkkK',
  'KkRkBkK',
  'KkkkkkK',
  'KkkkkkK',
  'KKKKKKK',
  'K.....K',
  'K.....K',
]

/**
 * Móveis em tons neutros, com o laranja da marca nos detalhes. São cinzas médios de
 * propósito: aparecem bem tanto no tema escuro quanto no claro.
 */
export const FURNITURE: Palette = {
  L: '#3f3f46', // tampa do notebook
  G: '#71717a', // logo apagado
  W: '#b4b4bb', // tampo
  D: '#6b6b74', // frente da mesa
  C: '#fafafa', // caneca
  N: '#f26b3a', // bloco de notas
  F: '#8b8b94', // folhas
  f: '#5f5f68',
  V: '#f26b3a', // vaso
  v: '#c9522a',
  A: '#d4d4d8', // galão
  a: '#fafafa',
  K: '#a1a1aa', // corpo do bebedouro
  k: '#85858e',
  R: '#f26b3a',
  B: '#fafafa',
  Y: '#f26b3a', // coroa
}

// ---------------------------------------------------------------------------
// Aparência dos personagens

const HAIR = ['#2b1d16', '#4a3222', '#6b4a2e', '#1f1f23', '#8a8a92', '#c9c9d1', '#3a2a22']
const SKIN = ['#f6d3b3', '#e8b98f', '#c98e62', '#a66b45', '#7b4a2d']
/** Roupas dos agentes de função: neutras. O laranja fica para quem lidera. */
const SHIRT: [string, string][] = [
  ['#e4e4e7', '#a1a1aa'],
  ['#a1a1aa', '#71717a'],
  ['#71717a', '#52525b'],
  ['#d4d4d8', '#8b8b94'],
  ['#8b8b94', '#5f5f68'],
]

/** Camisa do gerente: o laranja da marca. */
export const MANAGER_SUIT: [string, string] = ['#f26b3a', '#c9522a']
/** Terno do maestro: preto, com a gravata laranja. */
export const MAESTRO_SUIT: [string, string] = ['#27272a', '#f26b3a']

function hash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

/** Cada agente tem sempre a mesma cara: cabelo, pele e roupa saem do id dele. */
export function personPalette(seed: string, suit?: [string, string]): Palette {
  const h = hash(seed)
  const [shirt, dark] = suit ?? SHIRT[(h >>> 6) % SHIRT.length]!
  return {
    H: HAIR[h % HAIR.length]!,
    S: SKIN[(h >>> 3) % SKIN.length]!,
    E: '#1b1d26',
    T: shirt,
    U: dark,
    Y: '#f26b3a',
    R: '#fafafa',
  }
}
