import { Button } from '@thewrong/ui'
import { useState } from 'react'
import type { FolderSettings, FolderSettingsState } from '@shared/writeAccess'
import { WriteHelpView } from '@/components/WriteHelpView'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import type { Api } from '@/lib/api'
import { checkFolder, type WriteHelp } from '@/lib/folderCheck'
import { chooseFolder } from '@/lib/projectFile'
import { bridge } from '@/lib/bridge'

type Key = keyof FolderSettings
const ROWS: { key: Key; label: string; hint: string }[] = [
  { key: 'projectFolder', label: '프로젝트 폴더', hint: '.booth 저장과 이전 곡 옮기기의 기본 위치' },
  { key: 'exportFolder', label: '내보내기 폴더', hint: '반주기에 넣을 MP3·MP4를 만드는 기본 위치' }
]

interface Props {
  api: Api
  state: FolderSettingsState
  /** setup: 첫 실행에서 두 폴더를 함께 정한다. settings: 환경 설정에서 하나씩 바꾼다. */
  mode: 'setup' | 'settings'
  onSaved: (state: FolderSettingsState) => void
}

/**
 * 프로젝트·내보내기 폴더 정하기. 폴더를 고를 때마다 메인·사이드카 양쪽으로 쓰기를 확인하고(checkFolder),
 * 실패하면 그 자리에 안내를 보이고 값을 바꾸지 않는다.
 * - setup: 제안값(문서/thebooth 등)으로 시작하고 [이 위치로 시작]을 누르면 두 폴더를 확인(제안값이면 없을 때 만든다)한 뒤 저장한다.
 * - settings: [바꾸기]로 고르면 확인 후 바로 저장한다.
 */
export function FolderSettingsForm({ api, state, mode, onSaved }: Props) {
  const [draft, setDraft] = useState<Record<Key, string>>(() => ({
    projectFolder: state.projectFolder ?? state.suggested.projectFolder,
    exportFolder: state.exportFolder ?? state.suggested.exportFolder
  }))
  const [help, setHelp] = useState<Partial<Record<Key, WriteHelp>>>({})
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const current = (key: Key) => mode === 'setup' ? draft[key] : state[key]

  async function change(key: Key): Promise<void> {
    if (pending) return
    let path: string | null
    try { path = await chooseFolder() }
    catch { setError('폴더 선택 창을 띄우지 못했습니다. 다시 시도해 주세요.'); return }
    if (!path) return
    setPending(true); setError(null)
    try {
      const failure = await checkFolder(api, path)
      setHelp((previous) => ({ ...previous, [key]: failure ?? undefined }))
      if (failure) return
      if (mode === 'setup') setDraft((previous) => ({ ...previous, [key]: path }))
      else onSaved(await bridge().setFolderSettings({ [key]: path }))
    } catch { setError('폴더 설정을 저장하지 못했습니다. 다시 시도해 주세요.') }
    finally { setPending(false) }
  }

  async function confirm(): Promise<void> {
    if (pending) return
    setPending(true); setError(null)
    try {
      const failures: Partial<Record<Key, WriteHelp>> = {}
      for (const { key } of ROWS) {
        const path = draft[key]
        const failure = await checkFolder(api, path, { create: path === state.suggested[key] })
        if (failure) failures[key] = failure
      }
      setHelp(failures)
      if (Object.keys(failures).length > 0) return
      onSaved(await bridge().setFolderSettings({ projectFolder: draft.projectFolder, exportFolder: draft.exportFolder }))
    } catch { setError('폴더 설정을 저장하지 못했습니다. 다시 시도해 주세요.') }
    finally { setPending(false) }
  }

  return <div className="space-y-4">
    {ROWS.map(({ key, label, hint }) => <div key={key} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">{label}</span>
        <span className="min-w-0 truncate" title={current(key) ?? undefined}>{current(key) ?? '정하지 않음'}</span>
        <Button size="small" variant="secondary" appearance="outlined" disabled={pending} onClick={() => void change(key)}>{mode === 'setup' ? '위치 바꾸기' : '바꾸기'}</Button>
      </div>
      <p className="text-xs text-slate-500">{hint}</p>
      {help[key] && <WriteHelpView help={help[key]} />}
    </div>)}
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    {mode === 'setup' && <Button disabled={pending} onClick={() => void confirm()}>이 위치로 시작</Button>}
  </div>
}

/** 첫 실행(또는 폴더를 정하지 않은 기존 사용자)에 시작 화면 대신 보이는 폴더 정하기 단계. */
export function FolderSetup(props: Omit<Props, 'mode'>) {
  return <section aria-label="폴더 정하기" className="mt-2 space-y-4">
    <div>
      <h2 className="text-2xl font-bold">저장 폴더 정하기</h2>
      <p className="mt-2 text-sm text-slate-600">프로젝트와 내보낸 파일을 둘 폴더를 정해 주세요. 정한 폴더에 실제로 쓸 수 있는지 확인합니다. 환경 설정에서 언제든 바꿀 수 있어요.</p>
    </div>
    <FolderSettingsForm {...props} mode="setup" />
  </section>
}

/** 환경 설정의 폴더 섹션. 설정을 읽어 하나씩 바꾸게 한다. */
export function FolderPreferences({ api }: { api: Api }) {
  const [state, setState] = useState<FolderSettingsState | null>(null)
  const [error, setError] = useState(false)
  useAbortableEffect((signal) => {
    void bridge().getFolderSettings().then((value) => { if (!signal.aborted) setState(value) }).catch(() => { if (!signal.aborted) setError(true) })
  }, [])
  return <section aria-label="폴더" className="space-y-3">
    <h3 className="text-base font-semibold">폴더</h3>
    {error && <p role="alert" className="text-sm text-rose-700">폴더 설정을 불러오지 못했습니다.</p>}
    {!state && !error && <p className="text-sm text-slate-500" role="status">폴더 설정을 불러오는 중…</p>}
    {state && <FolderSettingsForm api={api} state={state} mode="settings" onSaved={setState} />}
  </section>
}
