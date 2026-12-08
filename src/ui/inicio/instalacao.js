// Instalação como app (PWA). O navegador só a oferece pelo evento beforeinstallprompt,
// que pode chegar logo ao carregar a página: por isso o ouvinte fica no carregamento do módulo.

import { shallowRef } from 'vue';

let pedido = null;
export const instalavel = shallowRef(false);

globalThis.addEventListener?.('beforeinstallprompt', (ev) => {
  ev.preventDefault();
  pedido = ev;
  instalavel.value = true;
});

export async function instalar() {
  if (!pedido) return;
  pedido.prompt();
  await pedido.userChoice.catch(() => null);
  pedido = null;
  instalavel.value = false;
}
