import { UnstyledButton } from '@thewrong/ui'
import { useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { bundledLicenses, licenseText, type License } from './bundled'
import { PhonePage } from './PhonePage'

const FAILED = '라이선스를 읽지 못했습니다.'

export function Licenses({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<License[]>([])
  const [shown, setShown] = useState<{ name: string; text: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const back = () => { if (shown) setShown(null); else onClose() }
  useAbortableEffect((signal) => {
    bundledLicenses().then((found) => { if (!signal.aborted) setList(found) }).catch(() => { if (!signal.aborted) setError(FAILED) })
  }, [])
  function open({ name, file }: License): void {
    setError(null)
    licenseText(file).then((text) => setShown({ name, text })).catch(() => setError(FAILED))
  }

  return <PhonePage label="오픈소스 라이선스" title={shown?.name} onBack={back}>
    {error && <p role="alert" className="px-4 py-2 text-sm text-rose-300">{error}</p>}
    <div key={shown?.name ?? ''} className="ui-scrollbar min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
      {shown
        ? <pre className="px-4 pb-4 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{shown.text}</pre>
        : <ul>{list.map((license) => <li key={license.file}><UnstyledButton focusRing="inset" className="min-h-12 w-full border-b border-white/10 px-4 py-3 text-left active:bg-white/10" onClick={() => open(license)}>{license.name}</UnstyledButton></li>)}</ul>}
    </div>
  </PhonePage>
}
