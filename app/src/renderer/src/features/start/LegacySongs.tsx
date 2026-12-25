import { Button } from '@thewrong/ui'
import { ProgressBar } from '@/components/ProgressBar'
import { TruncatedText } from '@/components/TruncatedText'
import { WriteHelpView } from '@/components/WriteHelpView'
import type { Api } from '@/lib/api'
import { useLegacySongs } from './useLegacySongs'

interface Props {
  api: Api
  busy: boolean
  deferred: boolean
  onDefer: () => void
  onOpenSong: (id: string) => void
  onMigratingChange: (running: boolean) => void
  onMigrated: () => void
}

function addedDate(value: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('ko-KR')
}

export function LegacySongs({ api, busy, deferred, onDefer, onOpenSong, onMigratingChange, onMigrated }: Props) {
  const legacy = useLegacySongs({ api, busy, onMigratingChange, onMigrated })
  const { songs, folder, progress, result, error, notice, loadError, writeHelp, locked, dialog, changeFolder, migrate } = legacy
  const count = songs?.length ?? 0
  if (count === 0 && !result && !error && !notice && !loadError && !writeHelp) return dialog
  const folderRow = <div className="flex flex-wrap items-center gap-2">
    <span className="flex min-w-0 gap-1"><span className="shrink-0">저장 위치:</span><TruncatedText text={folder ?? (legacy.folderUnknown ? '위치를 골라 주세요' : '확인하는 중…')} className="font-medium" /></span>
    <Button size="small" variant="secondary" appearance="outlined" disabled={locked} onClick={() => void changeFolder()}>위치 바꾸기</Button>
  </div>
  const progressView = progress && <div role="status" className="space-y-1">
    <p>옮기는 중 {progress.done + 1}/{progress.total} · {progress.title}</p>
    <ProgressBar value={progress.done / progress.total} label="이전 곡 옮기기 진행" />
  </div>
  const resultView = result && <div role="status" className="text-sm text-slate-700">
    <p>{result.moved}곡을 프로젝트 파일로 옮겼어요.{result.failures.length > 0 ? ` ${result.failures.length}곡은 옮기지 못했어요.` : ''}{result.stopped ? ' 저장 위치에 쓸 수 없어 나머지는 옮기지 않고 멈췄어요.' : ''}</p>
    {result.failures.length > 0 && <ul aria-label="옮기지 못한 곡" className="mt-2 list-disc space-y-1 pl-5 text-rose-700">
      {result.failures.map((failure) => <li key={failure.id}>{failure.title}: {failure.message}</li>)}
    </ul>}
  </div>
  const alerts = <>
    {loadError && <div role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{loadError} <Button type="button" appearance="link" color="inherit" onClick={() => void legacy.load()}>다시 불러오기</Button></div>}
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{error}</p>}
    {notice && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{notice}</p>}
    {writeHelp && <WriteHelpView help={writeHelp}>
      <div className="flex flex-wrap items-center gap-2"><span>다른 위치를 골라 다시 옮겨 주세요.</span><Button size="small" variant="secondary" appearance="outlined" disabled={locked} onClick={() => void changeFolder()}>위치 바꾸기</Button></div>
    </WriteHelpView>}
  </>
  if (!deferred) return <>
    {dialog}
    {alerts}
    {resultView}
    {count > 0 && <section aria-label="이전 버전의 곡 옮기기" className="space-y-3 rounded-xl bg-brand-50 p-5 text-sm text-brand-900">
      <p className="font-semibold">이전 버전의 곡 {count}개를 프로젝트 파일로 옮길까요?</p>
      <p>곡마다 .booth 파일과 원곡 사본을 저장 위치에 만들고 최근 목록에 넣어요. 만들어 둔 분리 결과는 그대로 쓰고, 보관함의 곡은 지우지 않아요.</p>
      {folderRow}
      {progressView}
      <div className="flex gap-2">
        <Button disabled={locked || !folder} onClick={() => void migrate(songs ?? [])}>옮기기</Button>
        <Button variant="secondary" appearance="outlined" disabled={locked} onClick={onDefer}>나중에</Button>
      </div>
    </section>}
  </>
  return <section aria-label="이전 곡" className="space-y-3">
    {dialog}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold text-slate-700">이전 곡</h3>
      {count > 0 && <Button size="small" disabled={locked || !folder} onClick={() => void migrate(songs ?? [])}>모두 옮기기</Button>}
    </div>
    {alerts}
    {resultView}
    {count > 0 && <div className="text-sm text-slate-600">{folderRow}</div>}
    {progressView}
    {songs && count > 0 && <ul className="divide-y divide-slate-100 border-y border-slate-100" aria-label="이전 곡 목록">
      {songs.map((song) => <li key={song.id} className="flex items-center gap-3 py-3">
        <div className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{song.title}{song.artist ? <span className="font-normal text-slate-500"> · {song.artist}</span> : null}</span>
          <span className="block text-xs text-slate-500">추가한 날짜 {addedDate(song.added_at)}</span>
        </div>
        <Button size="small" variant="secondary" appearance="outlined" disabled={locked} onClick={() => onOpenSong(song.id)}>열기</Button>
        <Button size="small" variant="secondary" appearance="outlined" disabled={locked || !folder} onClick={() => void migrate([song])}>옮기기</Button>
        <Button size="small" variant="danger" appearance="outlined" disabled={locked} onClick={() => void legacy.remove(song)}>삭제</Button>
      </li>)}
    </ul>}
  </section>
}
