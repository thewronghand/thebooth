import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@thewrong/ui/styles.css'
import '@/styles.css'
import '@/terminal.css'
import { ToastProvider } from '@thewrong/ui'
import App from '@/App'
import { CrashBoundary } from '@/features/errors/CrashScreen'
import { ErrorBoundary } from '@/features/errors/ErrorBoundary'
import { ErrorSharingQuestion } from '@/features/errors/ErrorSharingQuestion'
import { captureErrors, reportCrash } from '@/lib/errorCapture'
import { SidecarProvider } from '@/lib/sidecarContext'
import { RuntimeProvider } from '@/lib/runtimeContext'
import { ModelsProvider } from '@/lib/modelsContext'
import { syncAppIcon } from '@/features/theme/appIcon'
import { applyTheme, readTheme } from '@/features/theme/theme'
import { UpdateBoundary, UpdateDialog } from '@/features/update/UpdateDialog'

const root = document.getElementById('root')
if (!root) throw new Error('화면을 표시할 수 없습니다.')
const theme = readTheme()
applyTheme(theme)
syncAppIcon(theme)
captureErrors(window)

createRoot(root, {
  onCaughtError: reportCrash,
  onUncaughtError: reportCrash
}).render(<StrictMode><CrashBoundary><ToastProvider><CrashBoundary><RuntimeProvider><SidecarProvider><ModelsProvider><App /><UpdateBoundary><UpdateDialog /></UpdateBoundary></ModelsProvider></SidecarProvider></RuntimeProvider></CrashBoundary><ErrorBoundary fallback={() => null}><ErrorSharingQuestion /></ErrorBoundary></ToastProvider></CrashBoundary></StrictMode>)
