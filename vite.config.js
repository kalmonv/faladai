import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// Caminho onde o site é servido. Local: "/". No GitHub Pages o site fica em
// https://<usuario>.github.io/<repositorio>/, então o workflow passa BASE_PATH=/<repositorio>/.
const base = process.env.BASE_PATH || '/';

export default defineConfig({
  base,
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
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
