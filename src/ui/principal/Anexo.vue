<script setup>
// Um anexo de mensagem: imagem, vídeo, áudio ou cartão de arquivo. Busca no banco local;
// se não houver, baixa de quem estiver online (sozinho, se for mídia pequena e a config permitir).
import { onMounted, ref } from 'vue';
import { usarApp } from '../contexto.js';
import { tamanhoLegivel } from '../util.js';

// Object URLs por hash, compartilhados entre mensagens (vivem enquanto a página estiver aberta).
const urls = new Map();
const urlDe = (hash, blob) => {
  if (!urls.has(hash)) urls.set(hash, URL.createObjectURL(blob));
  return urls.get(hash);
};

const props = defineProps({ a: { type: Object, required: true }, grupoId: { type: String, required: true } });
const { app } = usarApp();

const tipo = props.a.mime.split('/')[0];
const midia = ['image', 'video', 'audio'].includes(tipo);
const fase = ref('carregando'); // carregando | baixar | baixando | erro | pronto
const progresso = ref('');
const erro = ref('');
const url = ref(null);

function mostrar(blob) {
  url.value = urlDe(props.a.hash, blob);
  fase.value = 'pronto';
}

async function baixar() {
  fase.value = 'baixando';
  progresso.value = 'Procurando quem tem o arquivo…';
  try {
    mostrar(
      await app.obterArquivo(props.grupoId, props.a, (recebido, total) => {
        progresso.value = `Baixando ${total ? Math.floor((recebido / total) * 100) : '?'}%`;
      }),
    );
  } catch (err) {
    erro.value = err.message;
    fase.value = 'erro';
  }
}

onMounted(async () => {
  if (urls.has(props.a.hash)) {
    url.value = urls.get(props.a.hash);
    fase.value = 'pronto';
    return;
  }
  const local = await app.arquivoLocal(props.a.hash);
  if (local) return mostrar(local.blob);
  const automatico = midia && app.config.get('autoBaixarMidia') && props.a.tamanho <= app.config.get('limiteAutoBaixarMB') * 1024 * 1024;
  if (automatico) baixar();
  else fase.value = 'baixar';
});
</script>

<template>
  <!-- Nunca abrimos o blob numa aba (target=_blank): um SVG/HTML malicioso rodaria com a origem do app.
       "Salvar" usa o atributo download, que só baixa. -->
  <img
    v-if="fase === 'pronto' && tipo === 'image'"
    :src="url"
    :alt="a.nome"
    loading="lazy"
    class="block max-h-[300px] max-w-[min(400px,100%)] rounded-2xl border border-borda"
  />
  <video
    v-else-if="fase === 'pronto' && tipo === 'video'"
    :src="url"
    controls
    preload="metadata"
    class="block max-h-[300px] max-w-[min(400px,100%)] rounded-2xl border border-borda"
  />
  <div v-else class="max-w-full">
    <div class="vidro-forte flex w-[min(400px,100%)] items-center gap-3 rounded-2xl p-2.5">
      <!-- ícone em degradê com as cores do espaço -->
      <span class="grid size-10 flex-none place-items-center rounded-xl bg-linear-to-br from-[var(--a3)] to-[var(--a1)] text-xl text-white">
        <span :class="tipo === 'image' ? 'icon-[lucide--image]' : tipo === 'video' ? 'icon-[lucide--film]' : tipo === 'audio' ? 'icon-[lucide--music]' : 'icon-[lucide--file]'"></span>
      </span>
      <div class="min-w-0 flex-1">
        <div class="truncate font-medium">{{ a.nome }}</div>
        <small class="text-texto-fraco">{{ tamanhoLegivel(a.tamanho) }}</small>
      </div>
      <small v-if="fase === 'baixando'" class="text-texto-fraco">{{ progresso }}</small>
      <button v-else-if="fase === 'baixar'" type="button" class="btn" @click="baixar">Baixar</button>
      <button v-else-if="fase === 'erro'" type="button" class="btn" :title="erro" @click="baixar">Tentar de novo</button>
      <a v-else-if="fase === 'pronto' && tipo !== 'audio'" class="btn" :href="url" :download="a.nome">Salvar</a>
    </div>
    <audio v-if="fase === 'pronto' && tipo === 'audio'" :src="url" controls class="mt-1 block w-[min(400px,100%)]" />
  </div>
</template>
