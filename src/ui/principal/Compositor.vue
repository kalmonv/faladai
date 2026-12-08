<script setup>
// Campo de mensagem: texto, anexos (botão, colar ou soltar), resposta a uma mensagem.
// Enter envia; Shift+Enter quebra linha; Esc cancela a resposta.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { usarApp } from '../contexto.js';
import { campoMensagem, composicao, nav, responder, tela } from '../estado-ui.js';
import { agir, nomeNoGrupo, tamanhoLegivel } from '../util.js';

const props = defineProps({ g: { type: Object, default: null }, canal: { type: Object, default: null } });
const { app } = usarApp();

const texto = ref('');
const pendentes = shallowRef([]);
const campo = ref(null);
const seletor = ref(null);

// Identidade restaurada de backup: só pode publicar depois de sincronizar (ver App.restaurarIdentidade).
const aguardando = computed(() => !!props.g?.precisaSync);
const ativo = computed(() => !!props.canal && !props.canal.apagado && !aguardando.value && props.g?.meuStatus === 'aceito');
const dica = computed(() =>
  aguardando.value
    ? 'Aguardando sincronizar com um membro do grupo para poder enviar…'
    : props.canal
      ? `Conversar em #${props.canal.nome}`
      : 'Escolha um canal',
);
const respondendo = computed(() => {
  const id = composicao.respondendo;
  const m = id && props.g?.estado.msgPorId.get(id);
  return m ? { autor: nomeNoGrupo(props.g.estado, m.autor) } : null;
});

// Trocar de grupo ou canal descarta anexos e resposta em andamento.
watch(
  () => [nav.grupo, nav.canal],
  () => {
    pendentes.value = [];
    responder(null);
  },
);

onMounted(() => (campoMensagem.value = campo.value));
onBeforeUnmount(() => campoMensagem.value === campo.value && (campoMensagem.value = null));

function adicionarPendentes(arquivos) {
  if (!ativo.value || !arquivos.length) return;
  pendentes.value = [...pendentes.value, ...arquivos];
  campo.value?.focus();
}
defineExpose({ adicionarPendentes });

function remover(i) {
  pendentes.value = pendentes.value.filter((_, j) => j !== i);
}

function aoEscolher(ev) {
  adicionarPendentes([...ev.target.files]);
  ev.target.value = '';
}

function aoColar(ev) {
  const arquivos = [...(ev.clipboardData?.files ?? [])];
  if (arquivos.length) {
    ev.preventDefault();
    adicionarPendentes(arquivos);
  }
}

function aoTeclar(ev) {
  // No celular, Enter quebra a linha (como nos apps de mensagem) e envia-se pelo botão ➤.
  if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && !tela.toque) {
    ev.preventDefault();
    enviar();
  } else if (ev.key === 'Escape' && composicao.respondendo) {
    responder(null);
  }
}

async function enviar() {
  const t = texto.value.trim();
  const arquivos = pendentes.value;
  if ((!t && !arquivos.length) || !ativo.value) return;
  const grupo = props.g.id;
  const canal = props.canal.id;
  const respondeA = composicao.respondendo ?? undefined;
  texto.value = '';
  pendentes.value = [];
  responder(null);
  await agir(() => app.enviarMensagem(grupo, canal, t, { arquivos, respondeA }));
}

const liberar = () =>
  agir(
    () => app.liberarEnvio(props.g.id),
    'Se esta identidade publicou algo neste grupo depois do backup (em outro aparelho), as mensagens novas daqui podem ser descartadas pelos outros. Liberar o envio?',
  );
</script>

<template>
  <form class="flex-none px-2 pb-3 md:px-4 md:pb-6" @submit.prevent="enviar">
    <div v-if="aguardando" class="mb-2 flex items-center gap-3 rounded-lg bg-alerta/10 px-3 py-2 text-[13px] text-alerta">
      <span class="flex-1">Identidade restaurada: para não repetir a numeração das suas mensagens, o envio espera um membro do grupo ficar online.</span>
      <button
        type="button"
        class="btn btn-sec flex-none"
        title="Use se ninguém mais do grupo vai aparecer (ex.: você recuperou o grupo sozinho de um backup completo)"
        @click="liberar"
      >
        Liberar mesmo assim
      </button>
    </div>

    <div v-if="respondendo" class="-mb-1 flex items-center justify-between rounded-t-lg bg-fundo-1 px-3 py-2 pb-3 text-sm text-texto-fraco">
      <span>Respondendo a <strong class="text-texto">{{ respondendo.autor }}</strong></span>
      <button type="button" class="text-lg hover:text-texto" title="Cancelar resposta (Esc)" @click="responder(null)">×</button>
    </div>

    <div v-if="pendentes.length" class="flex flex-wrap gap-2 pb-2">
      <div v-for="(f, i) in pendentes" :key="i" class="flex max-w-[260px] items-center gap-2 rounded-md bg-fundo-1 px-2.5 py-1.5 text-[13px]">
        <span class="reticencias">📎 {{ f.name }}</span>
        <small class="flex-none text-texto-fraco">{{ tamanhoLegivel(f.size) }}</small>
        <button type="button" class="text-base text-texto-fraco hover:text-perigo" title="Remover" @click="remover(i)">×</button>
      </div>
    </div>

    <div class="flex items-end rounded-lg bg-fundo-3">
      <button
        type="button"
        class="m-2.5 grid size-6 flex-none place-items-center rounded-full bg-texto-fraco text-lg leading-none font-bold text-fundo-3 hover:bg-texto disabled:cursor-default disabled:opacity-30 disabled:hover:bg-texto-fraco"
        title="Anexar arquivos"
        :disabled="!ativo"
        @click="seletor.click()"
      >
        +
      </button>
      <input ref="seletor" type="file" multiple hidden @change="aoEscolher" />
      <textarea
        ref="campo"
        v-model="texto"
        rows="1"
        class="field-sizing-content max-h-[50vh] min-w-0 flex-1 resize-none bg-transparent py-3 pr-4 outline-none placeholder:text-texto-fraco/70 disabled:cursor-not-allowed"
        :placeholder="dica"
        :disabled="!ativo"
        maxlength="4000"
        @keydown="aoTeclar"
        @paste="aoColar"
      />
      <button
        v-if="tela.toque"
        type="button"
        class="m-1.5 grid size-9 flex-none place-items-center rounded-full bg-destaque text-white disabled:opacity-30"
        title="Enviar"
        :disabled="!ativo || (!texto.trim() && !pendentes.length)"
        @pointerdown.prevent
        @click="enviar"
      >
        ➤
      </button>
    </div>
  </form>
</template>
