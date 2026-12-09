<script setup>
// Senha do aparelho: protege a chave privada guardada no navegador.
import { ref } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { SENHA_MIN } from '../../core/cofre.js';
import Bloco from '../comum/Bloco.vue';

const { app } = usarApp();
const comSenha = doApp(() => app.comSenha);
const editando = ref(false);
const nova = ref('');
const repetir = ref('');
const erro = ref('');
const salvando = ref(false);

function abrir() {
  editando.value = true;
  nova.value = repetir.value = erro.value = '';
}

async function salvar() {
  erro.value = '';
  if (nova.value !== repetir.value) return (erro.value = 'As senhas não conferem');
  salvando.value = true;
  try {
    await app.definirSenha(nova.value);
    editando.value = false;
  } catch (err) {
    erro.value = err.message;
  } finally {
    salvando.value = false;
  }
}

async function remover() {
  if (!confirm('Remover a senha? A chave privada volta a ficar guardada sem proteção neste aparelho.')) return;
  await app.definirSenha('');
}
</script>

<template>
  <Bloco titulo="Senha do aparelho">
    <p class="ajuda">
      Guarda sua chave privada cifrada: ao abrir o faladai neste aparelho, a senha é pedida. Assim, quem pegar o aparelho não consegue
      se passar por você. (As conversas guardadas aqui não são cifradas.) Sem conta, não há como recuperar a senha: tenha um backup.
    </p>
    <p class="text-sm"><span class="mr-1" :class="comSenha ? 'icon-[lucide--lock]' : 'icon-[lucide--lock-open]'"></span>{{ comSenha ? 'Protegida por senha' : 'Sem senha' }}</p>
    <form v-if="editando" class="flex flex-col gap-2" @submit.prevent="salvar">
      <input v-model="nova" type="password" class="campo" :placeholder="`Nova senha (mín. ${SENHA_MIN})`" autocomplete="new-password" />
      <input v-model="repetir" type="password" class="campo" placeholder="Repita a senha" autocomplete="new-password" />
      <p v-if="erro" class="aviso aviso-erro">{{ erro }}</p>
      <div class="flex gap-2">
        <button class="btn btn-md" :disabled="salvando">{{ salvando ? 'Salvando…' : 'Salvar senha' }}</button>
        <button type="button" class="btn btn-sec btn-md" @click="editando = false">Cancelar</button>
      </div>
    </form>
    <div v-else class="flex flex-wrap gap-2">
      <button type="button" class="btn btn-md" @click="abrir">{{ comSenha ? 'Trocar senha' : 'Definir senha' }}</button>
      <button v-if="comSenha" type="button" class="btn btn-sec btn-md" @click="remover">Remover senha</button>
    </div>
  </Bloco>
</template>
