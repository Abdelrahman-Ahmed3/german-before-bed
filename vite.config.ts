import { resolve } from 'node:path'
import { defineConfig } from 'vite'

export default defineConfig({
  define: { __TRACKER_BUILD__: JSON.stringify(Date.now().toString(36)) },
  build: {
    rolldownOptions: {
      input: { app: resolve(import.meta.dirname, 'index.html'), sw: resolve(import.meta.dirname, 'src/sw.ts') },
      output: {
        entryFileNames: chunk => chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js',
      },
    },
  },
})
