import { spawnSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'

it('잘못된 캐시 압축 파일의 체크섬을 거부하고 실행 파일을 만들지 않는다', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'thebooth-uv-test-'))
  try {
    const scripts = join(temporary, 'scripts')
    const output = join(temporary, 'build/uv/macos-arm64')
    await mkdir(scripts, { recursive: true })
    await mkdir(output, { recursive: true })
    await copyFile(resolve('scripts/fetch-uv.mjs'), join(scripts, 'fetch-uv.mjs'))
    const archive = join(output, 'uv-aarch64-apple-darwin.tar.gz')
    await writeFile(archive, 'incorrect archive')
    const result = spawnSync(process.execPath, [join(scripts, 'fetch-uv.mjs'), 'macos-arm64'], { encoding: 'utf8' })
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain('sha256이 일치하지 않습니다')
    expect(result.stdout).not.toContain('받는 중')
    expect(await readFile(archive, 'utf8')).toBe('incorrect archive')
    await expect(readFile(join(output, 'uv'))).rejects.toThrow()
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
})
