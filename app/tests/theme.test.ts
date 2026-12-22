import { describe, expect, it } from 'vitest'
import { chooseTheme, currentTheme, readTheme, THEME_KEY } from '@/features/theme/theme'

function fakeRoot() {
  const classes = new Set<string>()
  const classList = { toggle: (name: string, on: boolean) => { if (on) classes.add(name); else classes.delete(name); return on }, contains: (name: string) => classes.has(name) } as unknown as DOMTokenList
  return { root: { dataset: {} as DOMStringMap, classList }, classes }
}
function fakeStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) }, removeItem: (key: string) => { values.delete(key) } }
}

describe('화면 테마', () => {
  it('저장된 값이 없거나 모르는 값이면 기본 테마다', () => {
    expect(readTheme(fakeStorage())).toBe('default')
    expect(readTheme(fakeStorage({ [THEME_KEY]: 'carrot' }))).toBe('default')
    expect(readTheme(null)).toBe('default')
  })

  it('TUI를 고르면 바로 적용하고 저장해 다음 실행에도 이어진다', () => {
    const { root, classes } = fakeRoot(); const storage = fakeStorage()
    for (const [theme, dark] of [['terminal-dark', true], ['terminal-light', false]] as const) {
      chooseTheme(theme, storage, root)
      expect(root.dataset.theme).toBe('terminal')
      expect(classes.has('dark')).toBe(dark)
      expect(currentTheme(root)).toBe(theme)
      expect(readTheme(storage)).toBe(theme)
    }
    chooseTheme('default', storage, root)
    expect('theme' in root.dataset).toBe(false)
    expect(classes.has('dark')).toBe(false)
    expect(readTheme(storage)).toBe('default')
  })

  it('저장할 수 없어도 화면에는 적용한다', () => {
    const { root } = fakeRoot()
    chooseTheme('terminal-dark', { ...fakeStorage(), setItem: () => { throw new Error('용량 초과') } }, root)
    expect(currentTheme(root)).toBe('terminal-dark')
  })
})
