import { Radio } from '@thewrong/ui'
import { useId, useState, useSyncExternalStore } from 'react'
import { IconAction } from '@/features/songs/IconAction'
import { chooseLook, currentLook, subscribeLook, THEMES, type Mode, type Theme } from '@/features/theme/theme'
import { PhoneModal } from './PhoneModal'
import { useBackButton } from './useBackButton'

const MODES: Partial<Record<Theme, Mode>> = { default: 'light', terminal: 'dark', rpg: 'dark' }
const CHOICES = THEMES.flatMap(({ value, label }) => { const mode = MODES[value]; return mode ? [{ value, label, mode }] : [] })

export function ThemePicker() {
  const name = useId()
  const [open, setOpen] = useState(false)
  const shown = useSyncExternalStore(subscribeLook, currentLook).theme
  const close = () => setOpen(false)
  useBackButton(open, close)
  return <>
    <IconAction label="테마" icon="theme" inverse touch onClick={() => setOpen(true)} />
    <PhoneModal open={open} onClose={close} title="테마">
      <fieldset aria-label="테마" className="px-5 pb-5">
        <Radio.Group className="grid gap-2">{CHOICES.map(({ value, label, mode }) => <Radio.Item key={value} name={name} value={value} checked={shown === value} className="min-h-12 w-full" onChange={() => chooseLook({ theme: value, mode })}>{label}</Radio.Item>)}</Radio.Group>
      </fieldset>
    </PhoneModal>
  </>
}
