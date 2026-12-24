import { readFileSync } from 'node:fs'
import { Button } from '@thewrong/ui'
import { beforeEach, expect, it, vi } from 'vitest'
import { errorReport } from '@shared/errorReport'
import { feedbackUrl } from '@shared/feedbackForm'
import { sendFailuresTo } from '@shared/reportFailure'
import { findElement, HookHarness, type Element } from './hookHarness'

const native = vi.hoisted(() => ({ system: vi.fn(async () => ({ version: '1.2.3', os: 'Android 16 · Google Pixel 9 · WebView 145' })), open: vi.fn<(request: { url: string }) => Promise<void>>(async () => {}) }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/phone/native', () => ({ feedback: native }))
vi.mock('@/phone/useBackButton', () => ({ useBackButton: () => {} }))
import { AppInfo } from '@/phone/AppInfo'
import { FeedbackModal } from '@/phone/FeedbackModal'
import { Licenses } from '@/phone/Licenses'
import { PhoneCrash } from '@/phone/PhoneCrash'
import { copyPhoneErrors, openFeedback, phoneErrors } from '@/phone/phoneErrors'

const FORM = { kind: 'entry.339924586', version: 'entry.60616868', os: 'entry.1834811129', errors: 'entry.153848487' }
const opened = () => new URL(native.open.mock.lastCall![0].url).searchParams
const press = (tree: unknown, label: string): void => {
  (findElement(tree as never, (item: Element) => item.props.children === label)!.props.onClick as () => void)()
}
const failure = new TypeError('비밀 노래.boothplay를 열지 못했습니다')

beforeEach(() => { vi.clearAllMocks(); sendFailuresTo(null) })

it('폼에 앱 버전과 폰 정보를 채우고, 오류 화면에서만 오류 정보를 넣는다', async () => {
  phoneErrors.add(errorReport('phone', 'error', failure, '화면을 그리지 못했습니다.'))
  await openFeedback(false)
  expect(opened().get(FORM.version)).toBe('1.2.3')
  expect(opened().get(FORM.os)).toBe('Android 16 · Google Pixel 9 · WebView 145')
  expect(opened().get(FORM.errors)).toBeNull()
  await openFeedback(true)
  expect(opened().get(FORM.kind)).toBe('버그 제보')
  expect(opened().get(FORM.errors)).toContain('[phone] 오류 TypeError · 화면을 그리지 못했습니다.')
  expect(opened().get(FORM.errors)).not.toContain('비밀')
})

it('오류 정보 복사는 버전과 가린 오류만 클립보드에 넣는다', async () => {
  const writeText = vi.fn<(text: string) => Promise<void>>(async () => {})
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  phoneErrors.add(errorReport('phone', 'error', failure))
  await copyPhoneErrors()
  vi.unstubAllGlobals()
  expect(writeText.mock.lastCall![0]).toMatch(/^thebooth 1\.2\.3 · Android 16/)
  expect(writeText.mock.lastCall![0]).toContain('TypeError')
  expect(writeText.mock.lastCall![0]).not.toContain('비밀')
})

it('전달되는 정보를 먼저 알리고, 폼 열기를 눌러야 연다. 열지 못하면 창을 둔 채 알린다', async () => {
  const onClose = vi.fn()
  const view = new HookHarness(() => FeedbackModal({ open: true, withErrors: true, onClose }))
  await view.flush()
  const footer = () => (view.tree as Element).props.footer
  expect(native.open).not.toHaveBeenCalled()
  const silent = vi.spyOn(console, 'error').mockImplementation(() => {})
  native.open.mockRejectedValueOnce(new Error('없음'))
  press(footer(), '폼 열기'); await vi.waitFor(() => expect(silent).toHaveBeenCalled()); await view.flush()
  silent.mockRestore()
  expect(onClose).not.toHaveBeenCalled()
  expect(findElement(view.tree, (item: Element) => item.props.role === 'alert')).toBeDefined()
  press(footer(), '폼 열기'); await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  view.unmount()
})

it('오류 화면의 의견 보내기는 오류 정보를 함께 보내고, 앱 정보의 것은 보내지 않는다', async () => {
  const crash = new HookHarness(() => PhoneCrash()); await crash.flush()
  const ask = (tree: unknown) => findElement(tree as never, (item: Element) => item.type === FeedbackModal)!.props
  expect(ask(crash.tree)).toMatchObject({ open: false, withErrors: true })
  ;(findElement(crash.tree, (item: Element) => item.type === Button && item.props.children === '의견 보내기')!.props.onClick as () => void)(); await crash.flush()
  expect(ask(crash.tree).open).toBe(true)
  crash.unmount()

  const info = new HookHarness(() => AppInfo({ onClose: () => {} })); await info.flush(); await info.flush()
  expect(findElement(info.tree, (item: Element) => item.props.children === '1.2.3')).toBeDefined()
  press(info.tree, '의견 보내기'); await info.flush()
  expect(ask(info.tree)).toMatchObject({ open: true, withErrors: false })
  expect(findElement(info.tree, (item: Element) => item.type === Licenses)).toBeUndefined()
  press(info.tree, '오픈소스 라이선스'); await info.flush()
  expect(findElement(info.tree, (item: Element) => item.type === Licenses)).toBeDefined()
  info.unmount()
})

it('네이티브는 이 폼 주소만 연다', () => {
  const java = readFileSync('android/app/src/main/java/com/thewronghand/thebooth/FeedbackPlugin.java', 'utf8')
  const form = /FORM = "([^"]+)"/.exec(java)![1]
  expect(feedbackUrl({ version: '1', os: 'a', errors: [] }).startsWith(form)).toBe(true)
  expect(java).toContain('if (!url.startsWith(FORM))')
})

it('화면이 새로 열릴 때마다 앞 화면이 남긴 녹음을 지운다', () => {
  expect(readFileSync('src/renderer/src/phone/main.tsx', 'utf8')).toMatch(/^recordings\.clean\(\)/m)
})
