import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// base './' để chạy được trên GitHub Pages (https://<user>.github.io/med-reader/)
export default defineConfig({
  base: './',
  plugins: [react()],
})
