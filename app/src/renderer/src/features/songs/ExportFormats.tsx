import { Button } from '@thewrong/ui'
import { InfoTip } from '@/components/InfoTip'
import { LockTip } from '@/components/LockTip'
import type { ExportFormat, ExportSettings } from '@/lib/api'
import { ExportCard } from './ExportCard'
import type { SetExport } from './exportSection'
import { PRACTICE_FILE_LABEL, previewTracks, toggleFormat, type ScreenProblem } from './songLogic'

const PRACTICE_FILE_HINT = '폰 앱에서 키를 바꿔 가며 연습하는 파일로, 곡마다 하나만 만듭니다. 처음 열 때는 키 목록의 첫 번째 키로 시작합니다.'

interface Props {
  form: ExportSettings
  setForm: SetExport
  videoProblem: ScreenProblem | null
  practiceProblem: ScreenProblem | null
  onPrepare: () => void
  onPreviewChange: () => void
}

export function ExportFormats({ form, setForm, videoProblem, practiceProblem, onPrepare, onPreviewChange }: Props) {
  const chosen = (format: ExportFormat) => form.formats.includes(format)
  const choose = (format: ExportFormat) => (on: boolean) => {
    const formats = toggleFormat(form.formats, format, on)
    setForm((previous) => ({ ...previous, formats }))
    if (previewTracks({ ...form, formats }).join() !== previewTracks(form).join()) onPreviewChange()
  }
  const videoLock = !chosen('mp4') && videoProblem ? videoProblem.message : null
  const practiceLock = !chosen('boothplay') && practiceProblem ? practiceProblem.message : null
  return <div className="space-y-2">
    <div className="grid gap-2 sm:grid-cols-3" role="group" aria-label="출력 형식">
      <LockTip fill reason={videoLock}><ExportCard name="영상 (MP4)" checked={chosen('mp4')} disabled={videoLock !== null} onChange={choose('mp4')} /></LockTip>
      <ExportCard name="음성 (MP3)" checked={chosen('mp3')} onChange={choose('mp3')} />
      <div className="relative">
        <LockTip fill reason={practiceLock}><ExportCard name={PRACTICE_FILE_LABEL} checked={chosen('boothplay')} disabled={practiceLock !== null} onChange={choose('boothplay')} /></LockTip>
        <span className="absolute top-1/2 right-3 flex -translate-y-1/2"><InfoTip label={`${PRACTICE_FILE_LABEL} 설명`} description={PRACTICE_FILE_HINT} /></span>
      </div>
    </div>
    {videoProblem?.settings && <p className="text-xs text-slate-500"><Button type="button" appearance="link" color="inherit" onClick={onPrepare}>환경 설정</Button></p>}
  </div>
}
