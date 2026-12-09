<script setup>
// Efeitos sonoros (soundboard): volume dos sons e se toco os sons dos outros.
import { usarApp, doApp } from '../contexto.js';
import { agir } from '../util.js';
import Bloco from '../comum/Bloco.vue';
import Interruptor from '../comum/Interruptor.vue';

const { app } = usarApp();
const v = app.voz;
const info = doApp(() => ({ volume: Math.round(v.volumeSons * 100), outros: v.sonsDosOutros }));
</script>

<template>
  <Bloco titulo="Efeitos sonoros">
    <Interruptor
      :ligado="info.outros"
      rotulo="Tocar os efeitos sonoros dos outros"
      descricao="Desligado, você não ouve os sons que os outros tocarem; os seus continuam indo para eles. Para uma pessoa só, clique no nome dela no canal de voz."
      :ao-mudar="(ligado) => v.definirSonsDosOutros(ligado)"
    />
    <label class="block">
      <span class="flex justify-between text-sm">
        <span>Volume dos efeitos sonoros</span><span class="text-texto-fraco">{{ info.volume }}%</span>
      </span>
      <input
        type="range"
        min="0"
        max="100"
        step="5"
        :value="info.volume"
        class="mt-1 w-full accent-destaque"
        @change="(ev) => agir(() => v.definirVolumeSons(Number(ev.target.value) / 100))"
      />
    </label>
    <p class="ajuda">Os sons ficam no painel de voz, no botão "Sons". Cada som tem até 5 s e o volume é igualado ao tocar.</p>
  </Bloco>
</template>
