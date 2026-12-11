import { IconAction } from '@/features/songs/IconAction'
import type { LaneName, useMixer } from './useMixer'

export const LANES = [{ name: 'vocals', label: '보컬' }, { name: 'mr', label: 'MR' }, { name: 'original', label: '원곡' }] as const

export interface LaneMutes { muted: Record<LaneName, boolean>; reasons: Record<LaneName, string | null>; onToggle: (name: LaneName) => void }

export function laneMutes(mixer: ReturnType<typeof useMixer>['mixer']): LaneMutes {
  const { controls } = mixer
  const blocked = mixer.load !== 'ready' ? '믹서가 준비되면 쓸 수 있습니다.' : mixer.preview !== 'idle' ? '미리 듣는 중에는 바꿀 수 없습니다.' : null
  return {
    muted: { vocals: !controls.vocals.enabled, mr: !controls.mr.enabled, original: !controls.original.enabled },
    reasons: { vocals: blocked, mr: blocked, original: blocked ?? (mixer.originalLoading ? '원곡을 불러오는 중입니다.' : null) },
    onToggle: mixer.toggleMute
  }
}

export function LaneHeads({ muted, reasons, onToggle }: LaneMutes) {
  return <div className="flex shrink-0 flex-col text-xs">
    {LANES.map(({ name, label }) => <div key={name} className="flex h-6 items-center justify-between gap-1">
      <span className="font-semibold">{label}</span>
      <IconAction dense label={`${label} 음소거`} icon={muted[name] ? 'muted' : 'sound'} pressed={muted[name]} disabled={reasons[name] !== null} reason={reasons[name]} onClick={() => onToggle(name)} />
    </div>)}
  </div>
}
