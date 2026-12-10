<script setup>
// Gera o arquivo .faladai: identidade, grupos e conversas diretas escolhidos (convite + histórico), contatos e anexos.
import { onMounted, reactive, ref, watch } from 'vue';
import { usarApp } from '../contexto.js';
import { EXTENSAO, MAX_REGISTRO_CIFRADO } from '../../core/backupCompleto.js';
import { baixarBlob, tamanhoLegivel } from '../util.js';
import { nomeArquivo } from './nomeArquivo.js';
import Bloco from '../comum/Bloco.vue';
import Caixa from '../comum/Caixa.vue';

const ANEXOS = [
  ['nenhum', 'Nenhum (só o texto das conversas)'],
  ['enviados', 'Só os que eu enviei (podem ser a única cópia)'],
  ['todos', 'Todos os que estão neste aparelho'],
];

const { app } = usarApp();
const grupos = ref(null); // null = carregando (grupos e conversas diretas)
const nContatos = ref(0);
const erro = ref(null);
const escolha = reactive({ identidade: true, grupos: {}, anexos: 'enviados' });
const tamanho = ref(null); // { bytes, n, foraPorTamanho }
const senha1 = ref('');
const senha2 = ref('');
const gerando = ref(false);

onMounted(async () => {
  try {
    const r = await app.resumoParaBackup();
    escolha.grupos = Object.fromEntries(r.grupos.map((g) => [g.id, true]));
    grupos.value = r.grupos;
    nContatos.value = r.contatos;
  } catch (err) {
    erro.value = err.message;
  }
});

const escolhidos = () => Object.keys(escolha.grupos).filter((id) => escolha.grupos[id]);

// Recalcula o tamanho a cada mudança; ignora respostas de cálculos já superados.
let pedido = 0;
watch(
  () => [grupos.value, escolhidos().join(), escolha.anexos, !!senha1.value],
  async () => {
    if (!grupos.value) return;
    const meu = ++pedido;
    const ids = escolhidos();
    const log = grupos.value.filter((g) => ids.includes(g.id)).reduce((t, g) => t + g.bytes, 0);
    const an = await app.tamanhoAnexosBackup(ids, escolha.anexos, { cifrado: !!senha1.value });
    if (meu === pedido) tamanho.value = { bytes: log + an.bytes, n: an.n, foraPorTamanho: an.foraPorTamanho ?? 0 };
  },
);

async function gerar() {
  const ids = escolhidos();
  if (!escolha.identidade && !ids.length) return alert('Escolha ao menos a identidade ou um grupo.');
  if (senha1.value !== senha2.value) return alert('As senhas não conferem.');
  if (
    !senha1.value &&
    !confirm('Sem senha, QUALQUER pessoa com o arquivo lê suas conversas' + (escolha.identidade ? ' e vira você' : '') + '. Continuar sem senha?')
  ) {
    return;
  }
  const bytes = tamanho.value?.bytes ?? 0;
  if (bytes > 500 * 1024 * 1024 && !confirm(`O backup tem ${tamanhoLegivel(bytes)} e é montado na memória: em aparelhos com pouca memória pode falhar. Continuar?`)) {
    return;
  }
  gerando.value = true;
  try {
    const blob = await app.exportarBackupCompleto({ identidade: escolha.identidade, grupos: ids, anexos: escolha.anexos, senha: senha1.value });
    senha1.value = senha2.value = '';
    baixarBlob(nomeArquivo(app) + EXTENSAO, blob);
    app.pedirPersistencia().catch(() => {});
  } catch (err) {
    alert(`Não foi possível gerar o backup: ${err.message}`);
  } finally {
    gerando.value = false;
  }
}
</script>

<template>
  <Bloco titulo="Backup completo (arquivo)">
    <p class="ajuda">
      Um arquivo .faladai com sua identidade, o histórico inteiro dos grupos e das conversas diretas, seus contatos e, se quiser, os
      anexos. Serve para trocar de aparelho e também para recuperar um grupo em que ninguém mais tem as mensagens.
    </p>
    <p v-if="erro" class="aviso aviso-erro">{{ erro }}</p>
    <p v-else-if="!grupos" class="ajuda">Carregando…</p>
    <div v-else class="flex flex-col gap-2">
      <Caixa v-model="escolha.identidade" rotulo="Minha identidade (chave privada, apelido, foto, fundo e descrição)" />
      <div v-if="grupos.length" class="rotulo-secao mt-1.5">Grupos e conversas (convite e histórico completo):</div>
      <p v-else class="ajuda">Você ainda não está em nenhum grupo.</p>
      <Caixa v-for="g in grupos" :key="g.id" v-model="escolha.grupos[g.id]" :rotulo="`${g.nome ?? 'Sincronizando…'} — ${g.entradas} entrada(s)`" />
      <p v-if="nContatos" class="ajuda">Seus {{ nContatos }} contato(s) e o seu cartão de contato vão junto.</p>
      <div class="rotulo-secao mt-1.5">Anexos:</div>
      <label v-for="[valor, rotulo] in ANEXOS" :key="valor" class="flex cursor-pointer items-center gap-2 text-sm">
        <input v-model="escolha.anexos" type="radio" name="anexos-backup" :value="valor" class="size-4 flex-none accent-destaque" />
        <span>{{ rotulo }}</span>
      </label>
      <p v-if="tamanho" class="ajuda">
        Tamanho aproximado: {{ tamanhoLegivel(tamanho.bytes) }}{{ escolha.anexos === 'nenhum' ? '' : ` (${tamanho.n} anexo(s))` }}.
      </p>
      <p v-if="tamanho?.foraPorTamanho" class="aviso">
        Com senha, {{ tamanho.foraPorTamanho }} anexo(s) acima de {{ tamanhoLegivel(MAX_REGISTRO_CIFRADO) }} fica(m) fora do backup.
      </p>
      <form class="flex flex-col gap-2" @submit.prevent="gerar">
        <input v-model="senha1" type="password" class="campo" placeholder="Senha (recomendado)" autocomplete="new-password" />
        <input v-model="senha2" type="password" class="campo" placeholder="Repita a senha" autocomplete="new-password" />
        <button class="btn btn-md self-start" :disabled="gerando">{{ gerando ? 'Gerando…' : 'Gerar arquivo de backup' }}</button>
      </form>
    </div>
  </Bloco>
</template>
