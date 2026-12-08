import './style.css';
import { App } from './app/app.js';
import { montarUI } from './ui/ui.js';
import { pedirTexto } from './ui/dom.js';

// ?perfil=outro usa outra identidade/banco: útil para testar duas pessoas no mesmo navegador.
const perfil = new URLSearchParams(location.search).get('perfil') || 'principal';

const app = new App({ perfil });
await app.iniciar();

if (!app.nome) {
  const nome = await pedirTexto('Como quer ser chamado?', { dica: 'Seu apelido', botao: 'Começar', obrigatorio: true });
  await app.definirNome(nome);
}

const ui = montarUI(document.getElementById('app'), app);

async function tratarConvite() {
  const m = /#convite=(.+)$/.exec(location.hash);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    ui.selecionar(await app.entrarPorConvite(m[1]));
  } catch (err) {
    alert(err.message);
  }
}
window.addEventListener('hashchange', tratarConvite);
tratarConvite();

// Para depuração no console.
window.faladai = app;
