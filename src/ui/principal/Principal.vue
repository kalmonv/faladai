<script setup>
// Layout responsivo no estilo Discord:
// - desktop (≥1024px): grupos | canais | mensagens | membros;
// - tablet (≥768px): grupos | canais | mensagens, membros numa gaveta à direita;
// - celular: só as mensagens; grupos+canais e membros em gavetas (botão no cabeçalho ou deslizar o dedo).
import { computed, watch, watchEffect } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { nav, paineis, tela, fecharPaineis } from '../estado-ui.js';
import { canaisVisiveis } from '../../core/estado.js';
import ColunaGrupos from './ColunaGrupos.vue';
import ColunaCanais from './ColunaCanais.vue';
import Chat from './Chat.vue';
import ColunaMembros from './ColunaMembros.vue';

const { app } = usarApp();
const g = doApp(() => (nav.grupo ? app.grupo(nav.grupo) : null));
const primeiroGrupo = doApp(() => app.listaGrupos()[0]?.id ?? null);
const temMembros = computed(() => !!g.value?.estado.pronto && g.value.meuStatus === 'aceito');

// Mantém a navegação válida: abre o primeiro grupo, esquece grupos que saíram
// e troca canais apagados (ou ainda não escolhidos) pelo primeiro canal de texto.
watchEffect(() => {
  const grupo = g.value;
  if (!grupo) {
    if (nav.grupo !== primeiroGrupo.value) {
      nav.grupo = primeiroGrupo.value;
      nav.canal = null;
    }
    return;
  }
  const atual = grupo.estado.canais.get(nav.canal);
  if (!atual || atual.apagado || atual.tipo !== 'texto') {
    nav.canal = canaisVisiveis(grupo.estado, 'texto')[0]?.id ?? null;
  }
});

// Trocou de grupo: a gaveta de membros (do grupo anterior) fecha.
watch(() => nav.grupo, () => (paineis.direito = false));
// A tela cresceu: o que era gaveta virou coluna fixa.
watch(() => tela.md, (md) => md && (paineis.esquerdo = false));
watch(() => tela.lg, (lg) => lg && (paineis.direito = false));
// Sem permissão para ver membros: fecha a gaveta.
watch(temMembros, (tem) => !tem && (paineis.direito = false));

// Gavetas fechadas ficam fora da tela: `inert` tira elas do Tab e dos leitores de tela.
const esquerdoInerte = computed(() => !tela.md && !paineis.esquerdo);
const direitoInerte = computed(() => !tela.lg && !paineis.direito);
const comFundo = computed(() => (paineis.esquerdo && !tela.md) || (paineis.direito && !tela.lg));

// Deslizar o dedo na horizontal abre e fecha as gavetas.
let inicio = null;
function aoTocar(ev) {
  const t = ev.touches[0];
  // Não atrapalha quem está rolando algo na horizontal (vídeos, campos de texto).
  inicio = ev.touches.length === 1 && !ev.target.closest('input, textarea, video, [data-sem-gesto]') ? { x: t.clientX, y: t.clientY } : null;
}
function aoSoltar(ev) {
  if (!inicio || tela.lg) return;
  const t = ev.changedTouches[0];
  const dx = t.clientX - inicio.x;
  const dy = t.clientY - inicio.y;
  inicio = null;
  if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 2) return;
  if (dx > 0) {
    // → fecha a gaveta de membros, ou abre a de canais
    if (paineis.direito) paineis.direito = false;
    else if (!tela.md) paineis.esquerdo = true;
  } else if (paineis.esquerdo) paineis.esquerdo = false;
  else if (temMembros.value) paineis.direito = true;
}
</script>

<template>
  <div class="relative flex h-full overflow-hidden" @touchstart.passive="aoTocar" @touchend.passive="aoSoltar">
    <!-- grupos + canais: coluna fixa a partir do md, gaveta no celular -->
    <div
      class="fixed inset-y-0 left-0 z-30 flex w-[312px] max-w-[85vw] flex-none shadow-2xl transition-transform duration-200 md:static md:z-auto md:max-w-none md:translate-x-0 md:shadow-none"
      :class="paineis.esquerdo ? 'translate-x-0' : '-translate-x-full'"
      :inert="esquerdoInerte"
    >
      <ColunaGrupos class="w-[72px] flex-none" />
      <ColunaCanais :g="g" class="min-w-0 flex-1" />
    </div>

    <Chat :g="g" :tem-membros="temMembros" class="min-w-0 flex-1" />

    <!-- membros: coluna fixa a partir do lg, gaveta abaixo disso -->
    <ColunaMembros
      :g="g"
      class="fixed inset-y-0 right-0 z-30 w-60 max-w-[85vw] flex-none shadow-2xl transition-transform duration-200 lg:static lg:z-auto lg:translate-x-0 lg:shadow-none"
      :class="paineis.direito ? 'translate-x-0' : 'translate-x-full'"
      :inert="direitoInerte"
    />

    <div v-if="comFundo" class="fixed inset-0 z-20 bg-black/50" @click="fecharPaineis" />
  </div>
</template>
