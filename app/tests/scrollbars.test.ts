import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'

const SOURCE = resolve('src/renderer/src')
const SCROLLS = /overflow-(?:[xy]-)?(?:auto|scroll)\b/
const THEMED = /(?:^|[\s"'`])(?:ui-scrollbar|inspector-tabs)(?=[\s"'`])/

it('화면의 스크롤 영역은 모두 테마 스크롤바를 쓴다', () => {
  const files = readdirSync(SOURCE, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.tsx'))
  const classNames = files.flatMap((name) => readFileSync(join(SOURCE, name), 'utf8').match(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g) ?? [])
  const scrolling = classNames.filter((text) => SCROLLS.test(text))
  expect(scrolling.length).toBeGreaterThan(0)
  expect(scrolling.filter((text) => !THEMED.test(text))).toEqual([])
})
