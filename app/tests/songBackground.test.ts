import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { songBackground } from '@main/songBackground'

const folders: string[] = []
type PreviewImage = ReturnType<Parameters<typeof songBackground>[2]>
afterEach(async () => { await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true }))) })

describe('배경 미리보기 IPC', () => {
  it('곡 id와 허용된 배경 파일명만 읽는다', async () => {
    const root = await mkdtemp(join(tmpdir(), 'thebooth-background-test-'))
    folders.push(root)
    const folder = join(root, 'songs', '20261113-abcdef')
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'song.json'), JSON.stringify({ background: { filename: 'background.png' } }))
    await writeFile(join(folder, 'background.png'), 'image')
    const resize = vi.fn((options: { width: number; height: number; quality: 'good' }): PreviewImage => ({
      isEmpty: () => false, getSize: () => ({ width: options.width, height: options.height }),
      resize, toPNG: () => Buffer.from('thumbnail')
    }))
    const createImage = vi.fn((data: Buffer) => {
      expect(data.toString()).toBe('image')
      return { isEmpty: () => false, getSize: () => ({ width: 4000, height: 3000 }), resize, toPNG: () => Buffer.from('unused') }
    })
    expect(await songBackground(root, '20261113-abcdef', createImage)).toBe('data:image/png;base64,dGh1bWJuYWls')
    expect(resize).toHaveBeenCalledWith({ width: 240, height: 180, quality: 'good' })
    for (const id of ['../20261113-abcdef', '20261113-ABCDEF', '20261113-abcdef/../x', null, 1]) {
      await expect(songBackground(root, id, createImage)).rejects.toThrow()
    }
    await writeFile(join(folder, 'song.json'), JSON.stringify({ background: { filename: '../../secret.png' } }))
    await expect(songBackground(root, '20261113-abcdef', createImage)).rejects.toThrow()
    await writeFile(join(folder, 'song.json'), '{}')
    expect(await songBackground(root, '20261113-abcdef', createImage)).toBeNull()
  })

  it('링크로 된 배경 파일은 읽지 않는다', async ({ skip }) => {
    const root = await mkdtemp(join(tmpdir(), 'thebooth-background-test-'))
    folders.push(root)
    const folder = join(root, 'songs', '20261113-abcdef')
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'song.json'), JSON.stringify({ background: { filename: 'background.jpg' } }))
    await writeFile(join(folder, 'background.png'), 'image')
    try {
      await symlink(join(folder, 'background.png'), join(folder, 'background.jpg'))
    } catch (error) {
      // 외부 제약: Windows는 개발자 모드나 관리자 권한이 없으면 심볼릭 링크 생성을 EPERM으로 거부한다.
      if (process.platform === 'win32' && error instanceof Error && 'code' in error && error.code === 'EPERM') skip()
      throw error
    }
    const createImage = vi.fn()
    await expect(songBackground(root, '20261113-abcdef', createImage)).rejects.toThrow('배경 이미지를 읽을 수 없습니다.')
    expect(createImage).not.toHaveBeenCalled()
  })

  it('인코딩된 미리보기가 상한을 넘으면 data URL을 반환하지 않는다', async () => {
    const root = await mkdtemp(join(tmpdir(), 'thebooth-background-test-'))
    folders.push(root)
    const folder = join(root, 'songs', '20261113-abcdef')
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'song.json'), JSON.stringify({ background: { filename: 'background.png' } }))
    await writeFile(join(folder, 'background.png'), 'image')
    const large: PreviewImage = { isEmpty: () => false, getSize: () => ({ width: 320, height: 180 }), resize: () => large, toPNG: () => Buffer.alloc(256 * 1024 + 1) }
    await expect(songBackground(root, '20261113-abcdef', () => large)).rejects.toThrow('너무 큽니다')
  })
})
