<script setup>
// Mensagens fixadas do canal aberto. Admins podem desafixar daqui.
import { computed } from 'vue';
import { usarApp } from '../contexto.js';
import { ehAdmin, fixadas } from '../../core/estado.js';
import { agir } from '../util.js';
import ItemMensagem from './ItemMensagem.vue';

const props = defineProps({ g: { type: Object, required: true }, canal: { type: Object, required: true } });
const emit = defineEmits(['fechar']);
const { app } = usarApp();

const lista = computed(() => fixadas(props.g.estado, props.canal.id));
const souAdmin = computed(() => ehAdmin(props.g.estado, app.eu));
const desafixar = (m) => agir(() => app.fixarMensagem(props.g.id, m.id, false), 'Desafixar esta mensagem?');
</script>

<template>
  <div
    class="absolute top-[50px] right-2 z-20 flex max-h-[70%] w-[min(440px,calc(100%-16px))] flex-col overflow-hidden rounded-lg border border-fundo-0 bg-fundo-1 shadow-2xl"
    @keydown.esc.stop="emit('fechar')"
  >
    <div class="flex items-center gap-2 border-b border-fundo-0 px-3 py-2">
      <span class="icon-[lucide--pin]"></span>
      <span class="flex-1 font-semibold">Fixadas em #{{ canal.nome }}</span>
      <button type="button" class="mini p-1" title="Fechar" @click="emit('fechar')"><span class="icon-[lucide--x]"></span></button>
    </div>
    <p v-if="!lista.length" class="ajuda p-3">
      Nenhuma mensagem fixada neste canal.
      <template v-if="souAdmin">Use <span class="icon-[lucide--pin]"></span> nas ações de uma mensagem para fixar.</template>
    </p>
    <div class="overflow-y-auto p-1">
      <ItemMensagem v-for="m in lista" :key="m.id" :m="m" :g="g" @ir="emit('fechar')">
        <button
          v-if="souAdmin"
          type="button"
          class="mini absolute top-1 right-1 hidden rounded p-1 text-xs hover:bg-fundo-4 group-hover:block toque:block"
          title="Desafixar"
          @click.stop="desafixar(m)"
        >
          <span class="icon-[lucide--x]"></span>
        </button>
      </ItemMensagem>
    </div>
  </div>
</template>
