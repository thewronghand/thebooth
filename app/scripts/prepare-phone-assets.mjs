import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { unzipSync } from 'fflate'

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const output = join(app, 'build/phone')
const LICENSES = [
  ['thebooth (GPL-3.0-or-later)', '../LICENSE'],
  ['Noto Sans CJK 2.004', 'licenses/noto-cjk/LICENSE'],
  ['DejaVu Sans Mono 2.37', 'licenses/dejavu/LICENSE'],
  ['D2Coding', 'licenses/d2coding/LICENSE'],
  ['Neo둥근모', 'licenses/neodgm/LICENSE'],
  ['DotGothic16', 'licenses/dotgothic16/LICENSE'],
  ['Pretendard', 'licenses/pretendard/LICENSE'],
  ['Archivo', 'licenses/archivo/LICENSE'],
  ['Synth Display', 'licenses/synth-display/LICENSE'],
  ['Akira Wide', 'licenses/akira-wide/LICENSE'],
  ['signalsmith-stretch', 'licenses/signalsmith-stretch/LICENSE'],
  ['Lucide', 'licenses/lucide/LICENSE'],
  ['Capacitor', 'node_modules/@capacitor/core/LICENSE'],
  ['AndroidX (Apache-2.0)', 'licenses/uv/LICENSE-APACHE'],
  ['React', 'node_modules/react/LICENSE'],
  ['React DOM', 'node_modules/react-dom/LICENSE'],
  ['JASSUB', 'node_modules/jassub/LICENSE'],
  ['JASSUB에 든 라이브러리 — 라이선스 전문 모음', 'licenses/jassub/LICENSE-FULLTEXT'],
  ['libass (JASSUB)', 'licenses/jassub/LICENSE-libass'],
  ['FreeType (JASSUB, FTL)', 'licenses/jassub/LICENSE-freetype-FTL'],
  ['FriBidi (JASSUB, LGPL-2.1)', 'licenses/jassub/LICENSE-fribidi'],
  ['HarfBuzz (JASSUB)', 'licenses/jassub/LICENSE-harfbuzz'],
  ['Brotli (JASSUB)', 'licenses/jassub/LICENSE-brotli'],
  ['fflate', 'node_modules/fflate/LICENSE'],
  ['qr', 'node_modules/qr/LICENSE-MIT'],
  ['wasm-media-encoders', 'node_modules/wasm-media-encoders/LICENSE'],
  ['LAME (wasm-media-encoders, LGPL-2.1)', 'licenses/jassub/LICENSE-fribidi'],
  ['Floating UI', 'node_modules/@floating-ui/react/LICENSE'],
  ['Motion', 'node_modules/motion/LICENSE.md'],
  ['react-hot-toast', 'node_modules/react-hot-toast/LICENSE'],
  ['Tailwind CSS', 'node_modules/tailwindcss/LICENSE'],
  ['제3자 고지', '../THIRD_PARTY_NOTICES.md']
]

const sha256 = (data) => createHash('sha256').update(data).digest('hex')

async function existing(path) {
  return await readFile(path).catch((error) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
}

async function download(url) {
  console.log(`받는 중: ${url}`)
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) })
  if (!response.ok) throw new Error(`다운로드 실패: HTTP ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}

function fontIn(archive, file) {
  const [found, ...rest] = Object.values(unzipSync(archive, { filter: ({ name }) => basename(name) === file }))
  if (!found || rest.length) throw new Error(`압축 파일에 ${file}이 하나 있어야 합니다.`)
  return found
}

async function prepareFonts() {
  const folder = join(output, 'fonts')
  await mkdir(folder, { recursive: true })
  const { fonts } = JSON.parse(await readFile(resolve(app, '../src/thebooth/phone_fonts.json'), 'utf8'))
  const downloads = new Map()
  for (const { file, source, sha256: expected } of fonts) {
    const path = join(folder, file)
    const kept = await existing(path)
    if (kept && sha256(kept) === expected) continue
    if (!downloads.has(source)) downloads.set(source, await download(source))
    const received = downloads.get(source)
    const font = source.endsWith('.zip') ? fontIn(received, file) : received
    if (sha256(font) !== expected) throw new Error(`${file}의 sha256이 기록과 다릅니다.`)
    await writeFile(`${path}.part`, font)
    await rename(`${path}.part`, path)
  }
  const listed = fonts.map(({ key, family, weight, version, sha256: digest, file }) => ({ key, family, weight, version, sha256: digest, file }))
  const themes = resolve(app, '../src/thebooth/theme_fonts')
  const themed = JSON.parse(await readFile(join(themes, 'fonts.json'), 'utf8'))
  for (const { file } of themed) await copyFile(join(themes, file), join(folder, file))
  await writeFile(join(folder, 'fonts.json'), JSON.stringify([...listed, ...themed]))
  console.log(`글꼴 ${listed.length + themed.length}개 확인 완료`)
}

async function prepareLicenses() {
  const folder = join(output, 'licenses')
  await rm(folder, { recursive: true, force: true })
  await mkdir(folder, { recursive: true })
  const listed = LICENSES.map(([name, source], index) => ({ name, source, file: `${index}.txt` }))
  for (const { source, file } of listed) await copyFile(resolve(app, source), join(folder, file))
  await writeFile(join(folder, 'licenses.json'), JSON.stringify(listed.map(({ name, file }) => ({ name, file }))))
}

await prepareFonts()
await prepareLicenses()
