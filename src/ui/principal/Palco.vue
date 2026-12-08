<script setup>
// Vídeos do canal de voz: telas compartilhadas primeiro, depois as pessoas (câmera ou avatar grande).
// Clique destaca um quadro; duplo clique abre em tela cheia.
import { computed, ref, watch } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { abrirMenuVoz } from '../estado-ui.js';
import { nomeNoGrupo } from '../util.js';
import Avatar from '../comum/Avatar.vue';
import VideoStream from '../comum/VideoStream.vue';

const { app, falando } = usarApp();
const foco = ref(null);
const grupoVoz = doApp(() => app.voz.atual?.grupo ?? null);

const quadros = doApp(() => {
  const voz = app.voz.atual;
  if (!voz) return [];
  const estado = app.grupo(voz.grupo)?.estado;
  const participantes = app.participantesVoz(voz.grupo, voz.canal);
  const videos = app.voz.videos();
  const camera = new Map(videos.filter((v) => v.tipo === 'camera').map((v) => [v.peerId, v]));
  const autorDe = new Map(participantes.map((p) => [p.chave, p.autor]));
  const rotulo = (chave) => (estado ? nomeNoGrupo(estado, autorDe.get(chave) ?? '?') : '?');

  const telas = videos
    .filter((v) => v.tipo === 'tela')
    .map((v) => ({ id: v.chave, stream: v.stream, texto: `🖥 ${v.peerId === 'eu' ? 'Sua tela' : 'Tela de ' + rotulo(v.peerId)}` }));
  const pessoas = participantes.map((p) => {
    const cam = camera.get(p.chave);
    return {
      id: cam ? cam.chave : `p:${p.chave}`,
      stream: cam?.stream ?? null,
      espelho: !!cam && p.chave === 'eu',
      falante: p.chave,
      autor: p.autor,
      eu: p.chave === 'eu',
      texto: rotulo(p.chave),
      status: p.silenciado ? '🚫' : p.surdo ? '🔕' : p.semMic ? '👂' : p.mudo ? '🔇' : p.mutadoPorMim ? '🔈' : '',
    };
  });
  return [...telas, ...pessoas];
});

// Quem parou de transmitir (ou saiu) perde o destaque.
watch(quadros, (q) => {
  if (foco.value && !q.some((x) => x.id === foco.value)) foco.value = null;
});

const comFoco = computed(() => !!foco.value);
const alternarFoco = (id) => (foco.value = foco.value === id ? null : id);
const telaCheia = (ev) => ev.currentTarget.requestFullscreen?.();
// Botão direito (ou toque longo): volume e opções de quem está no quadro.
const menu = (ev, q) => q.autor && !q.eu && abrirMenuVoz(ev, grupoVoz.value, app.voz.atual?.canal, q.autor);
</script>

<template>
  <section
    v-if="quadros.length"
    class="grid flex-none auto-rows-[minmax(140px,auto)] grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-2 overflow-y-auto bg-palco p-2"
    :class="comFoco ? 'max-h-[70%]' : 'max-h-[45%]'"
  >
    <div
      v-for="q in quadros"
      :key="q.id"
      class="relative grid aspect-video cursor-pointer place-items-center overflow-hidden rounded-lg bg-fundo-0"
      :class="[foco === q.id && 'col-span-full', q.falante && falando.has(q.falante) && 'outline-3 -outline-offset-3 outline-sucesso']"
      :title="q.autor && !q.eu ? 'Clique para destacar; duplo clique para tela cheia; botão direito para volume e opções' : 'Clique para destacar; duplo clique para tela cheia'"
      @click="alternarFoco(q.id)"
      @contextmenu.prevent="menu($event, q)"
      @dblclick="telaCheia"
    >
      <VideoStream v-if="q.stream" :stream="q.stream" :espelho="q.espelho" />
      <Avatar v-else :pub="q.autor" :nome="q.texto" :grupo="grupoVoz" :falante="q.falante" tamanho="size-18 text-2xl" />
      <div class="absolute bottom-2 left-2 max-w-[calc(100%-16px)] truncate rounded bg-black/65 px-2 py-0.5 text-[13px]">
        <span v-if="q.status" class="mr-1">{{ q.status }}</span>{{ q.texto }}
      </div>
    </div>
  </section>
</template>
