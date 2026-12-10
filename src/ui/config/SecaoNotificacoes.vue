<script setup>
import { ref } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { permissaoNotificacao, pedirPermissaoNotificacao, tocarSom } from '../notificacoes.js';
import Bloco from '../comum/Bloco.vue';
import Interruptor from '../comum/Interruptor.vue';

const NIVEIS = [
  ['todas', 'Todas as mensagens'],
  ['mencoes', 'Só quando me mencionam ou respondem'],
  ['nenhuma', 'Nenhuma'],
];

const { app } = usarApp();
const cfg = doApp(() => ({
  notificar: app.config.get('notificar'),
  sistema: app.config.get('notificarSistema'),
  som: app.config.get('somNotificacao'),
  ocupado: app.config.get('status') === 'ocupado',
  silenciados: app.config
    .get('gruposSilenciados')
    .map((id) => ({ id, nome: app.grupos.get(id)?.estado.nome }))
    .filter((g) => g.nome !== undefined),
}));
const permissao = ref(permissaoNotificacao());

async function mudarSistema(ligar) {
  if (ligar && permissao.value !== 'granted') {
    permissao.value = await pedirPermissaoNotificacao();
    if (permissao.value !== 'granted') {
      throw new Error(
        permissao.value === 'denied'
          ? 'O navegador bloqueou as notificações deste site. Libere nas permissões do site (ícone ao lado do endereço).'
          : 'Permissão não concedida.',
      );
    }
  }
  await app.config.definir({ notificarSistema: ligar });
}

const reativar = (id) => app.config.definir({ gruposSilenciados: app.config.get('gruposSilenciados').filter((x) => x !== id) });
</script>

<template>
  <Bloco titulo="Quando avisar">
    <label v-for="[valor, rotulo] in NIVEIS" :key="valor" class="flex cursor-pointer items-center gap-2 text-sm">
      <input
        type="radio"
        name="notificar"
        :value="valor"
        :checked="cfg.notificar === valor"
        class="size-4 flex-none accent-destaque"
        @change="app.config.definir({ notificar: valor })"
      />
      <span>{{ rotulo }}</span>
    </label>
    <p v-if="cfg.ocupado" class="aviso">Seu status é "Não perturbe": nenhuma notificação aparece enquanto ele estiver ligado.</p>
    <p class="ajuda">
      Mensagens do canal que você está vendo não notificam. Para silenciar um grupo, use o <span class="icon-[lucide--bell]"></span> ao lado do nome dele.
    </p>
  </Bloco>

  <Bloco titulo="Como avisar">
    <Interruptor
      :ligado="cfg.som"
      rotulo="Tocar um som"
      descricao="Um aviso curto quando chega mensagem de um canal que você não está vendo."
      :ao-mudar="(v) => app.config.definir({ somNotificacao: v })"
    />
    <button type="button" class="btn btn-sec btn-md self-start" @click="tocarSom">Ouvir o som</button>
    <Interruptor
      :ligado="cfg.sistema && permissao === 'granted'"
      rotulo="Notificações do sistema"
      descricao="Aparecem fora do navegador quando o faladai está minimizado ou em outra aba."
      :ao-mudar="mudarSistema"
    />
    <p v-if="permissao === null" class="aviso">Este navegador não oferece notificações.</p>
    <p v-else-if="permissao === 'denied'" class="aviso aviso-erro">
      O navegador bloqueou as notificações deste site. Libere nas permissões do site (ícone ao lado do endereço).
    </p>
    <p class="ajuda">
      Sem servidor, não há como avisar com o app fechado: as notificações chegam enquanto ele estiver aberto (mesmo minimizado).
      No celular, o sistema pode pausar o app em segundo plano.
    </p>
  </Bloco>

  <Bloco v-if="cfg.silenciados.length" titulo="Grupos silenciados">
    <div v-for="g in cfg.silenciados" :key="g.id" class="flex w-full items-center gap-2 rounded-xl border border-borda bg-fundo-0 px-3 py-2">
      <span class="icon-[lucide--bell-off] flex-none"></span>
          <span class="reticencias flex-1">{{ g.nome ?? 'Sincronizando…' }}</span>
      <button type="button" class="btn btn-sec btn-xs" @click="reativar(g.id)">Voltar a notificar</button>
    </div>
  </Bloco>
</template>
