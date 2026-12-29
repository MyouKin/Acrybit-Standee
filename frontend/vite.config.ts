import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { copyFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

export default defineConfig(({ mode }) => {
  const standalone = mode === 'standalone'
  const outDir = standalone ? 'dist-web' : 'dist'
  const input: Record<string, string> = { studio: resolve('studio.html') }
  if (!standalone) Object.assign(input, { home: resolve('index.html'), review: resolve('review.html') })
  return {
    base: './',
    plugins: [
      vue(),
      {
        name: 'local-vision-wasm',
        closeBundle() {
          // Both workers request MediaPipe's ES module loader.
          mkdirSync(resolve(outDir, 'wasm'), { recursive: true })
          for (const extension of ['js', 'wasm']) {
            const name = 'vision_wasm_module_internal.' + extension
            copyFileSync(
              resolve('node_modules/@mediapipe/tasks-vision/wasm', name),
              resolve(outDir, 'wasm', name),
            )
          }
        },
      },
    ],
    build: {
      target: 'es2022',
      outDir,
      sourcemap: false,
      rolldownOptions: { input },
    },
    worker: { format: 'es' },
  }
})
