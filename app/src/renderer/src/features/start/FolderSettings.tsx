import { Button } from '@thewrong/ui'
import { useState } from 'react'
import type { FolderSettings, FolderSettingsState } from '@shared/writeAccess'
import { AppIcon } from '@/components/AppIcon'
import { WriteHelpView } from '@/components/WriteHelpView'
import { IconAction } from '@/features/songs/IconAction'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import type { Api } from '@/lib/api'
import { checkFolder, type WriteHelp } from '@/lib/folderCheck'
import { chooseFolder } from '@/lib/projectFile'
import { bridge } from '@/lib/bridge'

type Key = keyof FolderSettings
const ROWS: { key: Key; label: string }[] = [
  { key: 'projectFolder', label: '프로젝트 폴더' },
  { key: 'exportFolder', label: '내보내기 폴더' }
]

interface Props {
  api: Api
  state: FolderSettingsState
  mode: 'setup' | 'settings'
  onSaving?: () => () => void
  onSaved: (state: FolderSettingsState) => void | Promise<void>
}

export function FolderSettingsForm({ api, state, mode, onSaving, onSaved }: Props) {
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
      const undo = onSaving?.()
      const saved = await bridge().setFolderSettings({ projectFolder: draft.projectFolder, exportFolder: draft.exportFolder }).catch((reason: unknown) => { undo?.(); throw reason })
      await onSaved(saved)
    } catch { setError('폴더 설정을 저장하지 못했습니다. 다시 시도해 주세요.') }
    finally { setPending(false) }
  }

  return <div className="space-y-4">
    {ROWS.map(({ key, label }) => <div key={key} className="space-y-1.5">
      <p className="text-sm font-semibold">{label}</p>
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 break-all rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">{current(key) ?? '정하지 않음'}</p>
        <IconAction label="위치 바꾸기" ariaLabel={`${label} 위치 바꾸기`} icon="open" disabled={pending} onClick={() => void change(key)} />
      </div>
      {help[key] && <WriteHelpView help={help[key]} />}
    </div>)}
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    {mode === 'setup' && <Button className="w-full" disabled={pending} onClick={() => void confirm()}>이 위치로 시작</Button>}
  </div>
}

export function FolderSetup(props: Omit<Props, 'mode'>) {
  return <section aria-label="폴더 정하기">
    <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-slate-200 bg-surface px-8 py-5">
      <AppIcon className="size-10 shrink-0" />
      <h1 className="min-w-0 flex-1 text-xl font-bold">thebooth</h1>
    </header>
    <div className="space-y-4 px-8 py-6">
      <h2 className="text-lg font-bold">저장 폴더 정하기</h2>
      <FolderSettingsForm {...props} mode="setup" />
    </div>
  </section>
}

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
