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
    class="popup absolute top-[56px] right-2 z-20 flex max-h-[70%] w-[min(440px,calc(100%-16px))] flex-col overflow-hidden p-0"
    @keydown.esc.stop="emit('fechar')"
  >
    <div class="flex items-center gap-2 border-b border-borda p-2">
      <div class="relative min-w-0 flex-1">
        <span class="icon-[lucide--search] pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-texto-fraco"></span>
        <input ref="campo" v-model="termo" type="search" class="campo w-full py-1.5 pl-8" placeholder="Buscar mensagens" maxlength="100" />
      </div>
      <button type="button" class="mini grid size-8 place-items-center rounded-lg hover:bg-hover-msg" title="Fechar" @click="emit('fechar')"><span class="icon-[lucide--x]"></span></button>
    </div>
    <p class="ajuda px-3 pt-2">{{ aviso }}</p>
    <div class="overflow-y-auto p-1">
      <ItemMensagem v-for="m in resultados" :key="m.id" :m="m" :g="g" mostrar-canal @ir="emit('fechar')" />
    </div>
  </div>
</template>
