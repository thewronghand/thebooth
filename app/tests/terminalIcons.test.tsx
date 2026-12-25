import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import * as icons from '@/components/icons'

const drawn = (css: string) => [...css.matchAll(/^ {2}--icon-([a-z0-9-]+):/gm)].map((match) => match[1])
const registered = Object.values(icons).map((Drawing) => /data-icon="([^"]+)"/.exec(renderToStaticMarkup(<Drawing />))?.[1])

describe.each(['terminal', 'rpg'])('%s 테마의 도트 아이콘', (theme) => {
  const css = readFileSync(`src/renderer/src/${theme}-icons.css`, 'utf8')

  it('앱이 등록한 아이콘마다 도트 그림이 하나씩 있다', () => {
    expect(new Set(registered).size).toBe(registered.length)
    expect([...registered].sort()).toEqual(drawn(css).sort())
  })
  it('아이콘 CSS는 같은 이름의 scripts 파일로 만든 그대로다', () => {
    const folder = mkdtempSync(join(tmpdir(), 'thebooth-icons-'))
    try {
      const out = join(folder, 'icons.css')
      execFileSync(process.execPath, ['node_modules/@thewrong/ui/bin/cli.mjs', 'theme', `scripts/${theme}-icons.mjs`, '--out', out])
      expect(readFileSync(out, 'utf8')).toBe(css)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})
