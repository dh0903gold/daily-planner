import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // Vercel에서는 기본 설정으로도 잘 동작합니다.
})
