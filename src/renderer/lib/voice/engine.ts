import { isNoise } from '@shared/voice'
import { isRemote } from '@/lib/platform'
import { loadTranscriber, transcribe, type LoadProgress } from '@/lib/transcribe'

/** O que está acontecendo na conversa por voz (cada fase move a esfera de um jeito). */
export type VoicePhase = 'idle' | 'listening' | 'thinking' | 'speaking'

export interface VoiceSnapshot {
  phase: VoicePhase
  muted: boolean
  /** A última coisa que o usuário disse (transcrição). */
  heard: string
  /** A frase que está sendo falada agora. */
  saying: string
  error: string | null
  /** Download do modelo de transcrição (só na primeira vez). */
  loading: LoadProgress | null
}

export interface VoiceSettings {
  voice: string | null
  speed: number
}

interface EngineOptions {
  settings: () => VoiceSettings
  onChange: (snapshot: VoiceSnapshot) => void
  /** O usuário terminou de falar e a transcrição está pronta. */
  onUtterance: (text: string) => void
  /** O usuário falou por cima da resposta: o resto dela não deve ser lido. */
  onInterrupt: () => void
}

/** Tamanho do bloco de áudio analisado (≈43 ms a 48 kHz). */
const FRAME = 2048
/** Volume mínimo para contar como fala, mesmo em ambiente silencioso. */
const MIN_THRESHOLD = 0.014
/** Silêncio que encerra uma fala. */
const END_SILENCE_MS = 700
const MIN_SPEECH_MS = 280
const MAX_SPEECH_MS = 90_000
/** Áudio guardado de antes da detecção, para não cortar a primeira sílaba. */
const PRE_ROLL_MS = 450

/**
 * Conversa por voz de mãos livres. Ouve o microfone o tempo todo, percebe quando a pessoa
 * começou e parou de falar, transcreve localmente e entrega o texto. Do outro lado, fala
 * as frases da resposta em fila, pela voz do sistema, e para na hora se a pessoa falar por
 * cima. O áudio do microfone não sai do computador.
 */
export class VoiceEngine {
  /** Volume do microfone e da voz (0 a 1), lidos pela animação a cada quadro. */
  readonly levels = { mic: 0, voice: 0 }

  private snapshot: VoiceSnapshot = {
    phase: 'idle',
    muted: false,
    heard: '',
    saying: '',
    error: null,
    loading: null,
  }
  private context: AudioContext | null = null
  private stream: MediaStream | null = null
  private processor: ScriptProcessorNode | null = null
  private micAnalyser: AnalyserNode | null = null
  private voiceAnalyser: AnalyserNode | null = null
  private readonly scratch = new Float32Array(1024)

  // Detecção de fala
  private floor = 0.004
  private above = 0
  private silentMs = 0
  private capturing = false
  private captured: Float32Array[] = []
  private capturedMs = 0
  private preRoll: Float32Array[] = []
  private transcribing = 0

  // Fala
  private queue: { text: string; audio: Promise<AudioBuffer | null> }[] = []
  private readonly cache = new Map<string, Promise<AudioBuffer | null>>()
  private source: AudioBufferSourceNode | null = null
  private playing = false
  private thinking = false
  private stopped = true
  /** Geração da fila: muda a cada interrupção, para descartar o que estava a caminho. */
  private generation = 0

  constructor(private readonly options: EngineOptions) {}

