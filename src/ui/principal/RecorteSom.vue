<script setup>
// Faixa para escolher o trecho de um som (v-model = { inicio, fim } em segundos, até 5 s):
// arraste as alças para mudar início/fim, o trecho para movê-lo, ou clique fora dele para levá-lo até ali.
// Pelo teclado: setas nas alças (Shift = passos de 1 s).
import { ref } from 'vue';
import { ajustarTrecho } from '../../app/sons.js';

const props = defineProps({
  picos: { type: Array, required: true }, // alturas 0..1 das barras da forma de onda
  duracao: { type: Number, required: true }, // s
  modelValue: { type: Object, required: true }, // { inicio, fim }
  cursor: { type: Number, default: null }, // posição tocando agora (s), ou null
});
const emit = defineEmits(['update:modelValue']);

const faixa = ref(null);
let arraste = null; // { parte, t0, trecho0 }

const pct = (t) => `${(t / props.duracao) * 100}%`;

function tempoEm(ev) {
  const r = faixa.value.getBoundingClientRect();
  return (Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) || 0) * props.duracao;
}

function comecar(ev, parte) {
  if (ev.button > 0) return;
  ev.preventDefault();
  faixa.value.setPointerCapture?.(ev.pointerId);
  const t = tempoEm(ev);
  let trecho = props.modelValue;
  if (parte === 'fora') {
    // Clique fora do trecho: o trecho passa a começar ali (e dá para continuar arrastando).
    trecho = ajustarTrecho({ inicio: t, fim: t + (trecho.fim - trecho.inicio) }, props.duracao, 'mover');
    emit('update:modelValue', trecho);
    parte = 'mover';
  }
  arraste = { parte, t0: t, trecho0: trecho };
}

function mover(ev) {
  if (!arraste) return;
  const d = tempoEm(ev) - arraste.t0;
  const { inicio, fim } = arraste.trecho0;
  const novo =
    arraste.parte === 'inicio' ? { inicio: inicio + d, fim } : arraste.parte === 'fim' ? { inicio, fim: fim + d } : { inicio: inicio + d, fim: fim + d };
  emit('update:modelValue', ajustarTrecho(novo, props.duracao, arraste.parte));
}

const soltar = () => (arraste = null);

function tecla(ev, parte) {
  const passo = ev.shiftKey ? 1 : 0.1;
  const d = ev.key === 'ArrowLeft' || ev.key === 'ArrowDown' ? -passo : ev.key === 'ArrowRight' || ev.key === 'ArrowUp' ? passo : 0;
  if (!d) return;
  ev.preventDefault();
  const { inicio, fim } = props.modelValue;
  emit('update:modelValue', ajustarTrecho(parte === 'inicio' ? { inicio: inicio + d, fim } : { inicio, fim: fim + d }, props.duracao, parte));
}
</script>

<template>
  <div class="flex flex-col gap-1">
    <div
      ref="faixa"
      class="relative h-20 cursor-pointer touch-none overflow-hidden rounded-xl border border-borda bg-fundo-0 select-none"
      @pointerdown="comecar($event, 'fora')"
      @pointermove="mover"
      @pointerup="soltar"
      @pointercancel="soltar"
    >
      <div class="pointer-events-none absolute inset-0 flex items-center gap-px px-0.5">
        <div v-for="(p, i) in picos" :key="i" class="flex-1 rounded-sm bg-texto-fraco" :style="{ height: `${Math.max(3, p * 100)}%` }" />
      </div>
      <!-- Fora do trecho fica escurecido. -->
      <div class="pointer-events-none absolute inset-y-0 left-0 bg-[color-mix(in_oklab,var(--f0)_72%,transparent)]" :style="{ width: pct(modelValue.inicio) }" />
      <div class="pointer-events-none absolute inset-y-0 right-0 bg-[color-mix(in_oklab,var(--f0)_72%,transparent)]" :style="{ left: pct(modelValue.fim) }" />
      <div
        class="absolute inset-y-0 cursor-grab border-y-2 border-destaque bg-destaque/10 active:cursor-grabbing"
        :style="{ left: pct(modelValue.inicio), width: pct(modelValue.fim - modelValue.inicio) }"
        title="Arraste para mover o trecho"
        @pointerdown.stop="comecar($event, 'mover')"
      />
      <div
        v-if="cursor != null"
        class="pointer-events-none absolute inset-y-0 w-0.5 bg-texto"
        :style="{ left: pct(cursor) }"
      />
      <div
        v-for="parte in ['inicio', 'fim']"
        :key="parte"
        role="slider"
        tabindex="0"
        :aria-label="parte === 'inicio' ? 'Início do trecho' : 'Fim do trecho'"
        :aria-valuemin="0"
        :aria-valuemax="Number(duracao.toFixed(1))"
        :aria-valuenow="Number(modelValue[parte].toFixed(1))"
        class="absolute inset-y-0 -ml-1.5 w-3 cursor-ew-resize rounded-md bg-destaque shadow-[0_0_10px_-2px_var(--destaque)] outline-none focus-visible:ring-2 focus-visible:ring-texto"
        :style="{ left: pct(modelValue[parte]) }"
        @pointerdown.stop="comecar($event, parte)"
        @keydown="tecla($event, parte)"
      >
        <span class="absolute inset-y-6 left-1/2 w-px -translate-x-1/2 bg-white/70" />
      </div>
    </div>
    <div class="flex justify-between text-xs text-texto-fraco">
      <span>{{ modelValue.inicio.toFixed(1) }} s</span>
      <span class="font-semibold text-texto">trecho de {{ (modelValue.fim - modelValue.inicio).toFixed(1) }} s</span>
      <span>{{ modelValue.fim.toFixed(1) }} s</span>
    </div>
  </div>
</template>
