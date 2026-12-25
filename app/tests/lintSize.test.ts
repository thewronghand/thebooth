import { describe, expect, it } from 'vitest'
import { compare, lower, measure } from '../scripts/lint-size.mjs'

const body = (lines: number) => `{\n${'  work()\n'.repeat(lines - 2)}}`

describe('크기 검사', () => {
  it('한도를 넘은 함수만 경로 이름으로 알린다', () => {
    expect(measure('a.ts', `function f() ${body(150)}\n`)).toEqual({})
    expect(measure('a.ts', `const f = () => ${body(151)}\n`)).toEqual({ 'function a.ts:f': 151 })
    expect(measure('a.tsx', `class A { run(a, b, c, d, e, f, g) {} }\n`)).toEqual({ 'params a.tsx:A.run': 7 })
    expect(measure('a.ts', `class A { constructor(a, b, c, d, e, f, g) {} }\n`)).toEqual({ 'params a.ts:A.constructor': 7 })
  })

  it('상한보다 커지면 막고 작아지면 낮추라고 한다', () => {
    const key = 'function a.ts:f'
    expect(compare({ [key]: 200 }, { [key]: 200 })).toEqual([])
    expect(compare({ [key]: 201 }, { [key]: 200 })[0]).toContain('201 (한도 200)')
    expect(compare({ [key]: 199 }, { [key]: 200 })[0]).toContain('--lower')
    expect(compare({}, { [key]: 200 })[0]).toContain('--lower')
  })

  it('상한 낮추기는 올리거나 새로 넣지 않는다', () => {
    expect(lower({ 'file a.ts': 450, 'file b.ts': 700, 'file c.ts': 900 }, { 'file a.ts': 500, 'file b.ts': 600, 'file d.ts': 500 }))
      .toEqual({ 'file a.ts': 450, 'file b.ts': 600 })
  })
})
