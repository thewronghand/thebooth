import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { readDevice, saveDevice } from '@main/deviceChoice'
import { RuntimeManager } from '@main/runtime'

let root: string
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'thebooth-device-')) })
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

it('고른 장치를 원자적으로 저장하고, 다시 읽어도 유지한다', async () => {
  const runtime = join(root, 'runtime')
  expect(readDevice(runtime)).toBe('auto')
  await saveDevice(runtime, 'cpu')
  expect(readDevice(runtime)).toBe('cpu')
  await saveDevice(runtime, 'auto')
  expect(readDevice(runtime)).toBe('auto')
  expect(await readdir(runtime)).toEqual(['device.json'])
})

it('읽지 못하거나 모르는 값이면 자동으로 본다', async () => {
  for (const text of ['{', 'null', '{"device":"npu"}']) {
    await writeFile(join(root, 'device.json'), text)
    expect(readDevice(root)).toBe('auto')
  }
  await rm(join(root, 'device.json')); await mkdir(join(root, 'device.json'))
  expect(readDevice(root)).toBe('auto')
})

it('재설치로 GPU를 고르면 저장된 CPU 선택을 풀고, CPU를 고르면 그대로 둔다', async () => {
  const manager = new RuntimeManager({ platform: 'darwin', data: root, cache: join(root, 'cache'), resources: root, uvPath: join(root, 'missing-uv'), env: process.env })
  await saveDevice(manager.paths.root, 'cpu')
  manager.chooseVariant('cpu'); await manager.start(true)
  expect(readDevice(manager.paths.root)).toBe('cpu')
  manager.chooseVariant('gpu'); await manager.start(true)
  expect(readDevice(manager.paths.root)).toBe('auto')
})
