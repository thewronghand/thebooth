import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'

const shared = resolve('src/shared')

// 외부 제약: Vite는 작은 글꼴을 data: 주소로 CSS에 넣는데, 앱의 CSP(font-src 'self')가 그것을 막는다.
const fontStaysFile = (file: string): false | undefined => /\.woff2?$/.test(file) ? false : undefined

// 외부 제약: React Fast Refresh는 개발용 preamble을 인라인 스크립트로 넣는다.
function developmentCsp(): Plugin {
  return {
    name: 'development-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      return html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
        .replace('connect-src http://127.0.0.1:*', "connect-src 'self' http://127.0.0.1:*")
    }
  }
}

export default defineConfig({
  main: {
    resolve: { alias: { '@main': resolve('src/main'), '@shared': shared } }
  },
  preload: {
    resolve: { alias: { '@shared': shared } },
    build: { rollupOptions: { output: { format: 'cjs', entryFileNames: 'index.cjs' } } }
  },
  renderer: {
    resolve: { alias: { '@': resolve('src/renderer/src'), '@shared': shared } },
    server: { host: '127.0.0.1' },
    build: { assetsInlineLimit: fontStaysFile },
    plugins: [developmentCsp(), react(), tailwindcss()]
  }
})
