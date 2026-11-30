import { useState } from 'react'
import { MessageCircleQuestion } from 'lucide-react'
import type { ChatItem } from '@shared/chat'
import { Button } from '@/components/ui/button'
import { cleanIpcError } from '@/lib/dock'

type QuestionItem = Extract<ChatItem, { kind: 'question' }>

/**
 * Pergunta objetiva do agente (`ask_user`): ele está parado esperando. Um clique numa
 * opção (ou uma resposta escrita) devolve a resposta e ele continua o trabalho.
 */
export function QuestionCard({
  item,
  onAnswer,
}: {
  item: QuestionItem
  onAnswer: (answer: string) => Promise<void>
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (item.answer !== undefined) {
    return (
      <div className="flex items-start gap-2 px-1 text-xs text-muted-foreground">
        <MessageCircleQuestion className="mt-0.5 size-3.5 shrink-0" />
        <span className="min-w-0">
          {item.question}{' '}
          <span className="text-foreground/80">
            {item.answer === null ? '— sem resposta' : `— ${item.answer}`}
          </span>
        </span>
      </div>
    )
  }

  const answer = async (value: string) => {
    if (!value.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      await onAnswer(value.trim())
    } catch (e) {
      setError(cleanIpcError(e))
      setBusy(false)
    }
  }

  return (
    <div className="rounded-md border border-sky-500/50 bg-sky-500/5 p-3">
      <div className="mb-1 flex items-start gap-2 text-sm font-medium">
        <MessageCircleQuestion className="mt-0.5 size-4 shrink-0 text-sky-600 dark:text-sky-400" />
        <span className="select-text">{item.question}</span>
      </div>
      {item.context && (
        <p className="mb-2 ml-6 text-xs text-muted-foreground select-text">{item.context}</p>
      )}
      {item.options.length > 0 && (
        <div className="mt-2 ml-6 flex flex-wrap gap-2">
          {item.options.map((option, index) => (
            <Button
              key={option}
              size="sm"
              variant={index === 0 ? 'default' : 'outline'}
              disabled={busy}
              className="h-auto min-h-8 py-1.5 text-left whitespace-normal"
              onClick={() => void answer(option)}
            >
              {option}
            </Button>
          ))}
        </div>
      )}
      <div className="mt-2 ml-6 flex gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) void answer(text)
          }}
          placeholder={item.options.length > 0 ? 'Ou escreva outra resposta…' : 'Sua resposta…'}
          aria-label="Resposta"
          className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2.5 text-sm outline-none select-text placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
        />
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !text.trim()}
          onClick={() => void answer(text)}
        >
          Responder
        </Button>
      </div>
      {error && <p className="mt-2 ml-6 text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  )
}
