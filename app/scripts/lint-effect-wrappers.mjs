import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

// react-hooks/set-state-in-effect는 내장 useEffect류만 검사한다. 래퍼 호출을 useEffect로 바꾼 사본에 그 규칙만 돌려
// 래퍼 콜백 안의 동기 setState를 잡는다. async 콜백은 바꾸지 않는다(exhaustive-deps가 경고로 막고 lint는 경고 0만 통과시킨다).
// 컴파일러가 분석을 포기한 함수는 조용히 0건이 되므로, 콜백마다 탐침 setState를 넣은 사본도 돌려 모두 걸리는지 본다.
// 규칙이 effect 하나에 첫 setState만 알려 탐침이 실제 위반을 가리므로 두 사본을 따로 검사한다.
const root = fileURLToPath(new URL('..', import.meta.url))
const source = join(root, 'src/renderer/src')
const WRAPPERS = ['useAbortableEffect', 'useApplyEffect', 'useReleaseEffect']
const definitions = new Set(WRAPPERS.map((name) => join(source, 'hooks', `${name}.ts`)))
const WRAPPER_CALL = new RegExp(`\\b(?:${WRAPPERS.join('|')})\\((?!\\s*async\\b)`, 'g')
const PROBE_IMPORT = "import { useState as __useProbeState } from 'react'; "
const PROBE_STATE = ' const [__probeValue, __probeSet] = __useProbeState(0);'
const PROBE_CALL = ' __probeSet(1);'

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return files(path)
    return /\.tsx?$/.test(name) && !definitions.has(path) ? [path] : []
  })
}

function wrapperCalls(text, file) {
  const { ast } = tseslint.parser.parseForESLint(text, { range: true, loc: true, ecmaFeatures: { jsx: file.endsWith('.tsx') } })
  const calls = []
  const visit = (node, functions) => {
    if (!node || typeof node.type !== 'string') return
    if (node.type === 'CallExpression' && node.callee.type === 'Identifier' && WRAPPERS.includes(node.callee.name) && !node.arguments[0]?.async) {
      calls.push({ node, owner: functions.at(-1) })
    }
    const inner = /Function/.test(node.type) ? [...functions, node] : functions
    for (const [key, value] of Object.entries(node)) {
      if (key === 'parent') continue
      for (const child of Array.isArray(value) ? value : [value]) visit(child, inner)
    }
  }
  visit(ast, [])
  return calls
}

function lineAt(text, offset) {
  return text.slice(0, offset).split('\n').length
}

function probeEdits(text, { node, owner }) {
  const callback = node.arguments[0]
  if (!owner || owner.body.type !== 'BlockStatement' || !callback) throw new Error(`${node.loc.start.line}: 래퍼 호출 위치를 해석하지 못했다`)
  const state = [owner.body.range[0] + 1, PROBE_STATE]
  if (!/Function/.test(callback.type)) {
    return { state, edits: [[callback.range[0], `() => {${PROBE_CALL} (`], [callback.range[1], ')() }']], at: callback.range[0] }
  }
  if (callback.body.type === 'BlockStatement') return { state, edits: [[callback.body.range[0] + 1, PROBE_CALL]], at: callback.body.range[0] }
  let start = callback.body.range[0]
  while (/[\s(]/.test(text[start - 1])) start -= 1
  if (text.slice(start - 2, start) !== '=>') throw new Error(`${node.loc.start.line}: 화살표 식 본문을 해석하지 못했다`)
  return { state, edits: [[start, ` {${PROBE_CALL} return `], [callback.range[1], ' }']], at: start }
}

function apply(text, edits) {
  return [...edits].sort((a, b) => b[0] - a[0]).reduce((result, [at, insert]) => result.slice(0, at) + insert + result.slice(at), text)
}

const eslint = new ESLint({
  cwd: root,
  overrideConfigFile: true,
  overrideConfig: [{
    files: ['**/*.{ts,tsx}'],
    languageOptions: { parser: tseslint.parser },
    plugins: { 'react-hooks': reactHooks },
    rules: { 'react-hooks/set-state-in-effect': 'error' }
  }]
})

async function setStateLines(text, file, prefix) {
  const effectImport = /\buseEffect\b/.test(text) ? '' : "import { useEffect } from 'react'; "
  const [result] = await eslint.lintText(prefix + effectImport + text.replace(WRAPPER_CALL, 'useEffect('), { filePath: file })
  return result.messages
}

let problems = 0
let unchecked = 0
for (const file of files(source)) {
  const text = readFileSync(file, 'utf8')
  const calls = wrapperCalls(text, file)
  if (calls.length === 0) continue
  const name = relative(root, file)
  for (const message of await setStateLines(text, file, '')) {
    problems += 1
    console.error(`${name}:${message.line} ${message.ruleId ?? 'parse'} ${message.message.split('\n')[0]}`)
  }
  const probes = calls.map((call) => probeEdits(text, call))
  const states = new Map(probes.map(({ state }) => [state[0], state]))
  const probed = apply(text, [...states.values(), ...probes.flatMap(({ edits }) => edits)])
  const hits = new Set((await setStateLines(probed, file, PROBE_IMPORT)).filter((message) => message.ruleId === 'react-hooks/set-state-in-effect').map((message) => message.line))
  for (const [index, { at }] of probes.entries()) {
    if (hits.has(lineAt(text, at))) continue
    unchecked += 1
    console.error(`${name}:${calls[index].node.loc.start.line} 검사 불가(컴파일러 분석 중단) ${calls[index].node.callee.name}`)
  }
}
if (problems > 0) console.error(`래퍼(useAbortableEffect·useApplyEffect·useReleaseEffect) 콜백 안 동기 setState ${problems}건. 상태를 바꾸는 그 핸들러로 옮기거나 렌더 중에 계산한다.`)
if (unchecked > 0) console.error(`검사 불가 ${unchecked}건. 그 컴포넌트·훅을 컴파일러가 분석할 수 있는 형태로 고친다(npx eslint에 react-hooks/invariant·todo를 켜면 이유가 보인다).`)
if (problems > 0 || unchecked > 0) process.exit(1)
