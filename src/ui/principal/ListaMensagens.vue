<script setup>
// Lista de mensagens do canal aberto.
// - Fica presa ao fim enquanto o usuário estiver lá embaixo.
// - Marca como lido o que está na tela (só com a janela visível e com foco, e rolada até o fim).
// - Ao abrir o canal, mostra a linha "NOVAS" antes da primeira mensagem não lida.
// - Rola até `alvoMensagem` (busca, fixadas, citações) e a faz piscar.
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { usarApp } from '../contexto.js';
import { alvoMensagem, janela, msgAtiva, nav } from '../estado-ui.js';
import Mensagem from './Mensagem.vue';

const props = defineProps({ g: { type: Object, required: true } });
const { app } = usarApp();
const lista = ref(null);
const piscando = ref(null);
const lidaAoAbrir = ref(null); // hlc lido quando o canal foi aberto (fixo até trocar de canal)

const AGRUPAR_MS = 5 * 60_000;
const itens = computed(() => {
  const msgs = props.g.estado.mensagens.get(nav.canal) ?? [];
  let anterior = null;
  let marcouNovas = false;
  return msgs.map((m) => {
    const citada = (m.respondeA && props.g.estado.msgPorId.get(m.respondeA)) || null;
    const novas = !marcouNovas && !!lidaAoAbrir.value && m.hlc > lidaAoAbrir.value && m.autor !== app.eu && !m.apagado;
    if (novas) marcouNovas = true;
    // Uma resposta (ou a primeira nova) não fica "grudada" na anterior: mostra o cabeçalho.
    const agrupada =
      !!anterior && !citada && !novas && anterior.autor === m.autor && Number(m.hlc.slice(0, 13)) - Number(anterior.hlc.slice(0, 13)) < AGRUPAR_MS;
    anterior = m;
    return { m, citada, agrupada, novas };
  });
});

const noFim = () => {
  const el = lista.value;
  return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 40;
};
const rolarParaFim = () => lista.value && (lista.value.scrollTop = lista.value.scrollHeight);

function marcarLido() {
  if (!janela.visivel || !janela.foco || !noFim()) return;
  const msgs = props.g.estado.mensagens.get(nav.canal);
  const ultima = msgs?.at(-1);
  if (ultima) app.marcarLido(props.g.id, nav.canal, ultima.hlc);
}

function aoRolar() {
  if (noFim()) marcarLido();
}

// Antes de redesenhar, lembra se estava no fim; depois, continua no fim (e marca como lido).
watch(
  itens,
  (_, __, onCleanup) => {
    const estava = noFim();
    let cancelado = false;
    onCleanup(() => (cancelado = true));
    nextTick(() => {
      if (cancelado) return;
      if (estava && !alvoMensagem.value) rolarParaFim();
      marcarLido();
    });
  },
  { flush: 'pre' },
);

// Trocou de canal ou de grupo: guarda até onde estava lido, vai para o fim (ou para o alvo).
watch(
  () => [props.g.id, nav.canal],
  () => {
    msgAtiva.value = null;
    lidaAoAbrir.value = app.lidaDe(props.g.id, nav.canal);
    nextTick(() => {
      if (alvoMensagem.value) return irAoAlvo();
      rolarParaFim();
      marcarLido();
    });
  },
  { immediate: true },
);

// Voltou para o app (aba visível e com foco): marca o que chegou enquanto estava fora.
watch(() => janela.visivel && janela.foco, (olhando) => olhando && marcarLido());

let timer = null;
async function irAoAlvo() {
  const id = alvoMensagem.value;
  if (!id) return;
  const el = lista.value?.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (!el) return; // ainda não chegou (ou é de outro canal): tenta de novo quando a lista mudar
  alvoMensagem.value = null;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  piscando.value = null; // reinicia a animação se já estava piscando
  await nextTick();
  piscando.value = id;
  clearTimeout(timer);
  timer = setTimeout(() => (piscando.value = null), 1700);
}
watch([alvoMensagem, itens], () => nextTick(irAoAlvo));
onMounted(() => nextTick(irAoAlvo));
</script>

<template>
  <div ref="lista" class="flex-1 overflow-y-auto py-4" @scroll.passive="aoRolar">
    <Mensagem
      v-for="it in itens"
      :key="it.m.id"
      :m="it.m"
      :citada="it.citada"
      :agrupada="it.agrupada"
      :novas="it.novas"
      :g="g"
      :piscar="piscando === it.m.id"
    />
  </div>
</template>
