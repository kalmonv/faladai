// Ponte entre o App (classe comum, com eventos) e o Vue.
//
// O App NÃO vira objeto reativo: o estado de cada grupo é reconstruído inteiro a cada mudança,
// com Maps grandes. Em vez disso, um contador (`tick`) sobe a cada evento 'mudou' e os componentes
// derivam o que precisam do App em `computed`s que leem esse contador.

import { computed, inject, markRaw, shallowRef } from 'vue';

const CHAVE = Symbol('faladai');

export function proverApp(vueApp, app) {
  const tick = shallowRef(0);
  app.addEventListener('mudou', () => tick.value++);
  // Quem está falando muda muitas vezes por segundo: fica num sinal à parte, para não redesenhar tudo.
  const falando = shallowRef(new Set());
  app.voz.addEventListener('falando', () => (falando.value = new Set(app.voz.falando)));
  vueApp.provide(CHAVE, { app: markRaw(app), tick, falando });
}

/** { app, tick, falando } */
export function usarApp() {
  return inject(CHAVE);
}

/** computed recalculado a cada mudança do App. */
export function doApp(fn) {
  const { tick } = usarApp();
  return computed(() => (tick.value, fn()));
}
