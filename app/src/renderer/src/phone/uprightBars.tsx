import type { ReactNode } from 'react'
import { keyButtons, leaveButton, micSettingsButton, seekRow, soundButtons, syncButton, transportButtons, type SingControls } from './singControls'

const PANEL = 'absolute inset-x-0 z-20 bg-brand-950/95 px-3'

export function uprightBars(controls: SingControls, { title, score, onTouch }: { title: string; score: ReactNode; onTouch: () => void }) {
  return <>
    <div role="group" aria-label="곡" className={`${PANEL} top-0 flex items-center gap-1 pt-[max(0.25rem,env(safe-area-inset-top))] pb-1`} onPointerDownCapture={onTouch}>
      {leaveButton(controls)}
      <p className="min-w-0 flex-1 truncate font-bold">{title}</p>
      {syncButton(controls)}{micSettingsButton(controls)}
    </div>
    <div role="group" aria-label="이동" className={`${PANEL} bottom-0 flex flex-col gap-2 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]`} onPointerDownCapture={onTouch}>
      {score && <p className="text-center text-sm">{score}</p>}
      <div className="flex min-h-12 items-center gap-3 text-sm tabular-nums">{seekRow(controls)}</div>
      <div className="flex items-center justify-between"><div className="flex gap-1">{soundButtons(controls)}</div>{keyButtons(controls, true)}</div>
      <div className="flex justify-center gap-6">{transportButtons(controls)}</div>
    </div>
  </>
}
