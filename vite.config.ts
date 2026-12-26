import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'icon-180.png'],
      manifest: {
        name: 'Astryx',
        short_name: 'Astryx',
        description: 'Every rupee, every bite, every diecast.',
        start_url: '/',
        display: 'standalone',
        background_color: '#0A0C18',
        theme_color: '#0A0C18',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        navigateFallbackDenylist: [/^\/api\//],
        importScripts: ['push-sw.js'],
        // A car photo is fetched once per phone and kept. A new photo has a new link, so it is fetched once too.
        runtimeCaching: [{
          urlPattern: ({ url }) => url.pathname.startsWith('/api/car-photo/'),
          handler: 'CacheFirst',
          options: { cacheName: 'car-photos', expiration: { maxEntries: 2000, maxAgeSeconds: 60 * 60 * 24 * 365 }, cacheableResponse: { statuses: [200] } },
        }],
      },
    }),
  ],
});
