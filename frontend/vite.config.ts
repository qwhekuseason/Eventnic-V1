import { defineConfig } from 'vitest/config'
import { loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/setupTests.ts',
  },
  plugins: [react(), tailwindcss()],
  // Same-origin /api in development, like the Vercel rewrite in production, so the
  // session cookie is first-party.
  server: {
    proxy: {
      '/api': { target: loadEnv(mode, process.cwd(), '').DEV_API_PROXY || 'http://localhost:5000', changeOrigin: false },
    },
  },
  build: {
    // Optimize build output
    target: 'esnext',
    rollupOptions: {
      output: {
        // Split code into chunks for better caching
        // Only React itself and the router are shared by every page. Match exact package folders:
        // a loose `includes('react')` also swept in @react-google-maps, qrcode.react, Radix, etc.,
        // making every visitor download libraries that only one or two pages use.
        manualChunks: (id) => {
          if (!id.includes('node_modules')) return undefined;
          if (/[\\/]node_modules[\\/]framer-motion[\\/]/.test(id)) return 'framer-motion';
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'react-vendor';
          if (/[\\/]node_modules[\\/](react-router|react-router-dom)[\\/]/.test(id)) return 'router';
          return undefined;
        },
      },
    },
    // Increase chunk size warning threshold (some pages are large)
    chunkSizeWarningLimit: 1000,
    // Enable code splitting
    reportCompressedSize: false,
  },
  // Optimize dependencies
  optimizeDeps: {
    include: ['react', 'react-dom', 'react-router-dom', 'framer-motion'],
  },
}))
