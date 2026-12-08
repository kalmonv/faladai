<script setup>
import { usarApp, doApp } from '../contexto.js';
import Bloco from '../comum/Bloco.vue';
import Interruptor from '../comum/Interruptor.vue';
import Dispositivos from './Dispositivos.vue';
import TesteMic from './TesteMic.vue';

const { app } = usarApp();
const v = app.voz;
const filtro = doApp(() => ({
  ligada: v.supressaoAvancada,
  status: !v.supressaoAvancada
    ? 'Usando a supressão de ruído do navegador.'
    : !v.microfone
      ? 'Será aplicada quando você entrar num canal de voz.'
      : v.filtroAtivo
        ? '✅ RNNoise ativo no seu microfone.'
        : `⚠ RNNoise indisponível (${v.erroFiltro ?? 'erro'}) — usando a do navegador.`,
}));
</script>

<template>
  <Bloco titulo="Supressão de ruído">
    <Interruptor
      :ligado="filtro.ligada"
      rotulo="Supressão de ruído avançada (RNNoise)"
      descricao="IA que roda no seu navegador e remove teclado, ventilador e barulho de fundo. Usa um pouco mais de CPU."
      :ao-mudar="(ligada) => v.definirSupressao(ligada)"
    />
    <p class="ajuda">{{ filtro.status }}</p>
  </Bloco>
  <Bloco titulo="Dispositivos">
    <Dispositivos />
  </Bloco>
  <TesteMic />
</template>
