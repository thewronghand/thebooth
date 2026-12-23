import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import * as icons from '@/components/icons'

const CSS = 'src/renderer/src/terminal-icons.css'
const drawn = [...readFileSync(CSS, 'utf8').matchAll(/^ {2}--icon-([a-z0-9-]+):/gm)].map((match) => match[1])
const registered = Object.values(icons).map((Drawing) => /data-icon="([^"]+)"/.exec(renderToStaticMarkup(<Drawing />))?.[1])

describe('TUI 테마의 도트 아이콘', () => {
  it('앱이 등록한 아이콘마다 도트 그림이 하나씩 있다', () => {
    expect(new Set(registered).size).toBe(registered.length)
    expect([...registered].sort()).toEqual([...drawn].sort())
  })
  it('terminal-icons.css는 scripts/terminal-icons.mjs로 만든 그대로다', () => {
    const folder = mkdtempSync(join(tmpdir(), 'thebooth-icons-'))
    try {
      const out = join(folder, 'icons.css')
      execFileSync(process.execPath, ['node_modules/@thewrong/ui/bin/cli.mjs', 'theme', 'scripts/terminal-icons.mjs', '--out', out])
      expect(readFileSync(out, 'utf8')).toBe(readFileSync(CSS, 'utf8'))
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})
