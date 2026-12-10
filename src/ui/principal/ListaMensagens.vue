<script setup>
// Lista de mensagens do canal aberto.
// - Fica presa ao fim enquanto o usuário estiver lá embaixo.
// - Marca como lido o que está na tela (só com a janela visível e com foco, e rolada até o fim).
// - Ao abrir o canal, mostra a linha "NOVAS" antes da primeira mensagem não lida.
// - Rola até `alvoMensagem` (busca, fixadas, citações) e a faz piscar.
// - Cada Mensagem é um balão: dos outros à esquerda, as minhas à direita.
// - Canais grandes: desenha só as últimas JANELA mensagens e carrega mais ao chegar perto do topo
//   (mantendo a posição).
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
const JANELA = 80; // quantas mensagens desenhar de cada vez
const PERTO_DO_TOPO = 300; // px
const limite = ref(JANELA);

const todas = computed(() => props.g.estado.mensagens.get(nav.canal) ?? []);
const inicio = computed(() => Math.max(0, todas.value.length - limite.value));
const temMais = computed(() => inicio.value > 0);

const itens = computed(() => {
  const msgs = todas.value;
  let anterior = inicio.value > 0 ? msgs[inicio.value - 1] : null;
  // A linha "NOVAS" vai antes da primeira não lida do canal, mesmo que ela esteja antes da janela.
  let marcouNovas = !!lidaAoAbrir.value && msgs.slice(0, inicio.value).some((m) => ehNova(m));
  return msgs.slice(inicio.value).map((m) => {
    const citada = (m.respondeA && props.g.estado.msgPorId.get(m.respondeA)) || null;
    const novas = !marcouNovas && ehNova(m);
    if (novas) marcouNovas = true;
    // Uma resposta (ou a primeira nova) não fica "grudada" na anterior: mostra o cabeçalho.
    const agrupada =
      !!anterior && !citada && !novas && anterior.autor === m.autor && Number(m.hlc.slice(0, 13)) - Number(anterior.hlc.slice(0, 13)) < AGRUPAR_MS;
    anterior = m;
    return { m, citada, agrupada, novas };
  });
});

function ehNova(m) {
  return !!lidaAoAbrir.value && m.hlc > lidaAoAbrir.value && m.autor !== app.eu && !m.apagado;
}

/** Mostra mais mensagens antigas sem a tela pular (a mesma mensagem continua no mesmo lugar). */
async function carregarMais(quantas = JANELA) {
  const el = lista.value;
  if (!el || !temMais.value) return;
  const altura = el.scrollHeight;
  const topo = el.scrollTop;
  limite.value += quantas;
  await nextTick();
  el.scrollTop = topo + (el.scrollHeight - altura);
}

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
  if (noFim()) {
    marcarLido();
    // Voltou para o fim depois de ler muita coisa antiga: volta a desenhar pouco.
    if (limite.value > JANELA * 3) limite.value = JANELA;
  } else if (lista.value.scrollTop < PERTO_DO_TOPO) {
    carregarMais();
  }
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
    // Abre mostrando desde a primeira não lida (se não forem muitas).
    const msgs = todas.value;
    const primeira = msgs.findIndex((m) => ehNova(m));
    limite.value = primeira >= 0 ? Math.min(Math.max(JANELA, msgs.length - primeira + 10), JANELA * 6) : JANELA;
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
  if (!el) {
    // Está no canal, mas antes da janela desenhada: aumenta a janela até ela (e tenta de novo).
    const i = todas.value.findIndex((m) => m.id === id);
    if (i >= 0 && i < inicio.value) limite.value = todas.value.length - i + 20;
    return; // ainda não chegou (ou é de outro canal): tenta de novo quando a lista mudar
  }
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
  <div ref="lista" class="flex-1 overflow-y-auto pt-2 pb-4 [scrollbar-color:var(--color-linha)_transparent] [scrollbar-width:thin]" @scroll.passive="aoRolar">
    <div v-if="temMais" class="py-3 text-center">
      <button type="button" class="btn btn-sec btn-xs" @click="carregarMais()">Carregar mensagens anteriores ({{ inicio }})</button>
    </div>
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
