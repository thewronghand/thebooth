import { PRACTICE_FILE_MESSAGES, PracticeFileError, readPracticeFile, type PracticeFile, type PracticeFont } from '@/features/practice/file/practiceFile'
import { readFile, songs, type DownloadProblem, type ReceivedFile, type StoredSong } from './native'
import { bundledFonts, type BundledFont } from './bundled'

export interface Failure { name: string; reason: string }
export interface Added { title: string; replaced: boolean }

const COPY_FAILED = '폰에 복사하지 못했습니다. 저장 공간을 확인하고 다시 골라 주세요.'
const REJECTED = { other: PRACTICE_FILE_MESSAGES.other, large: '파일이 너무 큽니다. 폰용 연습 파일이 맞는지 확인해 주세요.' }
export const megabytes = (bytes: number): string => `${(bytes / 1e6).toFixed(1)}MB`
export const DOWNLOAD_FAILED = '폰에 받지 못했습니다. 저장 공간을 확인하고 다시 찍어 주세요.'
export const DOWNLOAD_PROBLEMS: Record<DownloadProblem, string> = {
  ...REJECTED,
  unreachable: 'PC에 연결하지 못했습니다. PC에 QR이 떠 있는지, 폰과 PC가 같은 Wi-Fi에 있는지 확인해 주세요. 게스트 Wi-Fi처럼 기기끼리의 통신을 막는 곳이거나, PC의 방화벽이나 VPN이 막았을 수도 있습니다.',
  expired: '이미 쓴 QR이거나 PC의 보내기 창이 닫혔습니다. PC에서 QR을 새로 띄워 찍어 주세요.',
  interrupted: '받는 중에 연결이 끊겼습니다. PC의 QR을 다시 찍어 주세요.',
  damaged: '받은 파일이 PC의 파일과 달라 버렸습니다. PC에서 QR을 다시 띄워 찍어 주세요.',
  newer: '더 새로운 버전의 thebooth에서 만든 QR입니다. 앱을 업데이트해 주세요.',
  foreign: 'thebooth가 만든 QR이 아닙니다.'
}
const SAVE_FAILED = '등록하지 못했습니다. 저장 공간을 확인하고 다시 골라 주세요.'

function checkFonts(needed: readonly PracticeFont[], bundled: readonly BundledFont[]): void {
  const known = new Set(bundled.map((font) => font.sha256))
  if (needed.some((font) => !known.has(font.sha256))) throw new PracticeFileError('newer')
}

export async function openPracticeFile(path: string): Promise<PracticeFile> {
  const file = await readPracticeFile(await readFile(path))
  checkFonts(file.fonts, await bundledFonts())
  return file
}

async function register({ name, token, path, problem }: ReceivedFile): Promise<Failure | Added> {
  if (problem) return { name, reason: REJECTED[problem] }
  if (!token || !path) return { name, reason: COPY_FAILED }
  try {
    const { projectId: id, title, artist, duration } = await openPracticeFile(path)
    const { replaced } = await songs.save({ token, song: { id, title, artist, duration } })
    return { title, replaced }
  } catch (error) {
    await songs.discard({ token }).catch(() => {})
    return { name, reason: error instanceof PracticeFileError ? PRACTICE_FILE_MESSAGES[error.problem] : SAVE_FAILED }
  }
}

export async function registerAll(files: readonly ReceivedFile[], onProgress: (done: number, total: number) => void): Promise<{ added: Added[]; failures: Failure[] }> {
  const added: Added[] = []
  const failures: Failure[] = []
  for (const [index, file] of files.entries()) {
    onProgress(index, files.length)
    const result = await register(file)
    if ('reason' in result) failures.push(result)
    else added.push(result)
  }
  return { added, failures }
}

export function addedMessage(added: readonly Added[]): string {
  const [{ title, replaced }] = added
  if (added.length === 1) return replaced ? `「${title}」 교체 완료\n이미 있던 곡을 새 파일로 바꿨습니다.` : `「${title}」 등록 완료`
  const count = added.filter((song) => song.replaced).length
  return `${added.length}곡 등록 완료${count ? `\n${count}곡은 이미 있어 새 파일로 바꿨습니다.` : ''}`
}

export async function listSongs(): Promise<StoredSong[]> {
  const { songs: stored } = await songs.list()
  return stored.sort((a, b) => a.title.localeCompare(b.title, 'ko') || a.id.localeCompare(b.id))
}
