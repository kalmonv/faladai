<script setup>
import { ref } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { reduzirFoto } from '../fotos.js';
import Avatar from '../comum/Avatar.vue';
import { curta } from '../../core/identidade.js';
import { agir, copiar } from '../util.js';
import Bloco from '../comum/Bloco.vue';
import SenhaAparelho from './SenhaAparelho.vue';
import Persistencia from './Persistencia.vue';
import { copiarCartao } from '../estado-ui.js';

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

// ---- cartão de contato (conversas diretas) ----
const temContatos = doApp(() => !!app.contatos);
const novoCartao = () =>
  agir(async () => {
    await app.contatos.novoCartao();
    await copiarCartao(app);
  }, 'Gerar um cartão novo? Quem só tem o cartão atual deixa de conseguir te mandar pedidos. Seus contatos recebem o novo sozinhos.');

// ---- foto ----
const temFoto = doApp(() => !!app.foto);
const nomeAtual = doApp(() => app.nome);
const seletorFoto = ref(null);
const enviando = ref(false);

async function aoEscolherFoto(ev) {
  const arquivo = ev.target.files[0];
  ev.target.value = '';
  if (!arquivo) return;
  enviando.value = true;
  await agir(async () => app.definirFoto(await reduzirFoto(arquivo)));
  enviando.value = false;
}
const removerFoto = () => agir(() => app.definirFoto(null), 'Remover sua foto de perfil?');
</script>

<template>
  <Bloco titulo="Foto de perfil">
    <div class="flex flex-wrap items-center gap-4">
      <Avatar :pub="pub" :nome="nomeAtual" tamanho="size-20 text-2xl" />
      <div class="flex flex-wrap gap-2">
        <button type="button" class="btn btn-md" :disabled="enviando" @click="seletorFoto.click()">
          {{ enviando ? 'Enviando…' : temFoto ? 'Trocar foto' : 'Escolher foto' }}
        </button>
        <button v-if="temFoto" type="button" class="btn btn-sec btn-md" @click="removerFoto">Remover</button>
      </div>
      <input ref="seletorFoto" type="file" accept="image/*" hidden @change="aoEscolherFoto" />
    </div>
    <p class="ajuda">
      A imagem é recortada em quadrado e reduzida neste aparelho antes de ir para os seus grupos. Os outros a baixam de quem estiver
      online, como um anexo.
    </p>
  </Bloco>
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
      <code class="rounded-lg border border-borda bg-fundo-0 px-2.5 py-1.5 font-mono text-[13px]" :title="pub">{{ `${curta(pub)}…${pub.slice(-6)}` }}</code>
      <button type="button" class="btn btn-sec btn-md" @click="copiarChave">Copiar chave pública</button>
    </div>
  </Bloco>
  <Bloco v-if="temContatos" titulo="Cartão de contato">
    <p class="ajuda">
      Para conversar a dois, sem grupo: quem abrir o link do seu cartão manda um pedido de contato, e a conversa aparece quando você
      aceitar. Vocês dois precisam estar online para as mensagens chegarem.
    </p>
    <div class="flex flex-wrap gap-2">
      <button type="button" class="btn btn-md" @click="copiarCartao(app)">Copiar meu cartão</button>
      <button type="button" class="btn btn-sec btn-md" @click="novoCartao">Gerar cartão novo</button>
    </div>
  </Bloco>
  <SenhaAparelho />
  <Persistencia />
  <p class="ajuda mt-5">Para levar sua identidade e suas conversas para outro aparelho, veja a seção Backup.</p>
</template>
