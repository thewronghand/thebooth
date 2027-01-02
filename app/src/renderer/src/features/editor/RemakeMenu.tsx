import { Button, Menu, type MenuEntry } from '@thewrong/ui'
import { useState } from 'react'
import type { RemakeTarget } from './editorProps'

interface Props {
  label: string
  hasLyrics: boolean
  disabled: boolean
  onSelect: (target: RemakeTarget) => void
}

export function RemakeMenu({ label, hasLyrics, disabled, onSelect }: Props) {
  const [opened, setOpened] = useState(false)
  if (opened && disabled) setOpened(false)
  const items: MenuEntry[] = [
    { label: '보컬 분리', description: hasLyrics ? '가사도 다시 맞춰요. 직접 고친 타이밍과 음정은 남아요.' : '직접 고친 음정은 남아요.', onSelect: () => onSelect('sound') },
    { label: '가사 정렬', description: hasLyrics ? '내용을 바꾼 줄은 고친 타이밍이 사라져요.' : '가사를 넣고 맞춰요.', onSelect: () => onSelect('lyrics') }
  ]
  return <Menu trigger={<Button size="small" variant="secondary" appearance="outlined" disabled={disabled}>{label}</Button>} items={items} open={opened && !disabled} onOpenChange={setOpened} />
}
