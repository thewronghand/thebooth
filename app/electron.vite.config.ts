import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'

const shared = resolve('src/shared')

// React Fast Refresh injects its development preamble as an inline script.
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
    plugins: [developmentCsp(), react(), tailwindcss()]
  }
})
