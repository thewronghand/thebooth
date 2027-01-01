import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, type CSSOptions } from 'vite'

// 외부 제약: Vite는 작은 글꼴을 data: 주소로 CSS에 넣는데, 폰 화면의 CSP(font-src 'self')가 그것을 막는다.
const fontStaysFile = (file: string): false | undefined => /\.woff2?$/.test(file) ? false : undefined

type AcceptedPlugin = NonNullable<Exclude<CSSOptions['postcss'], string | undefined>['plugins']>[number]

const TOKEN_THEMES = ['synth', 'dither', 'akira', 'jelly', 'riso'].map((theme) => `[data-theme="${theme}"] *`).join(', ')

// 외부 제약: 터치한 웹뷰는 손을 뗀 뒤에도 다음 터치까지 그 요소를 :hover로 두고, 터치 폰인데 hover 매체를 지원한다고 알리는 기기도 있다. ::-webkit-scrollbar-thumb 뒤에는 :not(:where())를 붙일 수 없다.
const noHoverInTokenThemes: AcceptedPlugin = {
  postcssPlugin: 'no-hover-in-token-themes',
  Rule(rule) {
    rule.selector = rule.selector.replace(/(?<!\\|scrollbar-thumb(?::[\w-]+)*):hover\b(?!:not\(:where\()/g, `:hover:not(:where(${TOKEN_THEMES}))`)
  }
}

export default defineConfig({
  root: resolve('src/renderer/phone'),
  publicDir: resolve('build/phone'),
  resolve: { alias: { '@': resolve('src/renderer/src'), '@shared': resolve('src/shared') } },
  plugins: [react(), tailwindcss()],
  css: { postcss: { plugins: [noHoverInTokenThemes] } },
  build: { outDir: resolve('dist/phone/web'), emptyOutDir: true, assetsInlineLimit: fontStaysFile, minify: false }
})
