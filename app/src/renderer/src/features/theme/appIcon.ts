import type { AppIconTheme } from '@shared/dotIcon'
import { bridge } from '@/lib/bridge'
import { reportFailure } from '@shared/reportFailure'
import type { Look } from './theme'

const appIconTheme = ({ theme, mode }: Look): AppIconTheme => theme === 'default' ? 'default' : `${theme}-${mode}`

export function syncAppIcon(look: Look): void {
  bridge().setAppIcon(appIconTheme(look)).catch((error: unknown) => reportFailure('[app] 앱 아이콘을 바꾸지 못했습니다.', error))
}
