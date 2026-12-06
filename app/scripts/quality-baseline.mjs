import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SRC = join(ROOT, 'src')
const RENDERER = join(SRC, 'renderer', 'src')

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return walk(path)
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [path] : []
  })
}

const files = walk(SRC).map((path) => ({ path, rel: relative(ROOT, path), text: readFileSync(path, 'utf8') }))

const metrics = {
  effects: /\buse(Layout)?Effect\(/g,
  eslintDisable: /eslint-disable/g,
  timers: /\b(setTimeout|setInterval|requestAnimationFrame|requestIdleCallback)\(/g,
  lineComments: /^\s*\/\/|\s\/\/\s/gm,
  blockCommentLines: /\/\*[\s\S]*?\*\//g,
  bridgeAccess: /window\.thebooth\b/g
}

const count = (text, re) => re === metrics.blockCommentLines
  ? (text.match(re) ?? []).reduce((n, block) => n + block.split('\n').length, 0)
  : (text.match(re) ?? []).length

function crossImports() {
  const hits = []
  for (const f of files) {
    const specs = [...f.text.matchAll(/\bfrom\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|\bimport\s+['"]([^'"]+)['"]/g)].map((m) => m[1] ?? m[2] ?? m[3])
    const inRenderer = f.path.startsWith(join(SRC, 'renderer') + sep)
    const inMain = f.path.startsWith(join(SRC, 'main') + sep)
    for (const spec of specs) {
      if (inRenderer && (/^@main\/|(^|\/)(main|preload)\//.test(spec) || spec === 'electron' || spec.startsWith('node:'))) hits.push(`${f.rel} -> ${spec}`)
      if (inMain && (/(^|\/)renderer\//.test(spec) || spec.startsWith('@/'))) hits.push(`${f.rel} -> ${spec}`)
    }
  }
  return hits
}

const result = {}
for (const [name, re] of Object.entries(metrics)) {
  const scope = name === 'bridgeAccess' ? files.filter((f) => f.path.startsWith(RENDERER)) : files
  const byFile = scope.map((f) => [f.rel, count(f.text, re)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  result[name] = { total: byFile.reduce((s, [, n]) => s + n, 0), files: byFile.length, byFile: Object.fromEntries(byFile) }
}
result.rendererTimers = files.filter((f) => f.path.startsWith(RENDERER)).reduce((s, f) => s + count(f.text, metrics.timers), 0)
result.crossImports = crossImports()

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(result, null, 2))
} else {
  for (const [name, value] of Object.entries(result)) {
    if (Array.isArray(value)) console.log(`${name}: ${value.length}${value.length ? `\n  ${value.join('\n  ')}` : ''}`)
    else if (typeof value === 'number') console.log(`${name}: ${value}`)
    else {
      console.log(`${name}: ${value.total} (${value.files} files)`)
      if (process.argv.includes('--detail')) for (const [file, n] of Object.entries(value.byFile)) console.log(`  ${n}\t${file}`)
    }
  }
}
