import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { cpSync } from 'node:fs'
import { resolve } from 'node:path'

export default defineConfig({
  plugins: [
    vue(),
    {
      name: 'local-vision-wasm',
      closeBundle() {
        cpSync(resolve('node_modules/@mediapipe/tasks-vision/wasm'), resolve('dist/wasm'), {
          recursive: true,
        })
      },
    },
  ],
  build: {
    target: 'es2022',
    sourcemap: false,
    rolldownOptions: { input: { home: resolve('index.html'), review: resolve('review.html') } },
  },
  worker: { format: 'es' },
})
