import { ToastProvider } from '@thewrong/ui'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@thewrong/ui/styles.css'
import '@/phone/phone.css'
import '@/terminal.css'
import { applyTheme, readTheme } from '@/features/theme/theme'
import { PhoneApp } from '@/phone/PhoneApp'
import { listenBackButton } from '@/phone/useBackButton'

const root = document.getElementById('root')
if (!root) throw new Error('화면을 표시할 수 없습니다.')
applyTheme(readTheme())
listenBackButton()
createRoot(root).render(<StrictMode><ToastProvider><PhoneApp /></ToastProvider></StrictMode>)
