import { Button, Menu, Tooltip, type MenuEntry } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import { useId, useState } from 'react'
import { AlignHorizontalDistributeCenter, CircleQuestionMark, Download, ExternalLink, Focus, FoldVertical, FolderOpen, Magnet, Maximize, Merge, MicVocal, Minimize, Music2, QrCode, Redo2, Repeat1, RotateCw, Scissors, SkipBack, Timer, Undo2, UnfoldHorizontal, Volume2, VolumeX, WandSparkles } from '@/components/icons'

const ICONS = { check: 'check', copy: 'copy', trash: 'trash', close: 'x', export: Download, plus: 'plus', reinstall: RotateCw, link: ExternalLink, help: CircleQuestionMark, settings: 'settings', menu: 'menu', rebuild: 'wrench', save: 'save', reset: 'rotate-ccw', undo: Undo2, redo: Redo2, back: 'arrow-left', open: FolderOpen, play: 'play', stop: 'square', pause: 'pause', repeat: Repeat1, zoomIn: 'zoom-in', zoomOut: 'zoom-out', fitBlock: Focus, fitSong: UnfoldHorizontal, distribute: AlignHorizontalDistributeCenter, snap: Magnet, transpose: 'arrow-up-down', sound: Volume2, muted: VolumeX, fullscreen: Maximize, exitFullscreen: Minimize, minus: 'minus', guide: Music2, vocals: MicVocal, mic: 'mic', restart: SkipBack, info: 'info', sync: Timer, qr: QrCode, share: 'share', split: Scissors, merge: Merge, automatic: WandSparkles, flatten: FoldVertical, theme: 'paintbrush' } as const

const INVERSE = 'text-white hover:bg-white/15 active:bg-white/25 focus-visible:ring-white'
const INVERSE_PRESSED = 'bg-brand-600 text-white disabled:bg-brand-600 hover:bg-brand-500 active:bg-brand-700 focus-visible:ring-white'
const INVERSE_PRIMARY = 'bg-white text-brand-900 disabled:bg-white hover:bg-brand-100 active:bg-brand-200 focus-visible:ring-white'
const LARGE = 'size-11 rounded-full p-0'
const TOUCH = 'size-12 rounded-full p-0'
const TOUCH_LABEL = 'h-12 shrink-0 rounded-full px-4'

interface Look {
  label: string
  ariaLabel?: string
  icon: keyof typeof ICONS
  danger?: boolean
  primary?: boolean
  quiet?: boolean
  inverse?: boolean
  compact?: boolean
  dense?: boolean
  large?: boolean
  touch?: boolean
  pressed?: boolean
  filled?: boolean
  showLabel?: boolean
  disabled?: boolean
  reason?: string | null
  description?: string
  keyshortcuts?: string
  stopRowPropagation?: boolean
}
type Props = Look & ({ onClick: () => void; menu?: undefined } | { menu: readonly MenuEntry[]; onClick?: undefined })

export function IconAction({ label, ariaLabel, icon, danger = false, primary = false, quiet = false, inverse = false, compact = false, dense = false, large = false, touch = false, pressed, filled = false, showLabel = false, disabled, reason, description, keyshortcuts, stopRowPropagation = false, onClick, menu }: Props) {
  const describedBy = useId()
  const [opened, setOpened] = useState(false)
  if (opened && disabled) setOpened(false)
  const Drawing = ICONS[icon]
  const size = touch && !showLabel ? 24 : large ? 20 : 16
  const detail = reason ?? description
  const tip = detail ? <span className="flex flex-col gap-0.5"><span className="font-semibold">{label}</span><span>{detail}</span></span> : showLabel || touch ? null : label
  const explained = Boolean(disabled && reason)
  const described = !explained && Boolean(description)
  const name = ariaLabel ?? label
  const tone = inverse ? primary ? INVERSE_PRIMARY : pressed ? INVERSE_PRESSED : INVERSE : dense ? 'h-6 px-1' : ''
  const className = ['disabled:pointer-events-none', showLabel ? '' : 'icon-only', tone, large ? LARGE : '', touch ? showLabel ? TOUCH_LABEL : TOUCH : ''].filter(Boolean).join(' ')
  const button = <Button type="button" size={compact || dense ? 'mini' : 'small'} variant={danger ? 'danger' : primary ? 'primary' : 'secondary'} appearance={compact || dense || quiet || inverse ? 'transparent' : primary || pressed || filled ? 'filled' : 'outlined'} disabled={disabled} aria-label={explained ? undefined : name} aria-hidden={explained ? true : undefined} aria-describedby={described ? describedBy : undefined} aria-pressed={pressed} aria-keyshortcuts={keyshortcuts} className={className} onClick={onClick}>{typeof Drawing === 'string' ? <Icon name={Drawing} size={size} aria-hidden="true" /> : <Drawing size={size} aria-hidden="true" />}{showLabel && label}</Button>
  return <><Tooltip content={opened ? null : tip}><span className="inline-flex" tabIndex={explained ? 0 : undefined} role={explained ? 'button' : undefined} aria-label={explained ? name : undefined} aria-disabled={explained ? true : undefined} aria-pressed={explained ? pressed : undefined} aria-describedby={explained ? describedBy : undefined} onClick={stopRowPropagation ? (event) => event.stopPropagation() : undefined} onKeyDown={stopRowPropagation ? (event) => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation() } : undefined}>{menu ? <Menu trigger={button} items={menu} open={opened && !disabled} onOpenChange={setOpened} /> : button}</span></Tooltip>{(explained || described) && <span id={describedBy} hidden>{explained ? reason : description}</span>}</>
}
