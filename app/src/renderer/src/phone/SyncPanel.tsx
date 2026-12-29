import { Button, Slider } from '@thewrong/ui'
import { IconAction } from '@/features/songs/IconAction'
import { clampSync, SYNC_LIMIT, SYNC_STEP } from './syncMemory'

interface Props { output: string; value: number; onChange: (value: number) => void; onClose: () => void }

const label = (value: number) => `${value > 0 ? '+' : ''}${value} ms`

export function SyncPanel({ output, value, onChange, onClose }: Props) {
  const change = (next: number) => onChange(clampSync(next))
  return <section role="dialog" aria-label="싱크" className="absolute inset-x-2 bottom-2 z-20 flex items-center gap-2 rounded-xl bg-brand-950/90 pl-4 text-sm portrait:flex-wrap portrait:py-2 portrait:pr-4">
    <span className="flex w-20 shrink-0 flex-col portrait:w-[calc(100%-7rem)]">
      <output aria-label="싱크 값" className="font-bold tabular-nums">{label(value)}</output>
      <span className="truncate text-brand-200">{output || '폰 스피커'}</span>
    </span>
    <Button type="button" variant="secondary" className="h-12 shrink-0 portrait:order-1" disabled={value <= -SYNC_LIMIT} onClick={() => change(value - SYNC_STEP)}>가사 빨리</Button>
    <Slider aria-label="가사 시점" className="h-12 min-w-0 flex-1 portrait:order-1" min={-SYNC_LIMIT} max={SYNC_LIMIT} step={SYNC_STEP} value={value} formatValue={label} onValueChange={change} />
    <Button type="button" variant="secondary" className="h-12 shrink-0 portrait:order-1" disabled={value >= SYNC_LIMIT} onClick={() => change(value + SYNC_STEP)}>가사 늦게</Button>
    <IconAction label="싱크 되돌리기" icon="reset" inverse touch disabled={value === 0} onClick={() => change(0)} />
    <IconAction label="닫기" icon="close" inverse touch onClick={onClose} />
  </section>
}
