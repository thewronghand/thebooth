import { isAppIconTheme, type AppIconTheme } from '@shared/dotIcon'
import { bridge } from '@/lib/bridge'
import { reportFailure } from '@shared/reportFailure'
import { lookName, type Look } from './theme'

function appIconTheme(look: Look): AppIconTheme {
  const name = lookName(look)
  return isAppIconTheme(name) ? name : 'default'
}

export function syncAppIcon(look: Look): void {
  bridge().setAppIcon(appIconTheme(look)).catch((error: unknown) => reportFailure('[app] 앱 아이콘을 바꾸지 못했습니다.', error))
}
