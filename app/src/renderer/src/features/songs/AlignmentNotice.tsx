import { useState } from 'react'
import { InfoTip } from '@/components/InfoTip'
import { bridge } from '@/lib/bridge'
import { IconAction } from './IconAction'

interface Props {
  label: string
  detail: string | null
  logPath: string | null
}

export function AlignmentNotice({ label, detail, logPath }: Props) {
  const [error, setError] = useState<string | null>(null)
  async function show(path: string): Promise<void> {
    try { await bridge().showAlignmentLog(path); setError(null) }
    catch { setError('정렬 기록을 열 수 없습니다.') }
  }
  return <div className="text-sm">
    <div className="flex items-center gap-1.5">
      <p>{label}</p>
      {detail && <InfoTip label="정렬 실패 상세" description={detail} />}
      {logPath && <IconAction label="정렬 기록 열기" icon="log" compact onClick={() => void show(logPath)} />}
    </div>
    {error && <p role="alert" className="text-rose-700">{error}</p>}
  </div>
}
