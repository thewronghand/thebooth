import { UnstyledButton } from '@thewrong/ui'
import { useState } from 'react'
import { IconAction } from '@/features/songs/IconAction'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { bundledLicenses, licenseText, type License } from './bundled'
import { useBackButton } from './useBackButton'

const FAILED = '라이선스를 읽지 못했습니다.'

export function Licenses({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<License[]>([])
  const [shown, setShown] = useState<{ name: string; text: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const back = () => { if (shown) setShown(null); else onClose() }
  useBackButton(true, back)
  useAbortableEffect((signal) => {
    bundledLicenses().then((found) => { if (!signal.aborted) setList(found) }).catch(() => { if (!signal.aborted) setError(FAILED) })
  }, [])
  function open({ name, file }: License): void {
    setError(null)
    licenseText(file).then((text) => setShown({ name, text })).catch(() => setError(FAILED))
  }

  return <section role="dialog" aria-modal="true" aria-label="오픈소스 라이선스" className="fixed inset-0 z-40 flex flex-col bg-brand-950 pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
    <header className="flex shrink-0 items-center gap-2 px-2 py-2">
      <IconAction label="뒤로" icon="back" inverse touch onClick={back} />
      <h2 className="min-w-0 flex-1 truncate text-lg font-bold">{shown?.name ?? '오픈소스 라이선스'}</h2>
    </header>
    {error && <p role="alert" className="px-4 py-2 text-sm text-rose-300">{error}</p>}
    <div key={shown?.name ?? ''} className="ui-scrollbar min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
      {shown
        ? <pre className="px-4 pb-4 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{shown.text}</pre>
        : <ul>{list.map((license) => <li key={license.file}><UnstyledButton focusRing="inset" className="min-h-12 w-full border-b border-white/10 px-4 py-3 text-left active:bg-white/10" onClick={() => open(license)}>{license.name}</UnstyledButton></li>)}</ul>}
    </div>
  </section>
}
