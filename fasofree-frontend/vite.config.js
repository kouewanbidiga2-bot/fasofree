/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * 📱 PWA Koliwa Coursier — application terrain du livreur.
 *
 * Séparée de l'app client : elle ne contient que les écrans du livreur
 * (connexion, missions, détail mission, gains, compte). Le worker donne
 * la priorité au réseau et garde la version installée pour le hors-ligne.
 */
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Koliwa Pro',
        short_name: 'Koliwa Pro',
        description: 'Courses, navigation et gains du livreur Koliwa Pro.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#f3f4f5',
        theme_color: '#f3f4f5',
        orientation: 'portrait',
        lang: 'fr',
        categories: ['business', 'navigation'],
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,woff,woff2}'],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: {
    port: 5273,
    strictPort: true,
    host: '127.0.0.1',
  },
});
