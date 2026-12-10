<script setup>
// Grade de efeitos sonoros do grupo (popup do botão "Sons" no painel de voz): tocar, apagar, adicionar
// e o volume dos sons. O cadastro abre o DialogoSom (fora deste popup, que fecha).
import { usarApp, doApp } from '../contexto.js';
import { agir } from '../util.js';
import { MAX_SONS } from '../../core/estado.js';

const emit = defineEmits(['adicionar']);
const { app } = usarApp();

const info = doApp(() => {
  const voz = app.voz;
  const grupo = voz.atual?.grupo;
  const g = app.grupo(grupo);
  const { ativos, lista } = app.sonsDe(grupo);
  return {
    grupo,
    ativos,
    lista,
    souDono: g?.estado.dono === app.eu,
    silenciado: voz.silenciado,
    volume: Math.round(voz.volumeSons * 100),
    cheio: lista.length >= MAX_SONS,
  };
});

const tocar = (hash) => agir(() => app.tocarSom(hash));
const apagar = (som) => agir(() => app.removerSom(info.value.grupo, som.hash), `Apagar o som "${som.nome}" do grupo, para todos?`);
const ligar = () => agir(() => app.definirSonsAtivos(info.value.grupo, true));
const mudarVolume = (ev) => agir(() => app.voz.definirVolumeSons(Number(ev.target.value) / 100));
</script>

<template>
  <div
    class="popup absolute right-0 bottom-full left-0 z-20 mb-1.5 p-2"
    role="dialog"
    aria-label="Efeitos sonoros"
  >
    <div class="popup-titulo flex items-center justify-between px-1 pt-0 pb-1.5">
      <span>Efeitos sonoros</span>
      <span v-if="info.ativos" class="tracking-normal">{{ info.lista.length }}/{{ MAX_SONS }}</span>
    </div>

    <div v-if="!info.ativos" class="px-1 py-2 text-sm text-texto-fraco">
      O dono desligou os efeitos sonoros neste grupo.
      <button v-if="info.souDono" type="button" class="btn btn-xs mt-2" @click="ligar">Ligar</button>
    </div>

    <template v-else>
      <p v-if="info.silenciado" class="px-1 pb-2 text-xs text-perigo">Um admin silenciou você: não dá para tocar sons.</p>
      <p v-if="!info.lista.length" class="px-1 py-2 text-sm text-texto-fraco">Nenhum som ainda. Adicione o primeiro!</p>
      <div v-else class="grid max-h-56 grid-cols-3 gap-1.5 overflow-y-auto p-0.5">
        <div v-for="s in info.lista" :key="s.hash" class="group relative">
          <button
            type="button"
            class="flex w-full flex-col items-center gap-1 rounded-xl border border-borda bg-fundo-3 px-1 py-2 transition-all hover:-translate-y-0.5 hover:bg-fundo-4 disabled:opacity-40 disabled:hover:translate-y-0"
            :disabled="info.silenciado"
            :title="`${s.nome} (${(s.duracao / 1000).toFixed(1)} s)`"
            @click="tocar(s.hash)"
          >
            <span v-if="s.emoji" class="text-lg leading-none">{{ s.emoji }}</span>
            <span v-else class="icon-[lucide--music] text-lg"></span>
            <span class="w-full truncate text-center text-[11px]">{{ s.nome }}</span>
          </button>
          <button
            v-if="s.podeApagar"
            type="button"
            class="absolute -top-1 -right-1 hidden size-5 place-items-center rounded-full border border-borda bg-[var(--f2)] text-xs text-texto-fraco group-hover:grid hover:text-perigo toque:grid"
            :title="`Apagar ${s.nome}`"
            @click="apagar(s)"
          >
            <span class="icon-[lucide--x]"></span>
          </button>
        </div>
      </div>

      <button type="button" class="btn btn-sec mt-2 w-full" :disabled="info.cheio" @click="emit('adicionar')">
        <span class="icon-[lucide--plus]"></span> {{ info.cheio ? `Limite de ${MAX_SONS} sons` : 'Adicionar som' }}
      </button>
      <label class="mt-2 flex items-center gap-2 px-1 text-xs text-texto-fraco" title="Volume dos efeitos sonoros (só para você)">
        <span class="icon-[lucide--volume-2]"></span>
        <input type="range" min="0" max="100" step="5" :value="info.volume" class="flex-1 accent-destaque" @change="mudarVolume" />
        <span class="w-8 text-right">{{ info.volume }}%</span>
      </label>
    </template>
  </div>
</template>
