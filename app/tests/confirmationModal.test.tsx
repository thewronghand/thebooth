import { resolve } from 'node:path'
import { afterEach, beforeAll, afterAll, describe, expect, it, vi } from 'vitest'
import { createServer, type ViteDevServer } from 'vite'
import { Modal, type ModalProps } from '@thewrong/ui'
import type { ReactNode } from 'react'
import type { Api, Song } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...await import('./hookHarness')
}))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: null }) }))
vi.mock('@/hooks/useJob', () => ({ useJob: () => ({ snapshot: null, error: null }) }))

import { useConfirm } from '@/components/useConfirm'
import { SongDetail } from '@/features/songs/SongDetail'
import { LyricsEditor } from '@/features/songs/LyricsEditor'

let server: ViteDevServer
let modal: (props: ModalProps) => ReactNode
let ModalHarness: typeof HookHarness
let host: HookHarness | undefined
let parent: HookHarness | undefined
let renderedModal: HookHarness | undefined
let target: EventTarget

beforeAll(async () => {
  const fakeReact = '\0confirmation-test-react'
  const fakeMotion = '\0confirmation-test-motion'
  const fakeDom = '\0confirmation-test-dom'
  const fakeJsx = '\0confirmation-test-jsx'
  const packagePath = JSON.stringify(resolve('package.json'))
  server = await createServer({
    configFile: false, root: process.cwd(), logLevel: 'silent',
    server: { middlewareMode: true }, ssr: { noExternal: true },
    optimizeDeps: { noDiscovery: true, include: [] },
    plugins: [{
      name: 'confirmation-modal-test-hooks', enforce: 'pre',
      resolveId(id) {
        if (id === 'react') return fakeReact
        if (id === 'motion/react') return fakeMotion
        if (id === 'react-dom') return fakeDom
        if (id === 'react/jsx-runtime') return fakeJsx
      },
      load(id) {
        if (id === fakeReact) return `
          import { createRequire } from 'node:module'
          import { useState, useRef, useEffect, useCallback } from '/tests/hookHarness.ts'
          const React = createRequire(${packagePath})('react')
          export { useState, useRef, useEffect, useCallback }
          export const createContext = React.createContext
          export const useLayoutEffect = useEffect
          export const useMemo = (fn, deps) => useCallback(fn, deps)()
          export const useId = () => useRef('confirmation-test').current
        `
        if (id === fakeMotion) return `
          export const AnimatePresence = 'animate-presence'
          export const motion = { div: 'motion-div' }
          export const useDragControls = () => ({ start() {} })
          export const useReducedMotion = () => false
        `
        if (id === fakeDom) return 'export const createPortal = (children) => children'
        if (id === fakeJsx) return `
          import { createRequire } from 'node:module'
          const runtime = createRequire(${packagePath})('react/jsx-runtime')
          export const Fragment = runtime.Fragment
          export const jsx = runtime.jsx
          export const jsxs = runtime.jsxs
        `
      }
    }]
  })
  ;({ Modal: modal } = await server.ssrLoadModule('/node_modules/@thewrong/ui/dist/components/modal/Modal.esm.js') as { Modal: typeof modal })
  ;({ HookHarness: ModalHarness } = await server.ssrLoadModule('/tests/hookHarness.ts') as { HookHarness: typeof HookHarness })
})

afterEach(() => { renderedModal?.unmount(); host?.unmount(); parent?.unmount(); renderedModal = undefined; host = undefined; parent = undefined; vi.unstubAllGlobals() })
afterAll(async () => { await server.close() })

function setupWindow(): void {
  target = new globalThis.EventTarget()
  Object.assign(target, { setTimeout, clearTimeout, thebooth: { trashSong: vi.fn() }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })
  vi.stubGlobal('window', target)
  vi.stubGlobal('document', { body: { style: { overflow: '' } }, activeElement: null })
  vi.stubGlobal('HTMLElement', class {})
}

async function mountModal(view: Element): Promise<void> {
  expect(view.props.isOpen).toBe(true)
  renderedModal = new ModalHarness(() => modal(view.props as unknown as ModalProps))
  await renderedModal.flush()
}

function pressEscape(): void {
  const event = new globalThis.Event('keydown')
  Object.defineProperty(event, 'key', { value: 'Escape' })
  target.dispatchEvent(event)
}

async function open(execute: () => void): Promise<void> {
  setupWindow()
  host = new HookHarness(() => {
    const { confirm, dialog } = useConfirm()
    return <><button onClick={() => void confirm({ title: '곡 삭제', message: '삭제할까요?', action: '삭제' }).then((accepted) => { if (accepted) execute() })}>열기</button>{dialog}</>
  })
  await host.flush()
  const button = findElement(host.tree, (item) => item.props.children === '열기')!
  ;(button.props.onClick as () => void)()
  await host.flush()
  const view = findElement(host.tree, (item) => item.type === Modal)!
  await mountModal(view)
}

