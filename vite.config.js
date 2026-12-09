import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

// Caminho onde o site é servido. Local: "/". No GitHub Pages o site fica em
// https://<usuario>.github.io/<repositorio>/, então o workflow passa BASE_PATH=/<repositorio>/.
const base = process.env.BASE_PATH || '/';

export default defineConfig({
  base,
  // O denoise-voice-clarity acha o .wasm e o worklet por new URL(..., import.meta.url): se o Vite
  // pré-empacotar o pacote no dev, esses caminhos relativos deixam de existir.
  optimizeDeps: { exclude: ['denoise-voice-clarity'] },
  plugins: [
    vue(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      workbox: {
        // Os filtros de ruído não entram no precache: só são baixados por quem entra em voz com a
        // supressão avançada ligada (e só o motor escolhido), e aí ficam em cache para as próximas vezes.
        //   RNNoise: .wasm + worklet, ~370 KB.  DeepFilterNet3: .wasm com o modelo, ~18 MB (~10 MB gzip).
        globPatterns: ['**/*.{js,css,html,svg,webmanifest}'],
        globIgnores: ['**/workletProcessor-*.js', '**/voiceClarity.worklet-*.js', '**/denoise_voice_core*'],
        runtimeCaching: [
          {
            urlPattern: /\/assets\/(rnnoise.*\.wasm|workletProcessor-.*\.js)$/,
            handler: 'CacheFirst',
            options: { cacheName: 'rnnoise', expiration: { maxEntries: 10 } },
          },
          {
            urlPattern: /\/assets\/(denoise_voice_core.*\.wasm|voiceClarity\.worklet-.*\.js)$/,
            handler: 'CacheFirst',
            // maxEntries pequeno: a cada versão nova do pacote o .wasm antigo (18 MB) sai do cache.
            options: { cacheName: 'deepfilternet', expiration: { maxEntries: 4 } },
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
