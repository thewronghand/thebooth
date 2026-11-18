import { describe, expect, it } from 'vitest'
import { alignmentLogDir, alignmentLogPath, cacheRoot, dataRoot, deletedSongPath, electronDataPath, platformdirsEnv } from '@main/dataPaths'

describe('공유 사용자 데이터 경로', () => {
  it('macOS의 기본 경로와 platformdirs의 XDG 재정의를 따른다', () => {
    expect(dataRoot('darwin', { HOME: '/Users/kim' }, '/fallback')).toBe('/Users/kim/Library/Application Support/thebooth')
    expect(electronDataPath('darwin', { HOME: '/Users/kim' }, '/fallback')).toBe('/Users/kim/Library/Application Support/thebooth/electron')
    expect(dataRoot('darwin', { XDG_DATA_HOME: '/data' }, '/Users/kim')).toBe('/data/thebooth')
    expect(dataRoot('darwin', { XDG_DATA_HOME: 'relative', HOME: 'relative' }, '/Users/kim')).toBe('/Users/kim/Library/Application Support/thebooth')
    expect(cacheRoot('darwin', { HOME: '/Users/kim' }, '/fallback')).toBe('/Users/kim/Library/Caches/thebooth')
    expect(cacheRoot('darwin', { XDG_CACHE_HOME: '/custom-cache' }, '/Users/kim')).toBe('/custom-cache/thebooth')
    expect(cacheRoot('darwin', { XDG_CACHE_HOME: 'relative' }, '/Users/kim')).toBe('/Users/kim/Library/Caches/thebooth')
  })
  it('Windows에서 Roaming 대신 Local과 platformdirs 재정의를 사용한다', () => {
    const env = { LOCALAPPDATA: 'C:\\Users\\kim\\AppData\\Local', APPDATA: 'C:\\Users\\kim\\AppData\\Roaming' }
    expect(dataRoot('win32', env, 'C:\\Users\\kim')).toBe('C:\\Users\\kim\\AppData\\Local\\thebooth')
    expect(electronDataPath('win32', env, 'C:\\Users\\kim')).toBe('C:\\Users\\kim\\AppData\\Local\\thebooth\\electron')
    expect(dataRoot('win32', { ...env, WIN_PD_OVERRIDE_LOCAL_APPDATA: 'D:\\data' }, 'C:\\Users\\kim')).toBe('D:\\data\\thebooth')
    expect(dataRoot('win32', { ...env, WIN_PD_OVERRIDE_LOCAL_APPDATA: 'D:/data' }, 'C:\\Users\\kim')).toBe('D:\\data\\thebooth')
    expect(dataRoot('win32', { ...env, WIN_PD_OVERRIDE_LOCAL_APPDATA: '\\\\server\\share\\data' }, 'C:\\Users\\kim')).toBe('\\\\server\\share\\data\\thebooth')
    expect(dataRoot('win32', {}, 'C:\\Users\\kim')).toBe('C:\\Users\\kim\\AppData\\Local\\thebooth')
    expect(cacheRoot('win32', env, 'C:\\Users\\kim')).toBe('C:\\Users\\kim\\AppData\\Local\\thebooth\\Cache')
    expect(platformdirsEnv('win32', dataRoot('win32', env, 'C:\\Users\\kim'))).toEqual({ WIN_PD_OVERRIDE_LOCAL_APPDATA: 'C:\\Users\\kim\\AppData\\Local' })
    expect(platformdirsEnv('darwin', '/Users/kim/Library/Application Support/thebooth')).toEqual({})
  })
  it('곡 id만 허용하고 각 플랫폼의 삭제 보관함을 계산한다', () => {
    expect(deletedSongPath('darwin', { XDG_DATA_HOME: '/data' }, '/home', '20261113-abcdef')).toBe('/data/thebooth/songs/.deleted/20261113-abcdef')
    expect(deletedSongPath('win32', { LOCALAPPDATA: 'C:\\Users\\kim\\AppData\\Local' }, 'C:\\Users\\kim', '20261113-012abc')).toBe('C:\\Users\\kim\\AppData\\Local\\thebooth\\songs\\.deleted\\20261113-012abc')
    for (const id of ['../20261113-abcdef', '20261113-ABCDEF', '20261113-abcdef/../../x', '', 1, null]) {
      expect(() => deletedSongPath('darwin', {}, '/home', id)).toThrow()
    }
  })
  it('플랫폼 기록 폴더와 정렬 기록 파일 이름만 허용한다', () => {
    const env = { HOME: '/Users/kim' }
    const folder = alignmentLogDir('darwin', env, '/fallback')
    expect(folder).toBe('/Users/kim/Library/Logs/thebooth/align')
    expect(alignmentLogDir('darwin', { XDG_DATA_HOME: '/data' }, '/Users/kim')).toBe('/data/thebooth/Logs/align')
    expect(alignmentLogDir('win32', { LOCALAPPDATA: 'C:\\Users\\kim\\AppData\\Local' }, 'C:\\Users\\kim')).toBe('C:\\Users\\kim\\AppData\\Local\\thebooth\\Logs\\align')
    expect(alignmentLogPath('darwin', env, '/fallback', `${folder}/align-20261118-120000-20261113-abcdef-2.log`)).toContain('/align-20261118-120000-20261113-abcdef-2.log')
    for (const value of [`${folder}/other.log`, `${folder}/align-secret.log`, `/tmp/align-20261118-120000-cli.log`, `${folder}/../align-20261118-120000-cli.log`, null]) {
      expect(() => alignmentLogPath('darwin', env, '/fallback', value)).toThrow()
    }
  })
})
