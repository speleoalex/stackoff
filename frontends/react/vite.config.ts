import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Relative base: the app is served under /fe/react/ and routes with the hash, so no absolute paths.
export default defineConfig({
  plugins: [react()],
  base: './',
  build: { outDir: '../../dist/www/fe/react', emptyOutDir: true },
})
