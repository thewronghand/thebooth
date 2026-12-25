import { readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const SOURCE = fileURLToPath(new URL('../src', import.meta.url))
const CAPS = fileURLToPath(new URL('./size-caps.json', import.meta.url))

const LIMITS = { file: 400, function: 150, params: 6 }
const WHY = {
  file: '파일 줄 수. 한 파일이 여러 일을 맡고 있다. 함께 바뀌는 컴포넌트·훅·로직끼리 파일로 옮긴다.',
  function: '함수 줄 수. 화면이면 영역별 컴포넌트로, 상태 묶음이면 훅으로, 계산이면 순수 함수로 뺀다.',
  params: '매개변수 수. 늘 함께 넘기는 값은 객체 하나로 묶어 넘긴다.'
}

const kindOf = (key) => key.split(' ')[0]

function nameOf(node) {
  if (ts.isConstructorDeclaration(node)) return 'constructor'
  const own = node.name ?? (ts.isCallExpression(node.parent) ? undefined : node.parent.name)
  if (own) return own.getText()
  return ts.isCallExpression(node.parent) ? `${node.parent.expression.getText().split('\n')[0]}()` : '(익명)'
}

export function measure(name, text) {
  const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const lineOf = (position) => file.getLineAndCharacterOfPosition(position).line
  const sizes = new Map([[`file ${name}`, text.replace(/\n$/, '').split('\n').length]])
  const visit = (node, prefix) => {
    let inner = prefix
    if (ts.isFunctionLike(node) && node.body) {
      const path = `${prefix}${nameOf(node)}`
      const found = { function: lineOf(node.end) - lineOf(node.getStart()) + 1, params: node.parameters.length }
      for (const [kind, size] of Object.entries(found)) {
        const key = `${kind} ${name}:${path}`
        sizes.set(key, Math.max(size, sizes.get(key) ?? 0))
      }
      inner = `${path}.`
    } else if (ts.isClassLike(node) && node.name) inner = `${prefix}${node.name.text}.`
    ts.forEachChild(node, (child) => visit(child, inner))
  }
  visit(file, '')
  return Object.fromEntries([...sizes].filter(([key, size]) => size > LIMITS[kindOf(key)]))
}

export function compare(over, caps) {
  const grown = Object.entries(over).flatMap(([key, size]) => {
    const cap = caps[key] ?? LIMITS[kindOf(key)]
    return size > cap ? [`${key}: ${size} (한도 ${cap}). ${WHY[kindOf(key)]}`] : []
  })
  const shrunk = Object.entries(caps).flatMap(([key, cap]) => (over[key] ?? 0) < cap
    ? [`${key}: 상한 ${cap}보다 작아졌다. \`node scripts/lint-size.mjs --lower\`로 상한을 낮춘다.`]
    : [])
  return [...grown, ...shrunk]
}

export function lower(over, caps) {
  return Object.fromEntries(Object.entries(caps).filter(([key]) => key in over).map(([key, cap]) => [key, Math.min(cap, over[key])]))
}

function main() {
  const names = readdirSync(SOURCE, { recursive: true }).map((name) => name.replaceAll('\\', '/')).filter((name) => /\.tsx?$/.test(name)).sort()
  const over = Object.assign({}, ...names.map((name) => measure(name, readFileSync(join(SOURCE, name), 'utf8'))))
  let caps = JSON.parse(readFileSync(CAPS, 'utf8'))
  if (process.argv.includes('--lower')) {
    caps = lower(over, caps)
    writeFileSync(CAPS, `${JSON.stringify(caps, null, 2)}\n`)
  }
  const problems = compare(over, caps)
  if (problems.length === 0) return
  console.error([...problems, '상한을 올리거나 새로 넣지 않는다. 코드를 나눈다.'].join('\n'))
  process.exit(1)
}

if (realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main()
