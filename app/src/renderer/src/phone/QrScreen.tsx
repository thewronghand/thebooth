import { Button } from '@thewrong/ui'
import { useState } from 'react'
import { isPhoneTicket } from '@shared/phoneSend'
import { ProgressBar } from '@/components/ProgressBar'
import { IconAction } from '@/features/songs/IconAction'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { DOWNLOAD_FAILED, DOWNLOAD_PROBLEMS, megabytes } from './library'
import { songs, stopWith, type ReceivedFile } from './native'
import { QrCamera, type CameraProblem } from './QrCamera'
import { useBackButton } from './useBackButton'

const CAMERA_PROBLEMS: Record<CameraProblem, string> = {
  denied: '카메라 권한이 없어 QR을 찍을 수 없습니다. 폰 설정의 앱 권한에서 카메라를 허용하거나, PC에서 저장한 연습 파일을 폰에 옮겨 파일로 등록해 주세요.',
  unavailable: '카메라를 켜지 못했습니다. 카메라를 쓰는 다른 앱을 닫고 다시 찍거나, PC에서 저장한 연습 파일을 폰에 옮겨 파일로 등록해 주세요.'
}
const RECEIVED_NAME = 'QR로 받은 파일'

function Receiving({ ticket, onReceived, onFailed, onCancel }: { ticket: string; onReceived: (file: ReceivedFile) => void; onFailed: (reason: string) => void; onCancel: () => void }) {
  const [progress, setProgress] = useState<{ received: number; total: number } | null>(null)
  const latest = useLatestRef({ onReceived, onFailed })
  useAbortableEffect((signal) => {
    stopWith(signal, songs.addListener('downloading', (next) => { if (!signal.aborted) setProgress(next) }))
    signal.addEventListener('abort', () => { void songs.cancelDownload() })
    void songs.download({ ticket }).then(({ token, path, problem }) => {
      if (signal.aborted) { if (token) void songs.discard({ token }); return }
      if (token && path) latest.current.onReceived({ name: RECEIVED_NAME, token, path })
      else latest.current.onFailed(problem && problem !== 'cancelled' ? DOWNLOAD_PROBLEMS[problem] : DOWNLOAD_FAILED)
    }).catch(() => { if (!signal.aborted) latest.current.onFailed(DOWNLOAD_FAILED) })
  }, [ticket, latest])
  return <div className="m-auto flex w-full max-w-sm flex-col gap-3 p-6">
    <p role="status" className="font-semibold">{progress ? '받는 중' : 'PC에 연결하는 중'}</p>
    <ProgressBar value={progress && progress.received / progress.total} label="받기 진행률" />
    <p className="h-5 text-right text-sm tabular-nums text-brand-200">{progress && `${megabytes(progress.received)} / ${megabytes(progress.total)}`}</p>
    <Button type="button" size="large" variant="secondary" onClick={onCancel}>취소</Button>
  </div>
}

interface Props {
  ticket: string | null
  paused: boolean
  onTicket: (ticket: string | null) => void
  onClose: () => void
  onReceived: (file: ReceivedFile) => void
  onPickFile: () => void
}

export function QrScreen({ ticket, paused, onTicket, onClose, onReceived, onPickFile }: Props) {
  const [failure, setFailure] = useState<string | null>(null)
  const [foreign, setForeign] = useState(false)
  useBackButton(true, onClose)
  function read(text: string): void {
    if (paused) return
    if (isPhoneTicket(text)) onTicket(text)
    else setForeign(true)
  }
  function fail(reason: string): void { onTicket(null); setForeign(false); setFailure(reason) }

  return <section role="dialog" aria-modal="true" aria-label="QR로 받기" className="fixed inset-0 z-40 flex flex-col bg-brand-950 pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]">
    <header className="flex shrink-0 items-center gap-2 px-2 py-2">
      <IconAction label="뒤로" icon="back" inverse touch onClick={onClose} />
      <h2 className="min-w-0 flex-1 truncate text-lg font-bold">QR로 받기</h2>
    </header>
    {ticket !== null
      ? <Receiving key={ticket} ticket={ticket} onReceived={onReceived} onFailed={fail} onCancel={onClose} />
      : failure !== null
        ? <div className="m-auto flex w-full max-w-sm flex-col gap-4 p-6">
          <p role="alert" className="break-keep">{failure}</p>
          <Button type="button" size="large" onClick={() => setFailure(null)}>다시 찍기</Button>
          <Button type="button" size="large" variant="secondary" onClick={onPickFile}>파일로 등록</Button>
        </div>
        : <div className="relative min-h-0 flex-1 overflow-hidden">
          <QrCamera onText={read} onProblem={(problem) => fail(CAMERA_PROBLEMS[problem])} />
          <div aria-hidden="true" className="absolute inset-0 m-auto aspect-square w-[min(75%,60vh)] rounded-3xl border-4 border-white/80" />
          <p role="status" className="absolute inset-x-4 bottom-4 rounded-xl bg-brand-950/80 px-4 py-3 text-center text-sm break-keep">{foreign ? 'thebooth가 만든 QR이 아닙니다.' : "PC에서 '폰으로 보내기'로 띄운 QR을 비춰 주세요."}</p>
        </div>}
  </section>
}
