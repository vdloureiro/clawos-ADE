import type { ChatState } from '@shared/chat'
import { ACKNOWLEDGEMENTS, SentenceSplitter } from '@shared/voice'
import { VoiceEngine, type VoiceSettings, type VoiceSnapshot } from './engine'

const SETTINGS_KEY = 'clawos.voice'
/** Espera pela resposta antes de dizer uma confirmação curta ("certo, um instante"). */
const ACK_AFTER_MS = 1300

function savedSettings(): VoiceSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<VoiceSettings>
    return {
      voice: typeof saved.voice === 'string' ? saved.voice : null,
      speed: typeof saved.speed === 'number' ? saved.speed : 1,
    }
  } catch {
    return { voice: null, speed: 1 }
  }
}

/**
 * A conversa por voz com o maestro: manda para ele o que foi dito e lê em voz alta o que
 * ele escreve, frase por frase, conforme chega.
 */
export class MaestroVoice {
  readonly engine: VoiceEngine
  settings = savedSettings()

  private snapshot: VoiceSnapshot = {
    phase: 'idle',
    muted: false,
    heard: '',
    saying: '',
    error: null,
    loading: null,
  }
  private readonly listeners = new Set<() => void>()
  /** Posição da conversa a partir da qual as mensagens são lidas. */
  private from = 0
  private readonly splitters = new Map<string, SentenceSplitter>()
  /** Depois de uma interrupção, o resto daquela resposta não é lido. */
  private skipTurn = false
  private spoke = false
  private working = false
  private ack: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly sessionId: string) {
    this.engine = new VoiceEngine({
      settings: () => this.settings,
      onChange: (snapshot) => {
        this.snapshot = snapshot
        for (const listener of this.listeners) listener()
      },
      onUtterance: (text) => this.send(text),
      onInterrupt: () => {
        this.skipTurn = true
      },
    })
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): VoiceSnapshot => this.snapshot

  sample = (): void => this.engine.sample()

  setSettings(settings: VoiceSettings): void {
    this.settings = settings
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
    } catch {
      // Sem armazenamento: vale só nesta execução.
    }
  }

  /** Liga o modo voz; só o que o maestro escrever daqui em diante é lido. */
  start(itemsSoFar: number): void {
    this.from = itemsSoFar
    this.splitters.clear()
    this.skipTurn = false
    void window.clawos.invoke('voice:mode', this.sessionId, true)
    void this.engine.start().then(() => this.engine.preload(ACKNOWLEDGEMENTS))
  }

  stop(): void {
    if (this.ack) clearTimeout(this.ack)
    this.engine.stop()
    void window.clawos.invoke('voice:mode', this.sessionId, false)
  }

  private send(text: string): void {
    // Se o maestro ainda está no turno anterior (foi interrompido), o resto dele segue
    // calado; a mensagem nova entra na fila e a resposta dela é lida normalmente.
    if (!this.working) this.skipTurn = false
    this.spoke = false
    if (this.ack) clearTimeout(this.ack)
    // Resposta demorando: uma confirmação curta, para não ficar no silêncio.
    this.ack = setTimeout(() => {
      if (!this.spoke && !this.engine.busy)
        this.engine.say(ACKNOWLEDGEMENTS[Math.floor(Math.random() * ACKNOWLEDGEMENTS.length)]!)
    }, ACK_AFTER_MS)
    this.engine.setThinking(true)
    void window.clawos.invoke('session:prompt', this.sessionId, text, [])
  }

  /** A conversa mudou: fala as frases novas que o maestro terminou de escrever. */
  read(chat: ChatState): void {
    const working = chat.status === 'working' || chat.status === 'awaiting_permission'
    this.working = working
    for (const item of chat.items.slice(this.from)) {
      if (item.kind !== 'assistant') continue
      let splitter = this.splitters.get(item.id)
      if (!splitter) this.splitters.set(item.id, (splitter = new SentenceSplitter()))
      const sentences = splitter.push(item.text)
      if (!working) sentences.push(...splitter.flush(item.text))
      if (this.skipTurn) continue
      for (const sentence of sentences) {
        this.spoke = true
        this.engine.say(sentence)
      }
    }
    if (!working) {
      this.skipTurn = false
      if (this.ack) clearTimeout(this.ack)
    }
    this.engine.setThinking(working)
  }
}
