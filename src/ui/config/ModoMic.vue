<script setup>
// Detecção de voz ou "apertar para falar", com a escolha da tecla.
import { onBeforeUnmount, ref } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { nomeTecla, teclaValida } from '../teclasVoz.js';
import { agir } from '../util.js';
import Bloco from '../comum/Bloco.vue';

const { app } = usarApp();
const cfg = doApp(() => ({ ptt: app.voz.modoPtt, tecla: nomeTecla(app.config.get('teclaPtt')) }));
const capturando = ref(false);

function capturar(ev) {
  ev.preventDefault();
  ev.stopPropagation();
  if (ev.code === 'Escape') return parar();
  if (!teclaValida(ev.code)) return;
  agir(() => app.config.definir({ teclaPtt: ev.code }));
  parar();
}
function parar() {
  capturando.value = false;
  window.removeEventListener('keydown', capturar, true);
}
function iniciar() {
  capturando.value = true;
  window.addEventListener('keydown', capturar, true);
}
onBeforeUnmount(parar);
</script>

<template>
  <Bloco titulo="Modo de entrada">
    <label class="flex cursor-pointer items-center gap-2 text-sm">
      <input type="radio" name="modoMic" :checked="!cfg.ptt" class="size-4 flex-none accent-destaque" @change="agir(() => app.voz.definirModoMic('voz'))" />
      <span>Detecção de voz</span>
    </label>
    <label class="flex cursor-pointer items-center gap-2 text-sm">
      <input type="radio" name="modoMic" :checked="cfg.ptt" class="size-4 flex-none accent-destaque" @change="agir(() => app.voz.definirModoMic('ptt'))" />
      <span>Apertar para falar</span>
    </label>
    <template v-if="cfg.ptt">
      <div class="flex items-center gap-3 text-sm">
        <span>Tecla:</span>
        <button type="button" class="btn btn-sec btn-md min-w-32" @click="capturando ? parar() : iniciar()">
          {{ capturando ? 'Aperte uma tecla…' : cfg.tecla }}
        </button>
      </div>
      <p class="ajuda">
        A tecla só funciona com o faladai em primeiro plano (o navegador não entrega teclas de outras janelas) e
        não conta enquanto você digita num campo de texto, a não ser que seja Shift, Ctrl, Alt ou F1–F12. No celular,
        segure o botão "Segure para falar" no painel de voz.
      </p>
    </template>
  </Bloco>
</template>
