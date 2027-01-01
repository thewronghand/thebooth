import { useState, useSyncExternalStore } from 'react'
import { IconAction } from '@/features/songs/IconAction'
import { chooseLook, currentLook, subscribeLook, type Mode, type Theme } from '@/features/theme/theme'
import { ThemeGrid } from '@/features/theme/ThemeGrid'
import { PhoneModal } from './PhoneModal'
import { useBackButton } from './useBackButton'

const PHONE_MODES: Readonly<Record<Theme, Mode>> = { default: 'light', terminal: 'dark', rpg: 'dark', synth: 'dark', dither: 'dark', akira: 'dark', jelly: 'dark', riso: 'dark' }

export function ThemePicker() {
  const [open, setOpen] = useState(false)
  const shown = useSyncExternalStore(subscribeLook, currentLook).theme
  const close = () => setOpen(false)
  useBackButton(open, close)
  return <>
    <IconAction label="테마" icon="theme" inverse touch onClick={() => setOpen(true)} />
    <PhoneModal open={open} onClose={close} title="테마">
      <div className="mx-auto w-full max-w-[calc(129vh-90px)] px-5 pt-1 pb-5">
        <ThemeGrid value={shown} mode={PHONE_MODES} onPick={(theme) => chooseLook({ theme, mode: PHONE_MODES[theme] })} />
      </div>
    </PhoneModal>
  </>
}