async function expectCancelled(execute: ReturnType<typeof vi.fn>): Promise<void> {
  await host!.flush()
  const view = findElement(host!.tree, (item) => item.type === Modal)!
  expect(view.props.isOpen).toBe(false)
  expect(execute).not.toHaveBeenCalled()
}

describe('확인 창의 첫 포커스와 본문 연결', () => {
  it('열면 취소 버튼에 먼저 포커스하고 본문을 대화상자 설명으로 연결한다', async () => {
    await open(vi.fn())
    const view = findElement(host!.tree, (item) => item.type === Modal)!
    const cancelButton = findElement(renderedModal!.tree, (item: Element) => item.props.children === '취소')!
    expect(view.props.initialFocus).toBeDefined()
    expect(view.props.initialFocus).toBe(cancelButton.props.ref)
    const message = findElement(renderedModal!.tree, (item: Element) => item.props.children === '삭제할까요?')!
    expect(message.props.id).toEqual(expect.any(String))
    expect(view.props.describedBy).toBe(message.props.id)
    const dialog = findElement(renderedModal!.tree, (item: Element) => item.props.role === 'dialog')!
    expect(dialog.props['aria-describedby']).toBe(message.props.id)
  })
})

describe('라이브러리 모달 닫기 이벤트', () => {
  it('ESC 키를 누르면 확인을 취소하고 동작하지 않는다', async () => {
    const execute = vi.fn()
    await open(execute)
    pressEscape()
    await expectCancelled(execute)
  })

  it('바깥 영역을 누르면 확인을 취소하고 동작하지 않는다', async () => {
    const execute = vi.fn()
    await open(execute)
    const backdrop = findElement(renderedModal!.tree, (item: Element) => typeof item.props.className === 'string' && item.props.className.includes('fixed inset-0 z-overlay'))!
    expect(backdrop).toBeDefined()
    ;(backdrop.props.onClick as () => void)()
    await expectCancelled(execute)
  })
})

const song: Song = {
  id: '20261113-abcdef', title: '곡', added_at: '2026-11-13T00:00:00Z', unreadable: false,
  status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null,
  background: null, source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 },
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' },
  has_lyrics_extra: false, export_defaults: null, last_job: null
}

describe('화면에서 열린 확인 창의 ESC', () => {
  it('곡 상세에서 삭제 확인 중 ESC를 누르면 삭제 API를 호출하지 않는다', async () => {
    setupWindow()
    const deleteSong = vi.fn()
    const api = { getSong: async () => song, deleteSong } as unknown as Api
    parent = new HookHarness(() => SongDetail({ api, id: song.id, visible: true, onBack: () => {}, onPrepare: () => {}, onDeleted: () => {} }))
    await parent.flush()
    const editor = findElement(parent.tree, (item) => typeof item.type === 'function' && item.props.song === song)!
    host = new HookHarness(() => (editor.type as (props: Record<string, unknown>) => ReactNode)(editor.props))
    await host.flush()
    const remove = findElement(host.tree, (item) => item.props.label === '곡 삭제')!
    ;(remove.props.onClick as () => void)()
    await host.flush()
    await mountModal(findElement(host.tree, (item) => item.type === Modal)!)
    pressEscape()
    await host.flush()
    expect(findElement(host.tree, (item) => item.type === Modal)?.props.isOpen).toBe(false)
    expect(deleteSong).not.toHaveBeenCalled()
  })

  it('가사 지우기 확인 중 ESC를 누르면 저장 API를 호출하지 않는다', async () => {
    setupWindow()
    const saveLyricsEditor = vi.fn()
    const api = {
      getLyricsEditor: async () => ({ text: '', language: 'ko', format: 'auto', ruby: false, blocks: [] }),
      parseLyrics: async () => ({ blocks: [], format: 'lines', ruby: false, removed_sections: 0, removed_notes: 0 }),
      saveLyricsEditor
    } as unknown as Api
    host = new HookHarness(() => LyricsEditor({ api, song, busy: false, visible: true, onSaved: () => {}, onMake: async () => {}, onChanged: () => {} }))
    await host.flush()
    const clear = findElement(host.tree, (item) => item.props.children === '저장된 가사 지우기')!
    ;(clear.props.onClick as () => void)()
    await host.flush()
    await mountModal(findElement(host.tree, (item) => item.type === Modal)!)
    pressEscape()
    await host.flush()
    expect(findElement(host.tree, (item) => item.type === Modal)?.props.isOpen).toBe(false)
    expect(saveLyricsEditor).not.toHaveBeenCalled()
  })
})
