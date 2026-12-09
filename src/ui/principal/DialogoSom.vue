<script setup>
// Cadastro de um efeito sonoro: arquivo ou gravação do microfone (até 5 s), nome, emoji e prévia.
import { onBeforeUnmount, ref } from 'vue';
import { usarApp } from '../contexto.js';
import { abrirSeletorEmoji } from '../estado-ui.js';
import { explicarErroMic } from '../util.js';
import { prepararSom, gravarSom } from '../../app/sons.js';
import { MAX_SOM_MS } from '../../core/estado.js';

const props = defineProps({ grupo: { type: String, required: true } });
const emit = defineEmits(['fechar']);
const { app } = usarApp();

const preparado = ref(null); // { blob, mime, duracao, cortado }
const nome = ref('');
const emoji = ref('');
const erro = ref('');
const ocupado = ref(false);
const gravando = ref(null); // controle de gravarSom()
const segundos = ref(0);
let relogio = null;
let previa = null; // Audio da prévia

async function usar(blob, nomeSugerido) {
  erro.value = '';
  ocupado.value = true;
  try {
    preparado.value = await prepararSom(blob);
    if (!nome.value && nomeSugerido) nome.value = nomeSugerido.slice(0, 32);
  } catch (err) {
    preparado.value = null;
    erro.value = err.message;
  } finally {
    ocupado.value = false;
  }
}

function escolherArquivo(ev) {
  const f = ev.target.files?.[0];
  ev.target.value = '';
  if (f) usar(f, f.name.replace(/\.[^.]+$/, ''));
}

async function alternarGravacao() {
  if (gravando.value) return pararGravacao();
  erro.value = '';
  try {
    gravando.value = await gravarSom({ deviceId: app.config.get('microfoneId') });
  } catch (err) {
    erro.value = err.name && err.name !== 'Error' ? explicarErroMic(err.name) : err.message;
    return;
  }
  segundos.value = 0;
  const inicio = Date.now();
  relogio = setInterval(() => (segundos.value = Math.min(MAX_SOM_MS, Date.now() - inicio) / 1000), 100);
  // Parou sozinho no limite de 5 s.
  gravando.value.terminou.then((blob) => gravando.value && terminarGravacao(blob));
}

// O resultado chega pelo `terminou` (o mesmo de quando para sozinho).
function pararGravacao() {
  gravando.value?.parar();
}

function terminarGravacao(blob) {
  clearInterval(relogio);
  gravando.value = null;
  if (blob?.size) usar(blob, 'Gravação');
}

function ouvir() {
  previa?.pause();
  if (!preparado.value) return;
  const url = URL.createObjectURL(preparado.value.blob);
  previa = new Audio(url);
  previa.onended = () => URL.revokeObjectURL(url);
  previa.play().catch(() => {});
}

function escolherEmoji(ev) {
  abrirSeletorEmoji(ev.currentTarget, (e) => (emoji.value = e));
}

async function salvar() {
  if (!preparado.value || ocupado.value) return;
  erro.value = '';
  ocupado.value = true;
  try {
    await app.adicionarSom(props.grupo, preparado.value, { nome: nome.value, emoji: emoji.value || null });
    emit('fechar');
  } catch (err) {
    erro.value = err.message;
  } finally {
    ocupado.value = false;
  }
}

onBeforeUnmount(() => {
  clearInterval(relogio);
  gravando.value?.cancelar();
  previa?.pause();
});
</script>

<template>
  <!-- Acima das gavetas e do chat (z-30/z-40), abaixo do seletor de emoji (z-50), que abre a partir daqui. -->
  <div class="fixed inset-0 z-[45] grid place-items-center bg-black/65" @keydown.esc.stop="emit('fechar')">
    <form class="flex w-[min(440px,92vw)] flex-col gap-4 rounded-lg bg-fundo-2 p-6 shadow-2xl" @submit.prevent="salvar">
      <h2 class="text-xl font-semibold">Adicionar efeito sonoro</h2>
      <p class="ajuda">Até {{ MAX_SOM_MS / 1000 }} s. Sons mais longos são cortados nos primeiros {{ MAX_SOM_MS / 1000 }} s. O volume é igualado ao tocar.</p>

      <div class="flex gap-2">
        <label class="btn btn-sec btn-md flex-1 cursor-pointer" :class="gravando && 'pointer-events-none opacity-40'">
          <span class="icon-[lucide--file-audio]"></span> Escolher arquivo
          <input type="file" accept="audio/*" class="hidden" @change="escolherArquivo" />
        </label>
        <button type="button" class="btn btn-md flex-1" :class="gravando ? 'btn-perigo' : 'btn-sec'" @click="alternarGravacao">
          <span :class="gravando ? 'icon-[lucide--square]' : 'icon-[lucide--mic]'"></span>
          {{ gravando ? `Parar (${segundos.toFixed(1)} s)` : 'Gravar' }}
        </button>
      </div>

      <div v-if="ocupado && !preparado" class="ajuda">Lendo o áudio…</div>
      <div v-if="preparado" class="flex items-center gap-2 rounded bg-fundo-1 px-3 py-2 text-sm">
        <button type="button" class="btn btn-xs" title="Ouvir" @click="ouvir"><span class="icon-[lucide--play]"></span></button>
        <span class="flex-1">{{ (preparado.duracao / 1000).toFixed(1) }} s · {{ Math.ceil(preparado.blob.size / 1024) }} KB</span>
        <span v-if="preparado.cortado" class="text-xs text-alerta">cortado em {{ MAX_SOM_MS / 1000 }} s</span>
      </div>

      <div class="flex gap-2">
        <button type="button" class="campo w-12 flex-none text-center text-lg" title="Escolher emoji" @click="escolherEmoji">
          <span v-if="emoji">{{ emoji }}</span>
          <span v-else class="icon-[lucide--smile-plus] text-texto-fraco"></span>
        </button>
        <input v-model="nome" class="campo flex-1" placeholder="Nome do som" maxlength="32" />
      </div>

      <p v-if="erro" class="text-sm text-perigo">{{ erro }}</p>

      <div class="flex justify-end gap-2">
        <button type="button" class="btn btn-md bg-transparent text-texto" @click="emit('fechar')">Cancelar</button>
        <button class="btn btn-md" :disabled="!preparado || !nome.trim() || ocupado || !!gravando">Adicionar</button>
      </div>
    </form>
  </div>
</template>
