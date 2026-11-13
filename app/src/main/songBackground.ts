import { lstat, readFile, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const BACKGROUND_FILES = new Set(['background.jpg', 'background.jpeg', 'background.png', 'background.webp'])
const PREVIEW_WIDTH = 320
const PREVIEW_HEIGHT = 180
const MAX_PREVIEW_BYTES = 256 * 1024

interface PreviewImage {
  isEmpty(): boolean
  getSize(): { width: number; height: number }
  resize(options: { width: number; height: number; quality: 'good' }): PreviewImage
  toPNG(): Buffer
}

export async function songBackground(root: string, id: unknown, createImage: (data: Buffer) => PreviewImage): Promise<string | null> {
  if (typeof id !== 'string' || !/^[0-9]{8}-[0-9a-f]{6}$/.test(id)) throw new Error('곡 id가 올바르지 않습니다.')
  const parent = join(root, 'songs')
  const folder = join(parent, id)
  const [folderInfo, parentInfo, actualFolder, actualParent] = await Promise.all([
    lstat(folder), lstat(parent), realpath(folder), realpath(parent)
  ])
  if (!folderInfo.isDirectory() || folderInfo.isSymbolicLink() || !parentInfo.isDirectory() || parentInfo.isSymbolicLink() || dirname(actualFolder) !== actualParent) throw new Error('곡 폴더가 올바르지 않습니다.')
  const metadataPath = join(folder, 'song.json')
  const metadataInfo = await lstat(metadataPath)
  if (!metadataInfo.isFile() || metadataInfo.isSymbolicLink()) throw new Error('곡 정보를 읽을 수 없습니다.')
  const metadata: unknown = JSON.parse(await readFile(metadataPath, 'utf8'))
  if (typeof metadata !== 'object' || metadata === null || !('background' in metadata) || metadata.background === null) return null
  const background: unknown = metadata.background
  if (typeof background !== 'object' || background === null || !('filename' in background) || typeof background.filename !== 'string' || !BACKGROUND_FILES.has(background.filename)) throw new Error('배경 정보가 올바르지 않습니다.')
  const path = join(folder, background.filename)
  const imageInfo = await lstat(path)
  if (!imageInfo.isFile() || imageInfo.isSymbolicLink() || dirname(await realpath(path)) !== actualFolder) throw new Error('배경 이미지를 읽을 수 없습니다.')
  const image = createImage(await readFile(path))
  const { width, height } = image.getSize()
  if (image.isEmpty() || width <= 0 || height <= 0) throw new Error('배경 미리보기를 만들 수 없습니다.')
  const factor = Math.min(PREVIEW_WIDTH / width, PREVIEW_HEIGHT / height, 1)
  const png = image.resize({ width: Math.max(1, Math.floor(width * factor)), height: Math.max(1, Math.floor(height * factor)), quality: 'good' }).toPNG()
  if (png.length > MAX_PREVIEW_BYTES) throw new Error('배경 미리보기가 너무 큽니다.')
  return `data:image/png;base64,${png.toString('base64')}`
}
