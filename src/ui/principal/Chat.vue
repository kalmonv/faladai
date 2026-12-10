<script setup>
// Coluna 3: cabeçalho do canal, palco de vídeo, mensagens (ou tela de espera) e o compositor.
// Em telas estreitas, o cabeçalho tem os botões das gavetas (canais, membros).
// Busca no grupo e mensagens fixadas abrem painéis sob o cabeçalho.
import { computed, ref, watch } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { nav, paineis, abrirPerfil } from '../estado-ui.js';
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
  <!-- O chat é O cartão do app (estilo Arc). No celular vai de ponta a ponta (sem borda nem cantos). -->
  <main class="cartao-principal relative flex min-w-0 flex-col overflow-hidden max-md:rounded-none max-md:border-0" @drop="aoSoltar">
    <header class="flex flex-none items-center gap-0.5 border-b border-borda px-2 py-2">
      <button type="button" class="mini relative grid size-9 place-items-center rounded-lg text-xl hover:bg-hover-msg md:hidden" title="Grupos e canais" @click="paineis.esquerdo = true">
        <span class="icon-[lucide--menu]"></span>
        <span v-if="voz" class="absolute top-1.5 right-1 size-2 rounded-full bg-sucesso" title="Voz conectada" />
      </button>
      <button
        type="button"
        class="mini hidden size-[30px] place-items-center rounded-lg text-base hover:bg-hover-msg md:grid"
        :class="paineis.lateralOculta && 'bg-hover-msg text-texto'"
        :title="paineis.lateralOculta ? 'Mostrar barra lateral' : 'Esconder barra lateral'"
        @click="paineis.lateralOculta = !paineis.lateralOculta"
      >
        <span class="icon-[lucide--panel-left]"></span>
      </button>
      <!-- "Barra de endereço": canal, grupo e a conexão P2P -->
      <div class="mx-1 flex min-w-0 flex-1 items-center gap-2 rounded-[10px] bg-hover-msg px-3 py-1.5">
        <template v-if="g?.dm">
          <!-- Conversa direta: o nome da pessoa no lugar de canal e grupo -->
          <span class="icon-[lucide--at-sign] flex-none text-texto-fraco"></span>
          <button type="button" class="truncate font-semibold hover:underline" title="Ver perfil" @click="abrirPerfil(g.dm, { grupo: g.id })">{{ g.nome }}</button>
        </template>
        <template v-else>
          <span v-if="canal" class="icon-[lucide--hash] flex-none text-texto-fraco"></span>
          <span class="truncate font-semibold">{{ canal?.nome ?? '' }}</span>
          <span v-if="g?.nome" class="min-w-0 truncate text-[13px] text-texto-fraco">{{ g.nome }}</span>
        </template>
        <span
          v-if="g"
          class="ml-auto hidden flex-none items-center gap-1.5 text-xs text-texto-fraco sm:flex"
          :title="`Conectado direto a ${g.conectados} pessoa(s), sem servidor no meio`"
        >
          <span class="size-1.5 rounded-full" :class="g.conectados ? 'bg-sucesso shadow-[0_0_6px_var(--color-sucesso)]' : 'bg-cinza'"></span>
          P2P · {{ g.conectados }} {{ g.conectados === 1 ? 'par' : 'pares' }}
        </span>
      </div>
      <!-- No celular, o microfone fica à mão sem abrir a gaveta. -->
      <template v-if="voz">
        <button v-if="!voz.semMic" type="button" class="mini grid size-9 place-items-center rounded-lg text-lg hover:bg-hover-msg md:size-[30px] md:text-base md:hidden" :title="voz.mudo ? 'Ativar microfone' : 'Silenciar microfone'" @click="app.voz.alternarMudo()">
          <span :class="voz.mudo ? 'icon-[lucide--mic-off]' : 'icon-[lucide--mic]'"></span>
        </button>
        <button type="button" class="mini grid size-9 place-items-center rounded-lg text-lg hover:bg-hover-msg md:size-[30px] md:text-base text-perigo md:hidden" title="Sair da voz" @click="app.voz.sair()"><span class="icon-[lucide--phone-off]"></span></button>
      </template>
      <template v-if="podeUsar">
        <button
          v-if="canal"
          type="button"
          class="mini grid size-9 place-items-center rounded-lg text-lg hover:bg-hover-msg md:size-[30px] md:text-base"
          :class="painel === 'fixadas' && 'bg-hover-msg text-texto'"
          title="Mensagens fixadas"
          @click="alternar('fixadas')"
        >
          <span class="icon-[lucide--pin]"></span>
        </button>
        <button type="button" class="mini grid size-9 place-items-center rounded-lg text-lg hover:bg-hover-msg md:size-[30px] md:text-base" :class="painel === 'busca' && 'bg-hover-msg text-texto'" title="Buscar no grupo" @click="alternar('busca')">
          <span class="icon-[lucide--search]"></span>
        </button>
      </template>
      <button v-if="temMembros" type="button" class="mini relative grid size-9 place-items-center rounded-lg text-lg hover:bg-hover-msg md:size-[30px] md:text-base lg:hidden" title="Membros" @click="paineis.direito = true">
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
      {{
        g.dm
          ? `Abrindo a conversa com ${g.nome}: ela chega assim que vocês dois estiverem online…`
          : 'Aguardando alguém do grupo ficar online para sincronizar o histórico…'
      }}
    </div>
    <TelaEspera v-else-if="!membro" :g="g" />
    <ListaMensagens v-else :g="g" />
    <Compositor ref="compositor" :g="g" :canal="canal" />
  </main>
</template>
