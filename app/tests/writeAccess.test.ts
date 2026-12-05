import { describe, expect, it, vi } from 'vitest'
import type { Stats } from 'node:fs'
import { probeFolder, type ProbeFs } from '@main/writeProbe'
import { classifyWriteError, FOLDER_CREATE_FAILED, FOLDER_MISSING, FOLDER_WRITE_FAILED, WRITE_BLOCKED_OTHER, WRITE_BLOCKED_WINDOWS } from '@shared/writeAccess'

const fsError = (code: string) => Object.assign(new Error(`${code}: 'C:\\Users\\me\\Documents\\thebooth\\.thebooth-probe-x.tmp'`), { code })

describe('메인 쓰기 실패 분류', () => {
  it('EPERM·EACCES는 어느 운영체제든 쓰기 차단이다', () => {
    for (const platform of ['win32', 'darwin']) {
      expect(classifyWriteError(fsError('EPERM'), platform, true)).toBe('write_blocked')
      expect(classifyWriteError(fsError('EACCES'), platform, false)).toBe('write_blocked')
    }
  })
  it('ENOENT는 Windows에서 폴더가 있으면 차단(랜섬웨어 방지), 폴더가 없으면 missing, macOS에서는 failed', () => {
    expect(classifyWriteError(fsError('ENOENT'), 'win32', true)).toBe('write_blocked')
    expect(classifyWriteError(fsError('ENOENT'), 'win32', false)).toBe('missing')
    expect(classifyWriteError(fsError('ENOENT'), 'darwin', true)).toBe('failed')
    expect(classifyWriteError(fsError('ENOSPC'), 'win32', true)).toBe('failed')
    expect(classifyWriteError('이상한 값', 'win32', true)).toBe('failed')
  })
})

function fakeFs(changes: Partial<ProbeFs> = {}): ProbeFs {
  return {
    stat: vi.fn(async () => ({ isDirectory: () => true }) as Stats) as unknown as ProbeFs['stat'],
    writeFile: vi.fn(async () => {}) as unknown as ProbeFs['writeFile'],
    unlink: vi.fn(async () => {}) as unknown as ProbeFs['unlink'],
    mkdir: vi.fn(async () => undefined) as unknown as ProbeFs['mkdir'],
    ...changes
  }
}

describe('메인 쓰기 확인', () => {
  it('시험 파일을 만들고(wx) 지운다', async () => {
    const fs = fakeFs()
    await expect(probeFolder('C:\\docs', 'win32', { fs })).resolves.toEqual({ ok: true })
    expect(fs.writeFile).toHaveBeenCalledWith(expect.stringContaining('.thebooth-probe-'), '', { flag: 'wx' })
    expect(fs.unlink).toHaveBeenCalledWith(vi.mocked(fs.writeFile).mock.calls[0][0])
    expect(fs.mkdir).not.toHaveBeenCalled()
  })
  it('Windows에서 폴더가 있는데 ENOENT면 랜섬웨어 방지 문구를 주고, 원문은 onFailure로만 넘긴다', async () => {
    const error = fsError('ENOENT')
    const onFailure = vi.fn()
    const fs = fakeFs({ writeFile: vi.fn(async () => { throw error }) as unknown as ProbeFs['writeFile'] })
    const result = await probeFolder('C:\\docs', 'win32', { fs, onFailure })
    expect(result).toEqual({ ok: false, kind: 'write_blocked', message: WRITE_BLOCKED_WINDOWS })
    expect(JSON.stringify(result)).not.toContain('.tmp')
    expect(onFailure).toHaveBeenCalledWith(error)
  })
  it('macOS EACCES는 일반 권한 문구, 폴더 만들기 실패도 같은 분류를 거친다', async () => {
    const fs = fakeFs({ mkdir: vi.fn(async () => { throw fsError('EPERM') }) as unknown as ProbeFs['mkdir'] })
    await expect(probeFolder('/docs/thebooth', 'darwin', { fs, create: true })).resolves.toEqual({ ok: false, kind: 'write_blocked', message: WRITE_BLOCKED_OTHER })
    expect(fs.writeFile).not.toHaveBeenCalled()
  })
  it('Windows에서 폴더 만들기(create)가 ENOENT로 실패해도 상위 폴더가 있으면 차단으로 본다(제안 폴더가 아직 없을 때)', async () => {
    // 만들려던 C:\\docs\\thebooth는 없고 C:\\docs는 있다.
    const stat = vi.fn(async (path: string) => {
      if (path.endsWith('thebooth')) throw fsError('ENOENT')
      return { isDirectory: () => true } as Stats
    }) as unknown as ProbeFs['stat']
    const onFailure = vi.fn()
    const fs = fakeFs({ stat, mkdir: vi.fn(async () => { throw fsError('ENOENT') }) as unknown as ProbeFs['mkdir'] })
    await expect(probeFolder('C:/docs/thebooth', 'win32', { fs, create: true, onFailure })).resolves.toEqual({ ok: false, kind: 'write_blocked', message: WRITE_BLOCKED_WINDOWS })
    expect(onFailure).toHaveBeenCalledOnce()
    // 그 밖의 만들기 실패는 시험 파일 문구가 아니라 만들기 실패 문구
    const other = fakeFs({ mkdir: vi.fn(async () => { throw fsError('ENOSPC') }) as unknown as ProbeFs['mkdir'] })
    await expect(probeFolder('/docs/thebooth', 'darwin', { fs: other, create: true })).resolves.toEqual({ ok: false, kind: 'failed', message: FOLDER_CREATE_FAILED })
  })

  it('폴더가 없으면 missing, 시험 파일 쓰기의 그 밖의 오류는 failed', async () => {
    const missing = fakeFs({ stat: vi.fn(async () => { throw fsError('ENOENT') }) as unknown as ProbeFs['stat'] })
    await expect(probeFolder('/none', 'darwin', { fs: missing })).resolves.toEqual({ ok: false, kind: 'missing', message: FOLDER_MISSING })
    const full = fakeFs({ writeFile: vi.fn(async () => { throw fsError('ENOSPC') }) as unknown as ProbeFs['writeFile'] })
    await expect(probeFolder('/docs', 'darwin', { fs: full })).resolves.toEqual({ ok: false, kind: 'failed', message: FOLDER_WRITE_FAILED })
  })
  it('시험 파일 지우기가 실패하면 몇 번 다시 지워 보고, 끝내 안 돼도 쓰기는 됐으니 통과시키고 기록만 남긴다', async () => {
    const error = fsError('EBUSY')
    const onFailure = vi.fn()
    const busy = fakeFs({ unlink: vi.fn(async () => { throw error }) as unknown as ProbeFs['unlink'] })
    await expect(probeFolder('/docs', 'darwin', { fs: busy, onFailure })).resolves.toEqual({ ok: true })
    expect(busy.unlink).toHaveBeenCalledTimes(3)
    expect(vi.mocked(busy.unlink).mock.calls.every(([path]) => path === vi.mocked(busy.writeFile).mock.calls[0][0])).toBe(true)
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(error)
    // 잠깐 붙잡혔다 풀리면 기록도 남기지 않는다.
    const once = vi.fn<ProbeFs['unlink']>().mockRejectedValueOnce(error).mockResolvedValue(undefined)
    const transient = fakeFs({ unlink: once as unknown as ProbeFs['unlink'] })
    const quiet = vi.fn()
    await expect(probeFolder('/docs', 'darwin', { fs: transient, onFailure: quiet })).resolves.toEqual({ ok: true })
    expect(once).toHaveBeenCalledTimes(2)
    expect(quiet).not.toHaveBeenCalled()
  })
})
