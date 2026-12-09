<script setup>
// Busca nas mensagens de todos os canais de texto do grupo. Roda no aparelho: o histórico inteiro já está aqui.
import { computed, onMounted, ref } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import ItemMensagem from './ItemMensagem.vue';

const props = defineProps({ g: { type: Object, required: true } });
const emit = defineEmits(['fechar']);
const { app } = usarApp();
const termo = ref('');
const campo = ref(null);
const LIMITE = 50;

const resultados = doApp(() => (termo.value.trim().length >= 2 ? app.buscarMensagens(props.g.id, termo.value, LIMITE) : []));
const aviso = computed(() => {
  const t = termo.value.trim();
  if (t.length < 2) return 'Digite ao menos 2 letras. Busca no texto e no nome dos anexos de todos os canais.';
  if (!resultados.value.length) return 'Nada encontrado.';
  return resultados.value.length >= LIMITE ? `Mostrando os ${LIMITE} mais recentes.` : `${resultados.value.length} resultado(s).`;
});
onMounted(() => campo.value?.focus());
</script>

<template>
  <div
    class="absolute top-[50px] right-2 z-20 flex max-h-[70%] w-[min(440px,calc(100%-16px))] flex-col overflow-hidden rounded-lg border border-fundo-0 bg-fundo-1 shadow-2xl"
    @keydown.esc.stop="emit('fechar')"
  >
    <div class="flex items-center gap-2 border-b border-fundo-0 p-2">
      <input ref="campo" v-model="termo" type="search" class="campo min-w-0 flex-1 py-1.5" placeholder="Buscar mensagens" maxlength="100" />
      <button type="button" class="mini p-1" title="Fechar" @click="emit('fechar')"><span class="icon-[lucide--x]"></span></button>
    </div>
    <p class="ajuda px-3 pt-2">{{ aviso }}</p>
    <div class="overflow-y-auto p-1">
      <ItemMensagem v-for="m in resultados" :key="m.id" :m="m" :g="g" mostrar-canal @ir="emit('fechar')" />
    </div>
  </div>
</template>
