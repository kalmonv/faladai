<script setup>
import { nextTick, ref, watch } from 'vue';
import { dialogo } from '../estado-ui.js';

const texto = ref('');
const campo = ref(null);

watch(dialogo, async (d) => {
  if (!d) return;
  texto.value = d.valor;
  await nextTick();
  campo.value?.focus();
  campo.value?.select();
});

function fechar(v) {
  const d = dialogo.value;
  dialogo.value = null;
  d?.resolve(v);
}

function enviar() {
  const v = texto.value.trim();
  if (v) fechar(v);
}

function aoEsc() {
  if (!dialogo.value?.obrigatorio) fechar(null);
}
</script>

<template>
  <div v-if="dialogo" class="fixed inset-0 z-40 grid place-items-center bg-black/65" @keydown.esc.stop="aoEsc">
    <form class="flex w-[min(440px,92vw)] flex-col gap-4 rounded-lg bg-fundo-2 p-6 shadow-2xl" @submit.prevent="enviar">
      <h2 class="text-xl font-semibold">{{ dialogo.titulo }}</h2>
      <input ref="campo" v-model="texto" class="campo py-2.5" :placeholder="dialogo.dica" maxlength="4000" />
      <div class="flex justify-end gap-2">
        <button v-if="!dialogo.obrigatorio" type="button" class="btn btn-md bg-transparent text-texto" @click="fechar(null)">Cancelar</button>
        <button class="btn btn-md">{{ dialogo.botao }}</button>
      </div>
    </form>
  </div>
</template>
