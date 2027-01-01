import { describe, expect, it, vi } from 'vitest'
import { applyLook, chooseLook, currentLook, readLook, SCREEN_THEMES, subscribeLook, THEME_KEY, THEMES, type Look } from '@/features/theme/theme'
import { visualizerStyle } from '@/features/theme/visualizerStyle'

function fakeRoot() {
  const classes = new Set<string>()
  const classList = { toggle: (name: string, on: boolean) => { if (on) classes.add(name); else classes.delete(name); return on }, contains: (name: string) => classes.has(name) } as unknown as DOMTokenList
  return { root: { dataset: {} as DOMStringMap, classList }, classes }
}
function fakeStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) }, removeItem: (key: string) => { values.delete(key) } }
}

const LOOKS: [string, Look][] = [
  ['default', { theme: 'default', mode: 'light' }],
  ['default-dark', { theme: 'default', mode: 'dark' }],
  ['terminal-light', { theme: 'terminal', mode: 'light' }],
  ['terminal-dark', { theme: 'terminal', mode: 'dark' }],
  ['rpg-light', { theme: 'rpg', mode: 'light' }],
  ['rpg-dark', { theme: 'rpg', mode: 'dark' }],
  ...(['synth', 'dither', 'akira', 'jelly', 'riso'] as const).flatMap((theme) => (['light', 'dark'] as const).map((mode): [string, Look] => [`${theme}-${mode}`, { theme, mode }]))
]

describe('화면 테마', () => {
  it.each([undefined, 'carrot', 'default-light', 'rpg', 'toString'])('저장된 값이 없거나 모르는 값(%s)이면 기본 라이트다', (saved) => {
    expect(readLook(fakeStorage(saved === undefined ? {} : { [THEME_KEY]: saved }))).toEqual({ theme: 'default', mode: 'light' })
  })

  it('저장소를 쓸 수 없으면 기본 라이트다', () => {
    expect(readLook(null)).toEqual({ theme: 'default', mode: 'light' })
  })

  it.each(LOOKS)('저장된 %s를 읽는다', (name, look) => {
    expect(readLook(fakeStorage({ [THEME_KEY]: name }))).toEqual(look)
  })

  it('고르면 바로 적용하고 저장해 다음 실행에도 이어진다', () => {
    const { root, classes } = fakeRoot(); const storage = fakeStorage()
    for (const [name, look] of [...LOOKS, LOOKS[0]]) {
      chooseLook(look, storage, root)
      expect(root.dataset.theme).toBe(look.theme === 'default' ? undefined : look.theme)
      expect('theme' in root.dataset).toBe(look.theme !== 'default')
      expect(classes.has('dark')).toBe(look.mode === 'dark')
      expect(currentLook()).toEqual(look)
      expect(storage.getItem(THEME_KEY)).toBe(name)
      expect(readLook(storage)).toEqual(look)
    }
  })

  it('저장할 수 없어도 화면에는 적용한다', () => {
    const { root } = fakeRoot()
    chooseLook({ theme: 'rpg', mode: 'dark' }, { ...fakeStorage(), setItem: () => { throw new Error('용량 초과') } }, root)
    expect(currentLook()).toEqual({ theme: 'rpg', mode: 'dark' })
  })

  it('테마가 바뀌면 이미 떠 있는 화면에 바로 알린다', () => {
    const { root } = fakeRoot(); const heard = vi.fn(() => currentLook().theme)
    const stop = subscribeLook(heard)
    applyLook({ theme: 'terminal', mode: 'dark' }, root)
    expect(heard).toHaveReturnedWith('terminal')
    stop(); applyLook({ theme: 'default', mode: 'light' }, root)
    expect(heard).toHaveBeenCalledOnce()
  })

  it.each([['default', 'smooth'], ['terminal', 'dots'], ['rpg', 'rpg'], ['synth', 'smooth'], ['dither', 'smooth'], ['akira', 'smooth'], ['jelly', 'smooth'], ['riso', 'smooth']] as const)('%s 테마의 비주얼라이저 그림체는 %s다', (theme, style) => {
    applyLook({ theme, mode: 'light' }, fakeRoot().root)
    expect(visualizerStyle()).toBe(style)
    applyLook({ theme: 'default', mode: 'light' }, fakeRoot().root)
    expect(visualizerStyle(theme)).toBe(style)
  })

  it('새 테마는 앱 테마에만 있고, 곡에서 고르는 테마에는 없다', () => {
    expect(THEMES.map(({ value }) => value)).toEqual(['default', 'terminal', 'rpg', 'synth', 'dither', 'akira', 'jelly', 'riso'])
    expect(SCREEN_THEMES.map(({ value }) => value)).toEqual(['default', 'terminal', 'rpg'])
  })
})
