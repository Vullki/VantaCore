import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      // Two pages: the app, and the standalone Session Stripper served at /strip.
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        strip: fileURLToPath(new URL('./strip.html', import.meta.url)),
      },
    },
  },
})
