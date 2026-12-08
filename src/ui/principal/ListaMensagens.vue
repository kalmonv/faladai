<script setup>
// Lista de mensagens do canal aberto. Fica presa ao fim enquanto o usuário estiver lá embaixo.
import { computed, nextTick, onMounted, provide, ref, watch } from 'vue';
import { msgAtiva, nav } from '../estado-ui.js';
import Mensagem from './Mensagem.vue';

const props = defineProps({ g: { type: Object, required: true } });
const lista = ref(null);
const piscando = ref(null);

const AGRUPAR_MS = 5 * 60_000;
const itens = computed(() => {
  const msgs = props.g.estado.mensagens.get(nav.canal) ?? [];
  let anterior = null;
  return msgs.map((m) => {
    const citada = (m.respondeA && props.g.estado.msgPorId.get(m.respondeA)) || null;
    // Uma resposta não fica "grudada" na mensagem anterior: mostra a citação com cabeçalho.
    const agrupada =
      !!anterior && !citada && anterior.autor === m.autor && Number(m.hlc.slice(0, 13)) - Number(anterior.hlc.slice(0, 13)) < AGRUPAR_MS;
    anterior = m;
    return { m, citada, agrupada };
  });
});

const noFim = () => {
  const el = lista.value;
  return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 40;
};
const rolarParaFim = () => lista.value && (lista.value.scrollTop = lista.value.scrollHeight);

// Antes de redesenhar, lembra se estava no fim; depois, continua no fim.
watch(
  itens,
  (_, __, onCleanup) => {
    const estava = noFim();
    let cancelado = false;
    onCleanup(() => (cancelado = true));
    nextTick(() => !cancelado && estava && rolarParaFim());
  },
  { flush: 'pre' },
);
// Trocou de canal ou de grupo: vai para o fim.
watch(
  () => [props.g.id, nav.canal],
  () => {
    msgAtiva.value = null;
    nextTick(rolarParaFim);
  },
);
onMounted(rolarParaFim);

let timer = null;
async function irPara(id) {
  const el = lista.value?.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  piscando.value = null; // reinicia a animação se já estava piscando
  await nextTick();
  piscando.value = id;
  clearTimeout(timer);
  timer = setTimeout(() => (piscando.value = null), 1700);
}
provide('irParaMensagem', irPara);
</script>

<template>
  <div ref="lista" class="flex-1 overflow-y-auto py-4">
    <Mensagem
      v-for="it in itens"
      :key="it.m.id"
      :m="it.m"
      :citada="it.citada"
      :agrupada="it.agrupada"
      :g="g"
      :piscar="piscando === it.m.id"
    />
  </div>
</template>
