import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@thewrong/ui/styles.css'
import '@/styles.css'
import { ToastProvider } from '@thewrong/ui'
import App from '@/App'
import { SidecarProvider } from '@/lib/sidecarContext'
import { RuntimeProvider } from '@/lib/runtimeContext'
import { ModelsProvider } from '@/lib/modelsContext'

const root = document.getElementById('root')
if (!root) throw new Error('화면을 표시할 수 없습니다.')
createRoot(root).render(<StrictMode><RuntimeProvider><SidecarProvider><ModelsProvider><ToastProvider><App /></ToastProvider></ModelsProvider></SidecarProvider></RuntimeProvider></StrictMode>)
