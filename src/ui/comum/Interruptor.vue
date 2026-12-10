<script setup>
// Chave liga/desliga. aoMudar(valor) pode ser assíncrona; se falhar, volta ao valor anterior e mostra o erro.
import { ref, watch } from 'vue';

const props = defineProps({
  ligado: Boolean,
  rotulo: { type: String, required: true },
  descricao: { type: String, default: null },
  aoMudar: { type: Function, required: true },
});

const valor = ref(props.ligado);
const ocupado = ref(false);
watch(() => props.ligado, (v) => (valor.value = v));

async function mudar(ev) {
  const v = ev.target.checked;
  valor.value = v;
  ocupado.value = true;
  try {
    await props.aoMudar(v);
  } catch (err) {
    valor.value = !v;
    ev.target.checked = !v;
    alert(err.message);
  } finally {
    ocupado.value = false;
  }
}
</script>

<template>
  <label class="flex w-full cursor-pointer items-center justify-between gap-4">
    <div>
      <div class="text-[15px]">{{ rotulo }}</div>
      <div v-if="descricao" class="ajuda">{{ descricao }}</div>
    </div>
    <input type="checkbox" class="peer sr-only" :checked="valor" :disabled="ocupado" @change="mudar" />
    <span
      class="relative h-6 w-10 flex-none rounded-full border border-borda bg-fundo-4 transition-colors peer-checked:border-transparent peer-checked:bg-destaque peer-checked:shadow-[0_0_12px_-3px_var(--destaque)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-destaque after:absolute after:top-[3px] after:left-[3px] after:size-[18px] after:rounded-full after:bg-white after:transition-transform after:content-[''] peer-checked:after:translate-x-4"
    />
  </label>
</template>
