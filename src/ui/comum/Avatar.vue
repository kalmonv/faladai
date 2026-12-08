<script setup>
// Círculo com as iniciais, na cor da chave. Com `falante`, ganha um anel verde enquanto a pessoa fala.
import { computed } from 'vue';
import { usarApp } from '../contexto.js';
import { corDe, iniciais } from '../util.js';

const props = defineProps({
  pub: { type: String, default: '?' },
  nome: { type: String, default: null },
  tamanho: { type: String, default: 'size-10 text-sm' },
  falante: { type: String, default: null }, // chave de voz ('eu' ou peerId)
  semAnel: Boolean,
});

const { app, tick, falando } = usarApp();
const fala = computed(() => !!props.falante && (tick.value, !!app.voz.atual) && falando.value.has(props.falante));
</script>

<template>
  <div
    class="grid flex-none place-items-center rounded-full font-semibold text-white transition-shadow"
    :class="[tamanho, fala && !semAnel && 'shadow-[0_0_0_2px_var(--color-fundo-1),0_0_0_4px_var(--color-sucesso)]']"
    :style="{ background: corDe(pub) }"
  >
    {{ iniciais(nome) }}
  </div>
</template>
