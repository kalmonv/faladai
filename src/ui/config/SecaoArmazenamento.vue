<script setup>
import { computed, onMounted, ref, shallowRef } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { agir, tamanhoLegivel } from '../util.js';
import Bloco from '../comum/Bloco.vue';
import Interruptor from '../comum/Interruptor.vue';
import Persistencia from './Persistencia.vue';

const { app } = usarApp();
const info = shallowRef(null);
const atualizar = async () => (info.value = await app.infoArmazenamento());
onMounted(atualizar);

const pct = computed(() => {
  const i = info.value;
  return i?.uso != null && i.cota ? Math.min(100, (i.uso / i.cota) * 100) : null;
});

function limpar() {
  const { baixados, bytesBaixados } = info.value.arquivos;
  agir(async () => {
    await app.limparArquivosBaixados();
    await atualizar();
  }, `Apagar ${baixados} arquivo(s) baixado(s) (${tamanhoLegivel(bytesBaixados)})?`);
}

const autoBaixar = doApp(() => app.config.get('autoBaixarMidia'));
const limite = ref(app.config.get('limiteAutoBaixarMB'));
function mudarLimite() {
  const v = Math.max(1, Math.min(100, Math.round(Number(limite.value) || 25)));
  limite.value = v;
  app.config.definir({ limiteAutoBaixarMB: v });
}
</script>

<template>
  <Bloco titulo="Espaço usado">
    <p v-if="!info" class="ajuda">Verificando…</p>
    <template v-else>
      <p v-if="info.uso != null">{{ tamanhoLegivel(info.uso) }} usados de {{ tamanhoLegivel(info.cota ?? 0) }} disponíveis para o app.</p>
      <p v-else class="ajuda">Este navegador não informa o espaço usado.</p>
      <div v-if="pct != null" class="medidor">
        <div class="medidor-nivel" :style="{ width: `${pct.toFixed(1)}%` }" />
      </div>
    </template>
  </Bloco>

  <Bloco titulo="Arquivos">
    <template v-if="info">
      <p>
        {{ info.arquivos.total }} arquivo(s), {{ tamanhoLegivel(info.arquivos.bytes) }} — dos quais {{ info.arquivos.baixados }} baixado(s) de
        outros ({{ tamanhoLegivel(info.arquivos.bytesBaixados) }}).
      </p>
      <p class="ajuda">
        Limpar remove só os arquivos que você baixou: dá para baixar de novo de quem estiver online. Os que você enviou ficam, pois podem ser a
        única cópia.
      </p>
      <button type="button" class="btn btn-perigo btn-md self-start" :disabled="!info.arquivos.baixados" @click="limpar">
        Limpar arquivos baixados
      </button>
    </template>
  </Bloco>

  <Bloco titulo="Download automático">
    <Interruptor
      :ligado="autoBaixar"
      rotulo="Baixar imagens, áudios e vídeos automaticamente"
      descricao='Desligado, cada anexo mostra um botão "Baixar". Outros tipos de arquivo nunca baixam sozinhos.'
      :ao-mudar="(v) => app.config.definir({ autoBaixarMidia: v })"
    />
    <label class="flex w-full flex-col gap-1.5 text-[13px] text-texto-fraco">
      <span>Limite para baixar sozinho (MB)</span>
      <input v-model="limite" type="number" min="1" max="100" step="1" class="campo w-[100px] text-texto" @change="mudarLimite" />
    </label>
  </Bloco>

  <Persistencia />
</template>
