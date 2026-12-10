<script setup>
// Primeiro acesso → tela de início. Com identidade → app. Diálogos e popups globais ficam aqui.
import { onBeforeUnmount, watch } from 'vue';
import { usarApp, doApp } from './contexto.js';
import { configuracoes, pedirTexto, tratarConvite } from './estado-ui.js';
import TelaInicio from './inicio/TelaInicio.vue';
import TelaDesbloqueio from './inicio/TelaDesbloqueio.vue';
import Principal from './principal/Principal.vue';
import Configuracoes from './config/Configuracoes.vue';
import DialogoTexto from './comum/DialogoTexto.vue';
import SeletorEmoji from './comum/SeletorEmoji.vue';
import MenuVoz from './comum/MenuVoz.vue';
import CartaoPerfil from './comum/CartaoPerfil.vue';
import FundoAurora from './comum/FundoAurora.vue';

const { app } = usarApp();
const temIdentidade = doApp(() => app.temIdentidade);
const bloqueado = doApp(() => !!app.bloqueado);
// Guardado antes de qualquer coisa: o link de convite do primeiro acesso é seguido depois do "Iniciar".
const convite = /#convite=/.test(location.hash);

watch(
  temIdentidade,
  async (tem) => {
    if (!tem) return;
    // Identidade criada por uma versão antiga, ainda sem apelido.
    if (!app.nome) {
      const nome = await pedirTexto('Como quer ser chamado?', { dica: 'Seu apelido', botao: 'Começar', obrigatorio: true });
      await app.definirNome(nome);
    }
    tratarConvite(app);
  },
  { immediate: true },
);

const aoMudarHash = () => tratarConvite(app);
window.addEventListener('hashchange', aoMudarHash);
onBeforeUnmount(() => window.removeEventListener('hashchange', aoMudarHash));
</script>

<template>
  <FundoAurora />
  <Principal v-if="temIdentidade" />
  <TelaDesbloqueio v-else-if="bloqueado" />
  <TelaInicio v-else :convite="convite" />
  <Configuracoes v-if="temIdentidade && configuracoes" />
  <DialogoTexto />
  <SeletorEmoji />
  <MenuVoz v-if="temIdentidade" />
  <CartaoPerfil v-if="temIdentidade" />
</template>
