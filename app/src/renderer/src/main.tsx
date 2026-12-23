import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@thewrong/ui/styles.css'
import '@/styles.css'
import '@/terminal.css'
import { ToastProvider } from '@thewrong/ui'
import App from '@/App'
import { syncWindowLayout } from '@/lib/projectFile'
import { SidecarProvider } from '@/lib/sidecarContext'
import { RuntimeProvider } from '@/lib/runtimeContext'
import { ModelsProvider } from '@/lib/modelsContext'
import { syncAppIcon } from '@/features/theme/appIcon'
import { applyTheme, readTheme } from '@/features/theme/theme'
import { UpdateDialog } from '@/features/update/UpdateDialog'

const root = document.getElementById('root')
if (!root) throw new Error('화면을 표시할 수 없습니다.')
const theme = readTheme()
applyTheme(theme)
syncAppIcon(theme)
createRoot(root, {
  onUncaughtError: (error) => {
    console.error('[app] 화면을 그리지 못했습니다.', error)
    void syncWindowLayout('setup').catch(() => {})
  }
}).render(<StrictMode><RuntimeProvider><SidecarProvider><ModelsProvider><ToastProvider><App /><UpdateDialog /></ToastProvider></ModelsProvider></SidecarProvider></RuntimeProvider></StrictMode>)
