<script setup>
// Coluna 3: cabeçalho do canal, palco de vídeo, mensagens (ou tela de espera) e o compositor.
// Em telas estreitas, o cabeçalho tem os botões das gavetas (canais, membros).
// Busca no grupo e mensagens fixadas abrem painéis sob o cabeçalho.
import { computed, ref, watch } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { nav, paineis } from '../estado-ui.js';
import { membrosPorStatus } from '../../core/estado.js';
import Palco from './Palco.vue';
import ListaMensagens from './ListaMensagens.vue';
import TelaEspera from './TelaEspera.vue';
import Compositor from './Compositor.vue';
import PainelBusca from './PainelBusca.vue';
import PainelFixadas from './PainelFixadas.vue';

const props = defineProps({ g: { type: Object, default: null }, temMembros: Boolean });
const { app } = usarApp();
const compositor = ref(null);

const canal = computed(() => props.g?.estado.canais.get(nav.canal) ?? null);
const membro = computed(() => props.g?.meuStatus === 'aceito');
// Pedidos de entrada esperando um admin: aparecem como número no botão de membros.
const pedidos = computed(() => (props.temMembros && props.g.souAdmin ? membrosPorStatus(props.g.estado).pendente.length : 0));
const voz = doApp(() => (app.voz.atual ? { mudo: app.voz.mudo, semMic: app.voz.semMicrofone } : null));
const painel = ref(null); // null | 'busca' | 'fixadas'
const alternar = (qual) => (painel.value = painel.value === qual ? null : qual);
watch(() => nav.grupo, () => (painel.value = null));
const podeUsar = computed(() => !!props.g?.estado.pronto && membro.value);

function aoSoltar(ev) {
  compositor.value?.adicionarPendentes([...(ev.dataTransfer?.files ?? [])]);
}
</script>

<template>
  <main class="relative flex min-w-0 flex-col bg-fundo-2" @drop="aoSoltar">
    <header class="flex min-h-[50px] flex-none items-center gap-1 border-b border-fundo-0 px-2 md:px-4">
      <button type="button" class="mini relative p-2 text-xl md:hidden" title="Grupos e canais" @click="paineis.esquerdo = true">
        <span class="icon-[lucide--menu]"></span>
        <span v-if="voz" class="absolute top-1.5 right-1 size-2 rounded-full bg-sucesso" title="Voz conectada" />
      </button>
      <div class="min-w-0 flex-1 truncate py-3 font-bold">
        {{ canal ? `# ${canal.nome}` : '' }}
        <span v-if="g?.estado.nome" class="ml-1 text-xs font-normal text-texto-fraco md:hidden">{{ g.estado.nome }}</span>
      </div>
      <!-- No celular, o microfone fica à mão sem abrir a gaveta. -->
      <template v-if="voz">
        <button v-if="!voz.semMic" type="button" class="mini p-2 text-lg md:hidden" :title="voz.mudo ? 'Ativar microfone' : 'Silenciar microfone'" @click="app.voz.alternarMudo()">
          <span :class="voz.mudo ? 'icon-[lucide--mic-off]' : 'icon-[lucide--mic]'"></span>
        </button>
        <button type="button" class="mini p-2 text-lg text-perigo md:hidden" title="Sair da voz" @click="app.voz.sair()"><span class="icon-[lucide--phone-off]"></span></button>
      </template>
      <template v-if="podeUsar">
        <button
          v-if="canal"
          type="button"
          class="mini p-2 text-lg"
          :class="painel === 'fixadas' && 'text-texto'"
          title="Mensagens fixadas"
          @click="alternar('fixadas')"
        >
          <span class="icon-[lucide--pin]"></span>
        </button>
        <button type="button" class="mini p-2 text-lg" :class="painel === 'busca' && 'text-texto'" title="Buscar no grupo" @click="alternar('busca')">
          <span class="icon-[lucide--search]"></span>
        </button>
      </template>
      <button v-if="temMembros" type="button" class="mini relative p-2 text-lg lg:hidden" title="Membros" @click="paineis.direito = true">
        <span class="icon-[lucide--users]"></span>
        <span
          v-if="pedidos"
          class="absolute top-0.5 right-0 grid min-w-4 place-items-center rounded-full bg-perigo px-1 text-[10px] leading-4 font-bold text-white"
        >
          {{ pedidos }}
        </span>
      </button>
    </header>
    <PainelBusca v-if="painel === 'busca' && podeUsar" :g="g" @fechar="painel = null" />
    <PainelFixadas v-if="painel === 'fixadas' && podeUsar && canal" :g="g" :canal="canal" @fechar="painel = null" />
    <Palco />
    <div v-if="!g" class="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-texto-fraco md:hidden">
      <p>Crie um grupo ou entre com um convite.</p>
      <button type="button" class="btn btn-md" @click="paineis.esquerdo = true">Abrir menu</button>
    </div>
    <div v-if="!g" class="hidden flex-1 md:block" />
    <div v-else-if="!g.estado.pronto" class="flex-1 p-6 text-center text-texto-fraco">
      Aguardando alguém do grupo ficar online para sincronizar o histórico…
    </div>
    <TelaEspera v-else-if="!membro" :g="g" />
    <ListaMensagens v-else :g="g" />
    <Compositor ref="compositor" :g="g" :canal="canal" />
  </main>
</template>
