import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const phone = vi.hoisted(() => ({ granted: true, asked: 0 }))
vi.mock('@/phone/native', () => ({ recordings: { askMicrophone: async () => { phone.asked += 1; return { granted: phone.granted } } } }))
import { DEFAULT_MIC, micFailure } from '@/features/practice/mic/micInput'
import { phoneMics } from '@/phone/recording/phoneMics'

let inputs: { kind: string; label: string; deviceId: string }[]
const input = (label: string, deviceId: string) => ({ kind: 'audioinput', label, deviceId })
let output = ''
const mics = phoneMics(() => output, () => 0)

beforeEach(() => {
  Object.assign(phone, { granted: true, asked: 0 }); output = ''
  inputs = [input('', 'default'), input('Speakerphone', 'a'), input('Headset earpiece', 'b'), input('Bluetooth headset', 'c')]
  vi.stubGlobal('navigator', { mediaDevices: { enumerateDevices: async () => inputs } })
})
afterEach(() => { vi.unstubAllGlobals() })

it('권한을 먼저 받고 기본 마이크를 폰 마이크의 장치 번호로 연다', async () => {
  expect(await mics.constraint(DEFAULT_MIC)).toEqual({ deviceId: { exact: 'a' } })
  expect(phone.asked).toBe(1)
})
it('장치 이름을 볼 수 없으면 기본 장치를 열지 않고 실패한다', async () => {
  inputs = [input('', 'default')]
  const reason: unknown = await mics.constraint(DEFAULT_MIC).catch((failure: unknown) => failure)
  expect(reason).toMatchObject({ name: 'NotFoundError' }); expect(micFailure(reason, mics)).toBe('폰 마이크를 찾지 못했습니다. 마이크 설정에서 쓸 마이크를 직접 골라 주세요.')
})
it('권한을 거절하면 장치를 열지 않는다', async () => {
  phone.granted = false
  await expect(mics.constraint(DEFAULT_MIC)).rejects.toMatchObject({ name: 'NotAllowedError' })
})
it('한국어 이름으로 보이고 블루투스 마이크에는 음질이 떨어진다고 적는다', async () => {
  expect(await mics.list()).toEqual([{ id: DEFAULT_MIC, label: '폰 마이크' }, { id: 'Bluetooth headset', label: '블루투스 이어폰 마이크', description: '이어폰 소리가 통화 음질로 떨어집니다.' }])
})
it('고른 마이크의 번호가 그 마이크로 연 트랙의 번호와 같다', async () => {
  for (const [chosen, label] of [[DEFAULT_MIC, 'Speakerphone'], ['Bluetooth headset', 'Bluetooth headset']]) expect(await mics.chosenId(chosen)).toBe(await mics.idOf({ label } as MediaStreamTrack))
})
it('시간차는 소리 나는 기기마다 따로 기억한다', () => {
  const speaker = mics.latencyKey(DEFAULT_MIC)
  output = '이어폰'
  expect(mics.latencyKey(DEFAULT_MIC)).not.toBe(speaker)
})
