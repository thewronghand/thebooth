import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { chmod, mkdir, rename, rm, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const version = '0.13.7'
const platforms = {
  'macos-arm64': {
    archive: 'uv-aarch64-apple-darwin.tar.gz',
    binary: 'uv',
    entry: 'uv-aarch64-apple-darwin/uv',
    strip: '1',
    sha256: '81b811b57e4624df7ed3aac148e0359100d9962f3d9dce00aec533dc2e086731'
  },
  'windows-x64': {
    archive: 'uv-x86_64-pc-windows-msvc.zip',
    binary: 'uv.exe',
    entry: 'uv.exe',
    strip: '0',
    sha256: '0cdc5b38fe5a8168ed6a25814f5ba43c21d313dd3187314fccb37b7cec46e021'
  }
}

async function sha256(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

async function main() {
  const platform = process.argv[2]
  if (!Object.hasOwn(platforms, platform)) throw new Error('사용법: node scripts/fetch-uv.mjs macos-arm64|windows-x64')
  const spec = platforms[platform]
  const output = resolve(dirname(fileURLToPath(import.meta.url)), '../build/uv', platform)
  const archive = join(output, spec.archive)
  const partial = `${archive}.part`
  await mkdir(output, { recursive: true })
  const exists = await stat(archive).then(() => true, (error) => {
    if (error.code === 'ENOENT') return false
    throw error
  })
  if (!exists) {
    const url = `https://github.com/astral-sh/uv/releases/download/${version}/${spec.archive}`
    console.log(`uv ${version} 받는 중: ${url}`)
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(300_000) })
      if (!response.ok || !response.body) throw new Error(`다운로드 실패: HTTP ${response.status}`)
      await pipeline(Readable.fromWeb(response.body), createWriteStream(partial))
      if (await sha256(partial) !== spec.sha256) throw new Error(`uv 압축 파일의 sha256이 일치하지 않습니다. build/uv/${platform}/의 압축 파일을 지우고 다시 실행해 주세요.`)
      await rename(partial, archive)
    } finally {
      await rm(partial, { force: true })
    }
  }
  if (await sha256(archive) !== spec.sha256) throw new Error(`uv 압축 파일의 sha256이 일치하지 않습니다. build/uv/${platform}/의 압축 파일을 지우고 다시 실행해 주세요.`)
  const entries = execFileSync('tar', ['-tf', archive], { encoding: 'utf8' }).split(/\r?\n/)
  const matches = entries.filter((entry) => entry === spec.entry)
  if (matches.length !== 1) throw new Error('uv 압축 파일에 실행 파일이 하나 있어야 합니다.')
  await rm(join(output, spec.binary), { force: true })
  execFileSync('tar', ['-xf', archive, '--strip-components', spec.strip, '-C', output, matches[0]])
  if (platform === 'macos-arm64') await chmod(join(output, spec.binary), 0o755)
  console.log(`uv ${version} 검증·준비 완료: ${join(output, spec.binary)}`)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
