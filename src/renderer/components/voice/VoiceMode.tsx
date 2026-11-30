import { useEffect, useState, useSyncExternalStore } from 'react'
import { Mic, MicOff, Settings2 } from 'lucide-react'
import type { SystemVoice } from '@shared/voice'
import { QuestionCard } from '@/components/chat/QuestionCard'
import type { VoiceSettings, VoiceSnapshot } from '@/lib/voice/engine'
import { MaestroVoice } from '@/lib/voice/maestroVoice'
import { cn } from '@/lib/utils'
import { useSessionsStore } from '@/stores/sessions'
import { ParticleSphere } from './ParticleSphere'

const LABEL: Record<VoiceSnapshot['phase'], string> = {
  idle: 'Pode falar',
  listening: 'Ouvindo',
  thinking: 'Pensando',
  speaking: 'Falando',
}

/**
 * Modo voz do maestro: você fala, ele responde em voz alta. A escuta é de mãos livres (o
 * Clawos percebe quando você começou e parou de falar) e a transcrição é local. A tela é
 * sempre escura: as partículas são luz.
 */
export function VoiceMode({ sessionId, active }: { sessionId: string; active: boolean }) {
  const [voice] = useState(() => new MaestroVoice(sessionId))
  const engine = voice.engine
  const snapshot = useSyncExternalStore(voice.subscribe, voice.getSnapshot)
  const [settings, setLocalSettings] = useState<VoiceSettings>(() => voice.settings)
  const [voices, setVoices] = useState<SystemVoice[]>([])
  const [showSettings, setShowSettings] = useState(false)
  const setSettings = (next: VoiceSettings) => {
    voice.setSettings(next)
    setLocalSettings(next)
  }

  // Liga e desliga junto com a tela: com o modo voz fora de vista, o microfone fecha.
  useEffect(() => {
    if (!active) return
    voice.start(useSessionsStore.getState().chats[sessionId]?.items.length ?? 0)
    return () => voice.stop()
  }, [active, voice, sessionId])

  useEffect(() => {
    if (!active) return
    void window.clawos
      .invoke('voice:voices', navigator.language || 'pt-BR')
      .then(setVoices)
      .catch(() => setVoices([]))
  }, [active])

  const chat = useSessionsStore((s) => s.chats[sessionId])
  useEffect(() => {
    if (active && chat) voice.read(chat)
  }, [active, chat, voice])

  const question = chat?.items.find(
    (item): item is Extract<typeof item, { kind: 'question' }> =>
      item.kind === 'question' && item.answer === undefined,
  )
  const speaking = snapshot.phase === 'speaking' && snapshot.saying !== ''
  const caption = speaking ? snapshot.saying : snapshot.heard
  const loading = snapshot.loading && !snapshot.loading.cached ? snapshot.loading : null

  return (
    <div className="clawos-voice relative flex h-full flex-col items-center overflow-hidden bg-[#050505] text-white">
      <div
        className={cn(
          'clawos-voice-glow pointer-events-none absolute inset-0',
          `is-${snapshot.phase}`,
        )}
      />
      <div className="relative min-h-0 w-full flex-1">
        <ParticleSphere phase={snapshot.phase} levels={engine.levels} sample={voice.sample} />
      </div>

      <div className="relative flex w-full max-w-2xl shrink-0 flex-col items-center px-6 pb-8 text-center">
        <div
          className="mb-2 text-[11px] font-semibold tracking-[0.28em] text-[#f26b3a] uppercase"
          aria-live="polite"
        >
          {snapshot.muted ? 'Microfone desligado' : LABEL[snapshot.phase]}
        </div>
        <p
          className={cn(
            'line-clamp-3 min-h-[3.2em] text-[15px] leading-relaxed select-text',
            speaking ? 'text-white/90' : 'text-white/50',
          )}
        >
          {snapshot.error ? (
            <span className="text-red-400">{snapshot.error}</span>
          ) : loading ? (
            `Baixando o modelo de transcrição (só na primeira vez)… ${loading.percent}%`
          ) : (
            caption || 'Fale com o maestro. Ele ouve quando você começa e responde em voz alta.'
          )}
        </p>

        {question && (
          <div className="mt-3 w-full rounded-lg border border-white/10 bg-white/5 p-3 text-left text-sm">
            <QuestionCard
              item={question}
              onAnswer={(answer) =>
                window.clawos.invoke('session:answer', sessionId, question.id, answer)
              }
            />
          </div>
        )}

        <div className="mt-5 flex items-center gap-3">
          <button
            type="button"
            onClick={() => engine.setMuted(!snapshot.muted)}
            aria-pressed={snapshot.muted}
            title={snapshot.muted ? 'Ligar o microfone' : 'Desligar o microfone'}
            className={cn(
              'flex size-12 items-center justify-center rounded-full border transition-colors',
              snapshot.muted
                ? 'border-red-500/50 bg-red-500/15 text-red-400'
                : 'border-white/15 bg-white/5 text-white hover:bg-white/10',
            )}
          >
            {snapshot.muted ? <MicOff className="size-5" /> : <Mic className="size-5" />}
          </button>
          <button
            type="button"
            onClick={() => setShowSettings((open) => !open)}
            aria-expanded={showSettings}
            title="Voz e velocidade"
            className="flex size-12 items-center justify-center rounded-full border border-white/15 bg-white/5 text-white hover:bg-white/10"
          >
            <Settings2 className="size-5" />
          </button>
        </div>

        {showSettings && (
          <div className="mt-4 flex w-full max-w-sm flex-col gap-3 rounded-lg border border-white/10 bg-white/5 p-3 text-left text-sm">
            <label className="flex items-center gap-3">
              <span className="w-20 shrink-0 text-white/60">Voz</span>
              <select
                value={settings.voice ?? ''}
                onChange={(e) => setSettings({ ...settings, voice: e.target.value || null })}
                className="min-w-0 flex-1 rounded-md border border-white/15 bg-[#111] px-2 py-1 text-white outline-none"
              >
                <option value="">Padrão do sistema</option>
                {voices.map((voice) => (
                  <option key={voice.id} value={voice.id}>
                    {voice.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-3">
              <span className="w-20 shrink-0 text-white/60">Velocidade</span>
              <input
                type="range"
                min={0.8}
                max={1.4}
                step={0.05}
                value={settings.speed}
                onChange={(e) => setSettings({ ...settings, speed: Number(e.target.value) })}
                className="min-w-0 flex-1 accent-[#f26b3a]"
              />
              <span className="w-10 text-right text-white/60 tabular-nums">
                {settings.speed.toFixed(2).replace('.', ',')}×
              </span>
            </label>
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-white/45">
                Vozes mais naturais: Ajustes do Sistema › Acessibilidade › Conteúdo Falado › Voz do
                Sistema › Gerenciar Vozes.
              </p>
              <button
                type="button"
                onClick={() => engine.say('Olá! Eu sou o maestro do Clawos.')}
                className="shrink-0 rounded-md border border-white/15 px-2.5 py-1 text-xs hover:bg-white/10"
              >
                Ouvir
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
