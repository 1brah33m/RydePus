import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig, loadEnv } from 'vite'
import path from 'node:path'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Same-origin by default: an empty VITE_API_BASE_URL means the bundle calls
  // the relative path /api/v1, which Django serves itself in production.
  // Only validate the value when one is actually provided (split origins,
  // e.g. LAN testing on a phone). `npm run dev` works with no configuration:
  // /api is proxied to the local Django server below.
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const apiBase = env.VITE_API_BASE_URL?.trim() ?? ''

  if (apiBase.startsWith('http://') && mode !== 'development') {
    throw new Error(
      `VITE_API_BASE_URL is http:// (${apiBase}). ` +
        'An HTTPS page cannot call an HTTP API -- browsers block it as mixed content. Use https://.',
    )
  }

  return {
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'prompt',
        injectRegister: false,
        includeAssets: ['pwa/icon-192.png'],
        manifest: {
          name: 'Rydepus - Campus Shuttle & Rides',
          short_name: 'Rydepus',
          description: 'Uber-inspired campus transportation and ride-sharing for students and drivers.',
          theme_color: '#000000',
          background_color: '#DBEAFE',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          orientation: 'portrait',
          icons: [
            {
              src: 'pwa/icon-192.png',
              sizes: '192x192',
              type: 'image/png',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//],
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            {
              urlPattern: ({ url }) => url.pathname.startsWith('/pwa/'),
              handler: 'CacheFirst',
              options: {
                cacheName: 'rydepus-icons',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
              },
            },
          ],
        },
        devOptions: {
          // Keep the service worker out of `npm run dev` so edits always render
          // immediately. The PWA (prompt-based updates) only engages in builds.
          enabled: false,
        },
      }),
    ],
    server: {
      host: true,
      // Same-origin dev: the bundle calls relative /api/v1, forwarded here.
      proxy: {
        '/api': {
          target: 'http://127.0.0.1:8000',
          changeOrigin: true,
        },
      },
    },
  }
})