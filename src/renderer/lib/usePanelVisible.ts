import { useEffect, useState } from 'react'
import type { DockviewPanelApi } from 'dockview-react'

/** O painel é a aba à vista do seu grupo? (abas inativas e grupos escondidos: false) */
export function usePanelVisible(api: DockviewPanelApi): boolean {
  const [visible, setVisible] = useState(api.isVisible)
  useEffect(() => {
    const sub = api.onDidVisibilityChange((event) => setVisible(event.isVisible))
    return () => sub.dispose()
  }, [api])
  return visible
}
