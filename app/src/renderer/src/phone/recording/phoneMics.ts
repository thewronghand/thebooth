import { audioInputs, DEFAULT_MIC, type MicCatalog, type MicDevice } from '@/features/practice/mic/micInput'
import { recordings } from '@/phone/native'

// 외부 제약: 안드로이드 Chromium은 마이크를 기기 이름 대신 정해진 영어 이름으로 내놓는다. 이름 없는 기본 장치를 열면 블루투스 이어폰이 통화 음질로 바뀐다.
const PHONE = 'Speakerphone'
const EARPIECE = 'Headset earpiece'
const NAMES: Partial<Record<string, Omit<MicDevice, 'id'>>> = {
  'Wired headset': { label: '유선 이어폰 마이크' },
  'USB audio': { label: 'USB 마이크' },
  'Bluetooth headset': { label: '블루투스 이어폰 마이크', description: '이어폰 소리가 통화 음질로 떨어집니다.' }
}

async function inputOf(device: string): Promise<MediaDeviceInfo | undefined> {
  const wanted = device === DEFAULT_MIC ? PHONE : device
  return (await audioInputs()).find(({ label }) => label === wanted)
}

export function phoneMics(outputName: () => string, missedOutput: (outputLatency: number) => number): MicCatalog {
  return {
    list: async () => {
      await recordings.askMicrophone()
      const others = (await audioInputs()).map(({ label }) => label).filter((label) => label !== '' && label !== PHONE && label !== EARPIECE)
      return [{ id: DEFAULT_MIC, label: '폰 마이크' }, ...others.map((id) => ({ id, label: id, ...NAMES[id] }))]
    },
    constraint: async (device) => {
      const { granted } = await recordings.askMicrophone()
      if (!granted) throw new DOMException('', 'NotAllowedError')
      const found = await inputOf(device)
      if (!found) throw new DOMException('', device === DEFAULT_MIC ? 'NotFoundError' : 'OverconstrainedError')
      return { deviceId: { exact: found.deviceId } }
    },
    idOf: async ({ label }) => label === PHONE ? DEFAULT_MIC : label,
    chosenId: async (device) => device,
    latencyKey: (id) => `${id} → ${outputName()}`,
    followsVoice: true,
    measuresInput: true,
    missedOutput,
    refused: '마이크 사용이 허용되지 않았습니다. 폰 설정의 앱 정보에서 thebooth의 마이크 권한을 허용해 주세요.',
    missing: '폰 마이크를 찾지 못했습니다. 마이크 설정에서 쓸 마이크를 직접 골라 주세요.'
  }
}