  private update(patch: Partial<VoiceSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch }
    this.options.onChange(this.snapshot)
  }

  private refreshPhase(): void {
    const phase: VoicePhase =
      this.playing || this.queue.length > 0
        ? 'speaking'
        : this.capturing
          ? 'listening'
          : this.thinking || this.transcribing > 0
            ? 'thinking'
            : 'idle'
    if (phase !== this.snapshot.phase)
      this.update({ phase, ...(phase !== 'speaking' && { saying: '' }) })
  }

  async start(): Promise<void> {
    this.stopped = false
    this.update({ error: null })
    try {
      if (!isRemote() && !(await window.clawos.invoke('media:microphone')))
        throw new Error(
          'Sem acesso ao microfone. Libere o Clawos em Ajustes do Sistema › Privacidade e Segurança › Microfone.',
        )
      const stream = await navigator.mediaDevices.getUserMedia({
        // O cancelamento de eco evita que a voz do maestro dispare a escuta.
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      if (this.stopped) {
        for (const track of stream.getTracks()) track.stop()
        return
      }
      const context = new AudioContext()
      this.context = context
      this.stream = stream
      const input = context.createMediaStreamSource(stream)
      this.micAnalyser = context.createAnalyser()
      this.micAnalyser.fftSize = 1024
      input.connect(this.micAnalyser)
      this.processor = context.createScriptProcessor(FRAME, 1, 1)
      this.processor.onaudioprocess = (event) => this.onFrame(event.inputBuffer.getChannelData(0))
      input.connect(this.processor)
      // O processador só roda ligado à saída; o ganho zero evita devolver o microfone.
      const silent = context.createGain()
      silent.gain.value = 0
      this.processor.connect(silent).connect(context.destination)
      this.voiceAnalyser = context.createAnalyser()
      this.voiceAnalyser.fftSize = 1024
      this.voiceAnalyser.connect(context.destination)
      // Carrega o modelo de transcrição já, para a primeira fala não esperar.
      void loadTranscriber((loading) =>
        this.update({ loading: loading.percent < 100 ? loading : null }),
      )
        .then(() => this.update({ loading: null }))
        .catch((error: unknown) =>
          this.update({ error: `Falha ao carregar a transcrição: ${(error as Error).message}` }),
        )
    } catch (error) {
      this.update({ error: (error as Error).message })
    }
  }

  stop(): void {
    this.stopped = true
    this.interrupt(false)
    this.processor?.disconnect()
    if (this.processor) this.processor.onaudioprocess = null
    for (const track of this.stream?.getTracks() ?? []) track.stop()
    void this.context?.close()
    this.context = null
    this.stream = null
    this.processor = null
    this.micAnalyser = null
    this.voiceAnalyser = null
    this.capturing = false
    this.captured = []
    this.preRoll = []
    this.thinking = false
    this.levels.mic = 0
    this.levels.voice = 0
    this.cache.clear()
    this.update({ phase: 'idle', saying: '' })
  }

  setMuted(muted: boolean): void {
    for (const track of this.stream?.getAudioTracks() ?? []) track.enabled = !muted
    if (muted) {
      this.capturing = false
      this.captured = []
    }
    this.update({ muted })
    this.refreshPhase()
  }

  /** O maestro está trabalhando na resposta (ou terminou). */
  setThinking(thinking: boolean): void {
    this.thinking = thinking
    this.refreshPhase()
  }

  /** Mede os volumes; chamado pela animação a cada quadro. */
  sample(): void {
    this.levels.mic = this.snapshot.muted ? 0 : rms(this.micAnalyser, this.scratch)
    this.levels.voice = this.playing ? rms(this.voiceAnalyser, this.scratch) : 0
  }

  // -------------------------------------------------------------------------
  // Escuta

  private onFrame(frame: Float32Array): void {
    if (this.snapshot.muted || !this.context) return
    const ms = (frame.length / this.context.sampleRate) * 1000
    let sum = 0
    for (let i = 0; i < frame.length; i++) sum += frame[i]! * frame[i]!
    const level = Math.sqrt(sum / frame.length)
    // Com o maestro falando, só uma fala firme e sustentada interrompe: o que vaza das
    // caixas de som (apesar do cancelamento de eco) não pode disparar a escuta.
    const speaking = this.playing
    const threshold = speaking
      ? Math.max(0.05, this.floor * 7)
      : Math.max(MIN_THRESHOLD, this.floor * 3.5)
    const voiced = level > threshold
    const copy = new Float32Array(frame)

    if (!this.capturing) {
      if (!voiced && !speaking) this.floor = this.floor * 0.95 + level * 0.05
      this.preRoll.push(copy)
      while (this.preRoll.length * ms > PRE_ROLL_MS) this.preRoll.shift()
      this.above = voiced ? this.above + 1 : 0
      if (this.above * ms < (speaking ? 260 : 120)) return
      // Começou a falar.
      // Falar por cima (da fala ou da resposta que ainda está vindo) interrompe o maestro.
      if (speaking || this.queue.length > 0 || this.thinking) this.interrupt(true)
      this.capturing = true
      this.captured = this.preRoll
      this.capturedMs = this.captured.length * ms
      this.preRoll = []
      this.silentMs = 0
      this.above = 0
      this.refreshPhase()
      return
    }

    this.captured.push(copy)
    this.capturedMs += ms
    this.silentMs = voiced ? 0 : this.silentMs + ms
    if (this.silentMs < END_SILENCE_MS && this.capturedMs < MAX_SPEECH_MS) return
    // Parou de falar.
    const chunks = this.captured
    const spokenMs = this.capturedMs - this.silentMs - PRE_ROLL_MS
    this.capturing = false
    this.captured = []
    if (spokenMs >= MIN_SPEECH_MS) void this.finishUtterance(chunks, this.context.sampleRate)
    this.refreshPhase()
  }

  private async finishUtterance(chunks: Float32Array[], sampleRate: number): Promise<void> {
    this.transcribing++
    this.refreshPhase()
    try {
      const audio = await resample(chunks, sampleRate)
      const text = await transcribe(audio, 'portuguese')
      if (this.stopped || isNoise(text)) return
      this.update({ heard: text })
      this.options.onUtterance(text)
    } catch (error) {
      this.update({ error: `Falha na transcrição: ${(error as Error).message}` })
    } finally {
      this.transcribing--
      this.refreshPhase()
    }
  }

  // -------------------------------------------------------------------------
  // Fala

  /** Deixa pronto o áudio de frases que podem ser ditas a qualquer momento. */
  preload(sentences: string[]): void {
    for (const sentence of sentences) this.cache.set(sentence, this.synthesize(sentence))
  }

  /** Põe uma frase na fila de fala. O áudio já começa a ser gerado. */
  say(text: string): void {
    // Com a pessoa falando, o maestro não fala por cima.
    if (this.stopped || this.capturing) return
    const audio = this.cache.get(text) ?? this.synthesize(text)
    this.queue.push({ text, audio })
    this.refreshPhase()
    if (!this.playing) void this.playNext()
  }

  /** Há algo sendo falado ou na fila? */
  get busy(): boolean {
    return this.playing || this.queue.length > 0
  }

  /** Para de falar e esvazia a fila. */
  interrupt(notify: boolean): void {
    this.generation++
    this.queue = []
    try {
      this.source?.stop()
    } catch {
      // Já tinha terminado.
    }
    this.source = null
    this.playing = false
    this.levels.voice = 0
    if (notify) this.options.onInterrupt()
    this.refreshPhase()
  }

  private async synthesize(text: string): Promise<AudioBuffer | null> {
    const context = this.context
    if (!context) return null
    try {
      const { voice, speed } = this.options.settings()
      const wav = await window.clawos.invoke('voice:speak', text, voice, speed)
      // Cópia: o buffer que chega pelo IPC pode ser uma fatia de um buffer maior.
      return await context.decodeAudioData(new Uint8Array(wav).buffer)
    } catch (error) {
      this.update({ error: `Falha ao gerar a voz: ${(error as Error).message}` })
      return null
    }
  }

  private async playNext(): Promise<void> {
    const generation = this.generation
    const next = this.queue.shift()
    if (!next) {
      this.playing = false
      this.refreshPhase()
      return
    }
    this.playing = true
    const buffer = await next.audio
    const context = this.context
    if (generation !== this.generation || !context || !this.voiceAnalyser) return
    if (!buffer) return void this.playNext()
    this.update({ phase: 'speaking', saying: next.text })
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(this.voiceAnalyser)
    this.source = source
    source.onended = () => {
      if (generation !== this.generation) return
      this.source = null
      void this.playNext()
    }
    source.start()
  }
}

function rms(analyser: AnalyserNode | null, scratch: Float32Array): number {
  if (!analyser) return 0
  analyser.getFloatTimeDomainData(scratch as Float32Array<ArrayBuffer>)
  let sum = 0
  for (let i = 0; i < scratch.length; i++) sum += scratch[i]! * scratch[i]!
  return Math.sqrt(sum / scratch.length)
}

/** Junta os blocos gravados e converte para mono 16 kHz, o formato do Whisper. */
async function resample(chunks: Float32Array[], sampleRate: number): Promise<Float32Array> {
  const length = chunks.reduce((n, c) => n + c.length, 0)
  const joined = new Float32Array(length)
  let offset = 0
  for (const chunk of chunks) {
    joined.set(chunk, offset)
    offset += chunk.length
  }
  if (sampleRate === 16000) return joined
  const offline = new OfflineAudioContext(1, Math.ceil((length * 16000) / sampleRate), 16000)
  const buffer = offline.createBuffer(1, length, sampleRate)
  buffer.copyToChannel(joined, 0)
  const source = offline.createBufferSource()
  source.buffer = buffer
  source.connect(offline.destination)
  source.start()
  return (await offline.startRendering()).getChannelData(0)
}
