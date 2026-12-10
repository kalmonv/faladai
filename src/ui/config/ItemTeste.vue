<script setup>
// Linha de servidor (tracker ou ICE) com botão de teste e, se não for padrão, de remover.
import { ref } from 'vue';

const props = defineProps({ texto: { type: String, required: true }, padrao: Boolean, testar: { type: Function, required: true } });
const emit = defineEmits(['remover']);
const resultado = ref(null); // { estado: 'testando' | 'ok' | 'falha', texto }

async function rodar() {
  resultado.value = { estado: 'testando', texto: 'testando…' };
  try {
    const { ok, texto } = await props.testar();
    resultado.value = { estado: ok ? 'ok' : 'falha', texto };
  } catch (err) {
    resultado.value = { estado: 'falha', texto: `✕ ${err.message}` };
  }
}

const cor = { testando: 'text-texto-fraco', ok: 'text-sucesso', falha: 'text-erro-claro' };
</script>

<template>
  <div class="flex w-full flex-wrap items-center gap-2 rounded-xl border border-borda bg-fundo-0 px-3 py-2.5">
    <code class="reticencias w-full font-mono text-[13px] sm:w-auto sm:flex-1" :title="texto">{{ texto }}</code>
    <span v-if="padrao" class="rounded-md border border-borda bg-fundo-3 px-1.5 py-px text-[11px] text-texto-fraco">padrão</span>
    <span v-if="resultado" class="min-w-0 flex-1 text-xs sm:flex-none sm:whitespace-nowrap" :class="cor[resultado.estado]">{{ resultado.texto }}</span>
    <span v-else class="flex-1 sm:hidden" />
    <button type="button" class="btn btn-sec btn-xs" @click="rodar">Testar</button>
    <button v-if="!padrao" type="button" class="btn btn-sec btn-xs" title="Remover" @click="emit('remover')"><span class="icon-[lucide--x]"></span></button>
  </div>
</template>
