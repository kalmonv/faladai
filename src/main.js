import './ui/estilo.css';
import { createApp } from 'vue';
import { App } from './app/app.js';
import { proverApp } from './ui/contexto.js';
import { iniciarNotificacoes } from './ui/notificacoes.js';
import { iniciarTeclasVoz } from './ui/teclasVoz.js';
import Raiz from './ui/Raiz.vue';
import { iniciarTema } from './ui/tema.js';

iniciarTema();

// ?perfil=outro usa outra identidade/banco: útil para testar duas pessoas no mesmo navegador.
const perfil = new URLSearchParams(location.search).get('perfil') || 'principal';

const app = new App({ perfil });
await app.iniciar();
iniciarNotificacoes(app);
iniciarTeclasVoz(app);

// Evita que soltar um arquivo fora da área de mensagens faça o navegador abri-lo.
window.addEventListener('dragover', (ev) => ev.preventDefault());
window.addEventListener('drop', (ev) => ev.preventDefault());

const vue = createApp(Raiz);
proverApp(vue, app);
vue.mount('#app');

// Para depuração no console.
window.faladai = app;
