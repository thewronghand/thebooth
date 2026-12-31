import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { UsageStats } from '@main/usageStats'
import type { UsageSharing } from '@shared/usageSharing'

let folder = ''
const settings = () => join(folder, 'usage-sharing.json')
const saved = async (): Promise<Record<string, unknown>> => JSON.parse(await readFile(settings(), 'utf8')) as Record<string, unknown>
beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), 'thebooth-usage-')) })
afterEach(async () => { await rm(folder, { recursive: true, force: true }) })

function launch(sendLaunch: ((userId: string) => void) | null = vi.fn(), settingsPath = settings()) {
  const states: UsageSharing[] = []
  return { usage: new UsageStats({ settingsPath, sendLaunch, onSharing: (state) => states.push(state) }), sendLaunch: sendLaunch as ReturnType<typeof vi.fn>, states }
}

it('답하기 전에는 번호를 만들지 않고 보내지 않으며, 다음에 켤 때 다시 묻는다', async () => {
  const { usage, sendLaunch } = launch()
  await usage.countLaunch()
  expect(await usage.sharing()).toEqual({ available: true, consent: null })
  expect(await usage.userId()).toBeNull()
  expect(sendLaunch).not.toHaveBeenCalled()
  await expect(readFile(settings())).rejects.toThrow()
})

it('동의하면 이번 실행부터 켤 때마다 같은 번호로 한 번씩만 보낸다', async () => {
  const first = launch()
  await first.usage.countLaunch()
  expect(await first.usage.setConsent(true)).toEqual({ available: true, consent: 'on' })
  await first.usage.setConsent(true); await first.usage.countLaunch()
  const id = await first.usage.userId()
  expect(id).toMatch(/^[0-9a-f-]{36}$/)
  expect(first.sendLaunch).toHaveBeenCalledExactlyOnceWith(id)
  expect(first.states).toEqual([{ available: true, consent: 'on' }])
  const second = launch()
  await second.usage.countLaunch()
  expect(second.sendLaunch).toHaveBeenCalledExactlyOnceWith(id)
})

it('거절하면 이후로도 보내지 않고, 동의했다가 끄면 번호를 지운다', async () => {
  const { usage, sendLaunch } = launch()
  await usage.setConsent(false)
  expect(sendLaunch).not.toHaveBeenCalled()
  await usage.setConsent(true); await usage.setConsent(false)
  expect(await usage.userId()).toBeNull()
  expect(await saved()).toEqual({ consent: 'off' })
  const next = launch()
  await next.usage.countLaunch()
  expect(next.sendLaunch).not.toHaveBeenCalled()
  expect(await next.usage.sharing()).toEqual({ available: true, consent: 'off' })
})

it('저장된 번호가 깨졌으면 보내지 않고 다시 묻는다', async () => {
  for (const user_id of [undefined, 3, '홍길동']) {
    await writeFile(settings(), JSON.stringify({ consent: 'on', user_id }))
    const { usage, sendLaunch } = launch()
    await usage.countLaunch()
    expect(sendLaunch).not.toHaveBeenCalled()
    expect((await usage.sharing()).consent).toBeNull()
  }
})

it('답을 저장하지 못하면 알리고 보내지 않는다', async () => {
  await writeFile(join(folder, '막힘'), '')
  const { usage, sendLaunch } = launch(vi.fn(), join(folder, '막힘', 'usage-sharing.json'))
  await expect(usage.setConsent(true)).rejects.toThrow()
  expect(sendLaunch).not.toHaveBeenCalled()
  expect((await usage.sharing()).consent).toBeNull()
})

it('보낼 곳이 없는 빌드에서는 묻지 않는다', async () => {
  expect(await launch(null).usage.sharing()).toEqual({ available: false, consent: null })
})
