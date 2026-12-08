import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

// Caminho onde o site é servido. Local: "/". No GitHub Pages o site fica em
// https://<usuario>.github.io/<repositorio>/, então o workflow passa BASE_PATH=/<repositorio>/.
const base = process.env.BASE_PATH || '/';

export default defineConfig({
  base,
  plugins: [
    vue(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      workbox: {
        // O RNNoise (.wasm + worklet, ~370 KB) não entra no precache: só é baixado por quem entra
        // em voz com a supressão avançada ligada, e aí fica em cache para as próximas vezes.
        globPatterns: ['**/*.{js,css,html,svg,webmanifest}'],
        globIgnores: ['**/workletProcessor-*.js'],
        runtimeCaching: [
          {
            urlPattern: /\/assets\/(rnnoise.*\.wasm|workletProcessor-.*\.js)$/,
            handler: 'CacheFirst',
            options: { cacheName: 'rnnoise', expiration: { maxEntries: 10 } },
          },
        ],
      },
      manifest: {
        name: 'faladai',
        short_name: 'faladai',
        description: 'Chat P2P sem servidor e sem conta',
        lang: 'pt-BR',
        theme_color: '#1e1f22',
        background_color: '#1e1f22',
        display: 'standalone',
        start_url: base,
        scope: base,
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
      },
    }),
  ],
});
