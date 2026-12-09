<script setup>
// Tela de configurações (estilo Discord): navegação à esquerda, seção à direita.
// Cada seção é desmontada ao trocar, encerrando o que deixou rodando (teste de mic, timers).
import { onBeforeUnmount, ref, watch } from 'vue';
import { configuracoes, dialogo } from '../estado-ui.js';
import SecaoPerfil from './SecaoPerfil.vue';
import SecaoBackup from './SecaoBackup.vue';
import SecaoNotificacoes from './SecaoNotificacoes.vue';
import SecaoVoz from './SecaoVoz.vue';
import SecaoConexao from './SecaoConexao.vue';
import SecaoArmazenamento from './SecaoArmazenamento.vue';

const SECOES = [
  { id: 'perfil', titulo: 'Perfil e identidade', icone: 'icon-[lucide--user]', comp: SecaoPerfil },
  { id: 'notificacoes', titulo: 'Notificações', icone: 'icon-[lucide--bell]', comp: SecaoNotificacoes },
  { id: 'backup', titulo: 'Backup', icone: 'icon-[lucide--folder-archive]', comp: SecaoBackup },
  { id: 'voz', titulo: 'Voz e vídeo', icone: 'icon-[lucide--mic]', comp: SecaoVoz },
  { id: 'conexao', titulo: 'Conexão', icone: 'icon-[lucide--globe]', comp: SecaoConexao },
  { id: 'armazenamento', titulo: 'Armazenamento', icone: 'icon-[lucide--hard-drive]', comp: SecaoArmazenamento },
];

const conteudo = ref(null);
const atual = () => SECOES.find((s) => s.id === configuracoes.value) ?? SECOES[0];
const fechar = () => (configuracoes.value = null);

watch(configuracoes, () => conteudo.value && (conteudo.value.scrollTop = 0));

const aoTeclar = (ev) => {
  if (ev.key === 'Escape' && !dialogo.value) fechar();
};
document.addEventListener('keydown', aoTeclar);
onBeforeUnmount(() => document.removeEventListener('keydown', aoTeclar));
</script>

<template>
  <!-- Desktop: navegação à esquerda. Celular: abas roláveis no topo e o conteúdo embaixo. -->
  <div class="fixed inset-0 z-30 flex flex-col bg-fundo-2 md:flex-row" role="dialog" aria-label="Configurações">
    <div class="flex flex-none items-center bg-fundo-1 md:flex-[1_0_200px] md:items-start md:justify-end md:overflow-y-auto">
      <nav class="flex min-w-0 flex-1 gap-1 overflow-x-auto p-2 md:w-[220px] md:flex-none md:flex-col md:gap-0.5 md:overflow-visible md:pt-[60px] md:pr-2 md:pb-5 md:pl-5">
        <div class="hidden px-2.5 py-1.5 text-xs font-bold text-texto-fraco md:block">CONFIGURAÇÕES</div>
        <button
          v-for="s in SECOES"
          :key="s.id"
          type="button"
          class="flex-none rounded px-2.5 py-2 text-left whitespace-nowrap"
          :class="s.id === atual().id ? 'bg-fundo-4 text-white' : 'text-texto-fraco hover:bg-fundo-3 hover:text-texto'"
          @click="configuracoes = s.id"
        >
          <span class="mr-1.5" :class="s.icone"></span>{{ s.titulo }}
        </button>
      </nav>
      <button type="button" class="mini mr-1 flex-none p-3 text-xl md:hidden" title="Fechar" @click="fechar"><span class="icon-[lucide--x]"></span></button>
    </div>
    <div class="relative flex min-h-0 min-w-0 flex-1 md:flex-[1_1_800px]">
      <div ref="conteudo" class="w-full max-w-[740px] overflow-y-auto px-4 pt-4 pb-10 md:px-10 md:pt-[60px] md:pb-20">
        <h1 class="mb-2 text-xl font-semibold md:mb-5">{{ atual().titulo }}</h1>
        <component :is="atual().comp" :key="atual().id" />
      </div>
      <button
        type="button"
        class="absolute top-[60px] right-10 hidden size-9 place-items-center rounded-full border-2 border-texto-fraco text-texto-fraco hover:border-texto hover:text-texto md:grid"
        title="Fechar (Esc)"
        @click="fechar"
      >
        <span class="icon-[lucide--x]"></span>
      </button>
    </div>
  </div>
</template>
