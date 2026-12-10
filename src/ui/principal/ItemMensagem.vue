<script setup>
// Prévia compacta de uma mensagem (resultados da busca, lista de fixadas). Clicar leva até ela.
import { computed } from 'vue';
import { usarApp } from '../contexto.js';
import { irParaMensagem } from '../estado-ui.js';
import { hora, nomeNoGrupo } from '../util.js';
import Avatar from '../comum/Avatar.vue';
import TextoFormatado from '../comum/TextoFormatado.vue';

const props = defineProps({ m: { type: Object, required: true }, g: { type: Object, required: true }, mostrarCanal: Boolean });
const emit = defineEmits(['ir']);
const { app } = usarApp();
const nome = (pub) => nomeNoGrupo(props.g.estado, pub);
const canal = computed(() => props.g.estado.canais.get(props.m.canal)?.nome ?? props.m.canal);

function ir() {
  irParaMensagem(props.g.id, props.m.canal, props.m.id);
  emit('ir');
}
</script>

<template>
  <div class="group relative flex cursor-pointer gap-2.5 rounded-xl p-2 transition-colors hover:bg-hover-msg" role="button" tabindex="0" @click="ir" @keydown.enter="ir">
    <Avatar :pub="m.autor" :nome="nome(m.autor)" :grupo="g.id" tamanho="size-8 text-xs" />
    <div class="min-w-0 flex-1">
      <div class="flex items-baseline gap-2 text-sm">
        <strong class="truncate font-semibold">{{ nome(m.autor) }}</strong>
        <span class="flex-none text-xs text-texto-fraco">{{ hora(m.hlc) }}</span>
        <span v-if="mostrarCanal" class="flex min-w-0 items-center gap-0.5 text-xs text-texto-fraco">
          <span class="icon-[lucide--hash] flex-none"></span><span class="truncate">{{ canal }}</span>
        </span>
      </div>
      <div class="line-clamp-3 text-sm break-words whitespace-pre-wrap">
        <TextoFormatado v-if="m.texto" :texto="m.texto" :nome-de="nome" :eu="app.eu" />
        <span v-if="m.anexos.length" class="text-texto-fraco"> <span class="icon-[lucide--paperclip]"></span> {{ m.anexos.map((a) => a.nome).join(', ') }}</span>
      </div>
    </div>
    <slot />
  </div>
</template>
