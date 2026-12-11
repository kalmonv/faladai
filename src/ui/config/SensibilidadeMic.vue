<script setup>
// Sensibilidade do microfone com medidor ao vivo. Numa chamada, mede o microfone da chamada (já filtrado);
// fora dela, "Testar microfone" abre o microfone escolhido só para medir. Para sozinho ao sair da seção.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { emDb, picoRms, AMOSTRAS_MEDICAO, LIMIAR_FALA_EU_DB, LIMIAR_MIN_DB, LIMIAR_MAX_DB } from '../../app/voz.js';
import { agir } from '../util.js';
import Bloco from '../comum/Bloco.vue';

const PADRAO_MANUAL_DB = -45;

const { app } = usarApp();
const cfg = doApp(() => ({
  limiar: app.config.get('limiarMic'),
  ptt: app.config.get('modoMic') === 'ptt',
  naChamada: !!app.voz.microfone,
}));
const manual = computed(() => cfg.value.limiar != null);
const nivel = ref(LIMIAR_MIN_DB); // dB
const testando = ref(false);
let pararTeste = null;

// Medidor: um laço só, que lê a chamada (se houver) ou o teste.
let medirTeste = null;
let quadro = null;
onMounted(() => {
  const medir = () => {
    nivel.value = app.voz.nivelLocal() ?? medirTeste?.() ?? LIMIAR_MIN_DB;
    quadro = requestAnimationFrame(medir);
  };
  medir();
});

async function iniciarTeste() {
  try {
    const id = app.config.get('microfoneId');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: id ? { deviceId: { ideal: id } } : true });
    const ctx = new AudioContext();
    const analisador = ctx.createAnalyser();
    // Mede do mesmo jeito que a chamada, para a barra bater com o anel.
    analisador.fftSize = AMOSTRAS_MEDICAO;
    ctx.createMediaStreamSource(stream).connect(analisador);
    const buf = new Float32Array(AMOSTRAS_MEDICAO);
    medirTeste = () => emDb(picoRms(analisador, buf));
    pararTeste = () => {
      medirTeste = null;
      stream.getTracks().forEach((t) => t.stop());
      ctx.close().catch(() => {});
      testando.value = false;
      pararTeste = null;
    };
    testando.value = true;
  } catch (err) {
    alert(`Não foi possível abrir o microfone: ${err.message}`);
  }
}

onBeforeUnmount(() => {
  if (quadro != null) cancelAnimationFrame(quadro);
  pararTeste?.();
});

const pct = (db) => `${Math.round(((db - LIMIAR_MIN_DB) / (LIMIAR_MAX_DB - LIMIAR_MIN_DB)) * 100)}%`;
const limiar = computed({
  get: () => cfg.value.limiar ?? PADRAO_MANUAL_DB,
  set: (db) => agir(() => app.voz.definirLimiar(Number(db))),
});
// A marca: no manual, onde a transmissão abre; no automático, onde o meu anel verde acende.
const marca = computed(() => (manual.value ? limiar.value : LIMIAR_FALA_EU_DB));
const passou = computed(() => nivel.value > marca.value);
const escolherModo = (m) => agir(() => app.voz.definirLimiar(m ? limiar.value : null));
</script>

<template>
  <Bloco titulo="Sensibilidade do microfone">
    <label class="flex cursor-pointer items-center gap-2 text-sm">
      <input type="radio" name="sensibilidade" :checked="!manual" class="size-4 flex-none accent-destaque" @change="escolherModo(false)" />
      <span>Automática — transmite sempre e deixa a supressão de ruído cuidar do barulho</span>
    </label>
    <label class="flex cursor-pointer items-center gap-2 text-sm">
      <input type="radio" name="sensibilidade" :checked="manual" class="size-4 flex-none accent-destaque" @change="escolherModo(true)" />
      <span>Manual — só transmite quando o volume passa da marca</span>
    </label>

    <div class="relative mt-1">
      <div class="medidor h-3">
        <div class="h-full transition-[width] duration-75" :class="passou ? 'bg-sucesso' : 'bg-alerta'" :style="{ width: pct(nivel) }" />
      </div>
      <div class="absolute -top-1 -bottom-1 w-0.5 rounded-full" :class="manual ? 'bg-texto' : 'bg-texto-fraco'" :style="{ left: pct(marca) }" />
    </div>
    <label v-if="manual" class="block">
      <span class="flex justify-between text-xs text-texto-fraco"><span>Limiar</span><span>{{ limiar }} dB</span></span>
      <input v-model.number="limiar" type="range" :min="LIMIAR_MIN_DB" :max="LIMIAR_MAX_DB" step="1" class="w-full accent-destaque" />
    </label>
    <p class="ajuda">
      <template v-if="cfg.naChamada">Medindo o microfone da chamada (depois da supressão de ruído).</template>
      <template v-else>Fale algo: a barra deve se mexer. Fora de uma chamada o teste mede o microfone sem filtro.</template>
      <template v-if="manual"> Com a barra verde, você está transmitindo.</template>
      <template v-else> Passando da marca ({{ LIMIAR_FALA_EU_DB }} dB), seu anel fica verde na chamada.</template>
      <template v-if="cfg.ptt"> Com "apertar para falar", a sensibilidade não é usada.</template>
    </p>
    <button v-if="!cfg.naChamada" type="button" class="btn btn-md self-start" @click="testando ? pararTeste() : iniciarTeste()">
      {{ testando ? 'Parar teste' : 'Testar microfone' }}
    </button>
  </Bloco>
</template>
