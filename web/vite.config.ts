import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import path from 'path'

// 开发代理默认指向本地管理端 9112 端口。
// 如需临时换端口：VITE_ADMIN_PROXY=http://127.0.0.1:xxxx npm run dev
const ADMIN_PROXY = process.env.VITE_ADMIN_PROXY || 'http://127.0.0.1:9112'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: ADMIN_PROXY,
        changeOrigin: true,
      },
    },
  },
  build: {
    chunkSizeWarningLimit: 1800,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (id.includes('ant-design-vue') || id.includes('@ant-design') || id.includes('vc-')) {
            return 'antd'
          }
          if (id.includes('vue') || id.includes('axios')) {
            return 'vendor'
          }
        },
      },
    },
  },
})
