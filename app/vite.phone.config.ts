import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// 외부 제약: Vite는 작은 글꼴을 data: 주소로 CSS에 넣는데, 폰 화면의 CSP(font-src 'self')가 그것을 막는다.
const fontStaysFile = (file: string): false | undefined => /\.woff2?$/.test(file) ? false : undefined

export default defineConfig({
  root: resolve('src/renderer/phone'),
  publicDir: resolve('build/phone'),
  resolve: { alias: { '@': resolve('src/renderer/src'), '@shared': resolve('src/shared') } },
  plugins: [react(), tailwindcss()],
  build: { outDir: resolve('dist/phone/web'), emptyOutDir: true, assetsInlineLimit: fontStaysFile, minify: false }
})
