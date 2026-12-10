<script setup>
// Tela de configurações: navegação à esquerda, seção à direita (painéis de vidro sobre a aurora).
// Cada seção é desmontada ao trocar, encerrando o que deixou rodando (teste de mic, timers).
import { onBeforeUnmount, ref, watch } from 'vue';
import { configuracoes, dialogo } from '../estado-ui.js';
import SecaoPerfil from './SecaoPerfil.vue';
import SecaoAparencia from './SecaoAparencia.vue';
import FundoAurora from '../comum/FundoAurora.vue';
import SecaoBackup from './SecaoBackup.vue';
import SecaoNotificacoes from './SecaoNotificacoes.vue';
import SecaoVoz from './SecaoVoz.vue';
import SecaoConexao from './SecaoConexao.vue';
import SecaoArmazenamento from './SecaoArmazenamento.vue';

const SECOES = [
  { id: 'perfil', titulo: 'Perfil e identidade', icone: 'icon-[lucide--user]', comp: SecaoPerfil },
  { id: 'aparencia', titulo: 'Aparência', icone: 'icon-[lucide--palette]', comp: SecaoAparencia },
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
  <!-- Tela cheia por cima do app, com a própria aurora (o z-30 cria uma camada nova: a aurora fica entre o fundo e os painéis).
       Desktop: dois painéis de vidro (navegação | conteúdo). Celular: abas roláveis no topo e o conteúdo embaixo. -->
  <div class="fixed inset-0 z-30 flex flex-col bg-base md:flex-row md:gap-2.5 md:p-2.5" role="dialog" aria-label="Configurações">
    <FundoAurora />
    <div
      class="vidro flex flex-none items-center max-md:rounded-none max-md:border-x-0 max-md:border-t-0 md:w-[250px] md:flex-col md:items-stretch md:overflow-y-auto md:rounded-2xl"
    >
      <nav class="flex min-w-0 flex-1 gap-1 overflow-x-auto p-2 md:flex-none md:flex-col md:gap-0.5 md:overflow-visible md:p-3">
        <div class="popup-titulo hidden pb-2 md:block">Configurações</div>
        <button
          v-for="s in SECOES"
          :key="s.id"
          type="button"
          class="flex flex-none items-center gap-2 rounded-xl px-2.5 py-2 text-left whitespace-nowrap transition-colors"
          :class="s.id === atual().id ? 'bg-fundo-3 text-texto shadow-[inset_0_1px_0_var(--brilho)]' : 'text-texto-fraco hover:bg-hover-msg hover:text-texto'"
          @click="configuracoes = s.id"
        >
          <span :class="[s.icone, s.id === atual().id && 'text-destaque-claro']"></span>{{ s.titulo }}
        </button>
      </nav>
      <button type="button" class="mini mr-1 flex-none p-3 text-xl md:hidden" title="Fechar" @click="fechar"><span class="icon-[lucide--x]"></span></button>
    </div>
    <div class="vidro relative flex min-h-0 min-w-0 flex-1 overflow-hidden bg-fundo-2 max-md:rounded-none max-md:border-0 md:rounded-2xl">
      <div ref="conteudo" class="w-full overflow-y-auto px-4 pt-4 pb-10 md:px-10 md:pt-10 md:pb-20">
        <div class="max-w-[740px]">
          <h1 class="mb-2 text-xl font-semibold md:mb-5">{{ atual().titulo }}</h1>
          <component :is="atual().comp" :key="atual().id" />
        </div>
      </div>
      <button
        type="button"
        class="absolute top-4 right-4 hidden size-9 place-items-center rounded-xl border border-borda bg-fundo-3 text-texto-fraco transition-colors hover:bg-fundo-4 hover:text-texto md:grid"
        title="Fechar (Esc)"
        @click="fechar"
      >
        <span class="icon-[lucide--x]"></span>
      </button>
    </div>
  </div>
</template>
