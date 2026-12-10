<script setup>
// Código de texto com a chave, os convites dos grupos e os contatos (sem as mensagens).
import { ref } from 'vue';
import { usarApp } from '../contexto.js';
import { baixarBlob, copiar } from '../util.js';
import { nomeArquivo } from './nomeArquivo.js';
import Bloco from '../comum/Bloco.vue';

const { app } = usarApp();
const senha1 = ref('');
const senha2 = ref('');
const codigo = ref(null);

async function gerar() {
  if (senha1.value !== senha2.value) return alert('As senhas não conferem.');
  if (!senha1.value && !confirm('Sem senha, QUALQUER pessoa que tiver o código vira você e entra nos seus grupos. Continuar sem senha?')) return;
  try {
    codigo.value = await app.exportarIdentidade(senha1.value);
  } catch (err) {
    return alert(err.message);
  }
  senha1.value = senha2.value = '';
  app.pedirPersistencia().catch(() => {});
}

const baixar = () => baixarBlob(`${nomeArquivo(app)}-chave.txt`, new Blob([codigo.value], { type: 'text/plain' }));
const copiarCodigo = async () => alert((await copiar(codigo.value)) ? 'Código copiado.' : 'Selecione o texto e copie manualmente.');
</script>

<template>
  <Bloco titulo="Código da identidade (só a chave)">
    <p class="ajuda">
      Um texto curto, fácil de copiar ou guardar num gerenciador de senhas, com sua chave, o convite dos grupos, seus contatos e a descrição do perfil — sem as mensagens, a foto e o fundo (voltam de quem estiver online nos seus grupos). Sem
      conta, perder este aparelho (ou os dados do navegador) sem backup é perder sua identidade para sempre; se você for dono de um grupo,
      ninguém mais conseguirá administrá-lo.
    </p>
    <form class="flex flex-col gap-2" @submit.prevent="gerar">
      <input v-model="senha1" type="password" class="campo" placeholder="Senha (recomendado)" autocomplete="new-password" />
      <input v-model="senha2" type="password" class="campo" placeholder="Repita a senha" autocomplete="new-password" />
      <button class="btn btn-md self-start">Gerar código</button>
    </form>
    <template v-if="codigo">
      <textarea :value="codigo" readonly rows="4" class="campo resize-y font-mono text-xs break-all" />
      <div class="flex flex-wrap gap-2">
        <button type="button" class="btn btn-md" @click="baixar">Baixar arquivo</button>
        <button type="button" class="btn btn-sec btn-md" @click="copiarCodigo">Copiar código</button>
      </div>
      <p class="aviso">Guarde em lugar seguro. Este código contém sua chave privada e a senha de cada grupo.</p>
    </template>
  </Bloco>
</template>
