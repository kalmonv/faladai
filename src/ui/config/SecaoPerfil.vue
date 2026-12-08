<script setup>
import { ref } from 'vue';
import { usarApp } from '../contexto.js';
import { curta } from '../../core/identidade.js';
import { agir, copiar } from '../util.js';
import Bloco from '../comum/Bloco.vue';
import Persistencia from './Persistencia.vue';

const { app } = usarApp();
const nome = ref(app.nome ?? '');
const pub = app.eu;

function salvar() {
  if (!nome.value.trim()) return;
  agir(async () => {
    await app.definirNome(nome.value);
    alert('Apelido salvo.');
  });
}

const copiarChave = async () => alert((await copiar(pub)) ? 'Copiada.' : pub);
</script>

<template>
  <Bloco titulo="Apelido">
    <form class="flex flex-wrap items-center gap-2" @submit.prevent="salvar">
      <input v-model="nome" class="campo min-w-40 flex-1" maxlength="32" placeholder="Seu apelido" />
      <button class="btn btn-md">Salvar</button>
    </form>
    <p class="ajuda">Aparece para os outros membros dos seus grupos.</p>
  </Bloco>
  <Bloco titulo="Sua identidade">
    <p class="ajuda">Não existe conta: você é esta chave, gerada neste aparelho. Ela assina tudo o que você publica.</p>
    <div class="flex flex-wrap items-center gap-2">
      <code class="rounded bg-fundo-0 px-2.5 py-1.5 font-mono text-[13px]" :title="pub">{{ `${curta(pub)}…${pub.slice(-6)}` }}</code>
      <button type="button" class="btn btn-sec btn-md" @click="copiarChave">Copiar chave pública</button>
    </div>
  </Bloco>
  <Persistencia />
  <p class="ajuda mt-5">Para levar sua identidade e suas conversas para outro aparelho, veja a seção Backup.</p>
</template>
