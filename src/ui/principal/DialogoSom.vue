<script setup>
// Cadastro de um efeito sonoro: arquivo ou gravação do microfone, escolha do trecho (até 5 s) na forma de
// onda, prévia do trecho, nome e emoji.
import { onBeforeUnmount, ref } from 'vue';
import { usarApp } from '../contexto.js';
import { abrirSeletorEmoji } from '../estado-ui.js';
import { explicarErroMic } from '../util.js';
import { lerSom, recortarSom, trechoInicial, gravarSom } from '../../app/sons.js';
import { MAX_SOM_MS } from '../../core/estado.js';
import RecorteSom from './RecorteSom.vue';

const props = defineProps({ grupo: { type: String, required: true } });
const emit = defineEmits(['fechar']);
const { app } = usarApp();

const audio = ref(null); // { blob, buffer, duracao (s), picos }
const trecho = ref({ inicio: 0, fim: 0 });
const nome = ref('');
const emoji = ref('');
const erro = ref('');
const ocupado = ref(false);
const gravando = ref(null); // controle de gravarSom()
const segundos = ref(0);
const cursor = ref(null); // posição da prévia tocando (s)
let relogio = null;
let previa = null; // { ctx, fonte, quadro }

async function usar(blob, nomeSugerido) {
  pararPrevia();
  erro.value = '';
  ocupado.value = true;
  try {
    audio.value = await lerSom(blob);
    trecho.value = trechoInicial(audio.value.duracao);
    if (!nome.value && nomeSugerido) nome.value = nomeSugerido.slice(0, 32);
  } catch (err) {
    audio.value = null;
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
  pararPrevia();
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

/** Toca só o trecho escolhido, com um cursor andando na faixa. */
function alternarPrevia() {
  if (previa) return pararPrevia();
  if (!audio.value) return;
  const ctx = new AudioContext();
  const fonte = ctx.createBufferSource();
  fonte.buffer = audio.value.buffer;
  fonte.connect(ctx.destination);
  const { inicio, fim } = trecho.value;
  fonte.start(0, inicio, fim - inicio);
  const t0 = ctx.currentTime;
  previa = { ctx, fonte, quadro: 0 };
  const andar = () => {
    if (!previa) return;
    cursor.value = Math.min(fim, inicio + (ctx.currentTime - t0));
    previa.quadro = requestAnimationFrame(andar);
  };
  andar();
  fonte.onended = () => previa?.fonte === fonte && pararPrevia();
}

function pararPrevia() {
  if (!previa) return;
  const { ctx, fonte, quadro } = previa;
  previa = null;
  cancelAnimationFrame(quadro);
  try {
    fonte.stop();
  } catch {}
  ctx.close().catch(() => {});
  cursor.value = null;
}

// Mexeu no trecho durante a prévia: para, para não tocar o trecho antigo.
function mudarTrecho(novo) {
  pararPrevia();
  trecho.value = novo;
}

function escolherEmoji(ev) {
  abrirSeletorEmoji(ev.currentTarget, (e) => (emoji.value = e));
}

async function salvar() {
  if (!audio.value || ocupado.value) return;
  pararPrevia();
  erro.value = '';
  ocupado.value = true;
  try {
    const som = await recortarSom(audio.value, trecho.value);
    await app.adicionarSom(props.grupo, som, { nome: nome.value, emoji: emoji.value || null });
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
  pararPrevia();
});
</script>

<template>
  <!-- Acima das gavetas e do chat (z-30/z-40), abaixo do seletor de emoji (z-50), que abre a partir daqui. -->
  <div class="fixed inset-0 z-[45] grid place-items-center bg-black/65" @keydown.esc.stop="emit('fechar')">
    <form class="flex w-[min(440px,92vw)] flex-col gap-4 rounded-lg bg-fundo-2 p-6 shadow-2xl" @submit.prevent="salvar">
      <h2 class="text-xl font-semibold">Adicionar efeito sonoro</h2>
      <p class="ajuda">Escolha um arquivo ou grave, e depois o trecho de até {{ MAX_SOM_MS / 1000 }} s. O volume é igualado ao tocar.</p>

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

      <div v-if="ocupado && !audio" class="ajuda">Lendo o áudio…</div>
      <template v-if="audio">
        <RecorteSom :picos="audio.picos" :duracao="audio.duracao" :model-value="trecho" :cursor="cursor" @update:model-value="mudarTrecho" />
        <div class="flex items-center gap-2 text-sm">
          <button type="button" class="btn btn-sec" @click="alternarPrevia">
            <span :class="cursor != null ? 'icon-[lucide--square]' : 'icon-[lucide--play]'"></span>
            {{ cursor != null ? 'Parar' : 'Ouvir trecho' }}
          </button>
          <span class="ajuda">Áudio de {{ audio.duracao.toFixed(1) }} s. Arraste as alças ou o trecho.</span>
        </div>
      </template>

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
        <button class="btn btn-md" :disabled="!audio || !nome.trim() || ocupado || !!gravando">Adicionar</button>
      </div>
    </form>
  </div>
</template>
