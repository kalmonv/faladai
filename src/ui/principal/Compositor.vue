<script setup>
// Campo de mensagem: texto, anexos (botão, colar ou soltar), resposta a uma mensagem.
// Enter envia; Shift+Enter quebra linha; Esc cancela a resposta.
// "@" abre a lista de membros para mencionar: no campo aparece "@apelido", e ao enviar vira "<@chave>".
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { campoMensagem, composicao, nav, responder, tela } from '../estado-ui.js';
import { agir, nomeNoGrupo, tamanhoLegivel } from '../util.js';
import { membrosPorStatus } from '../../core/estado.js';
import { deEdicao } from '../../core/mencoes.js';
import Avatar from '../comum/Avatar.vue';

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
      ? props.g?.dm
        ? `Mensagem para ${props.g.nome}`
        : `Conversar em #${props.canal.nome}`
      : 'Escolha um canal',
);
const respondendo = computed(() => {
  const id = composicao.respondendo;
  const m = id && props.g?.estado.msgPorId.get(id);
  return m ? { autor: nomeNoGrupo(props.g.estado, m.autor) } : null;
});

// Trocar de grupo ou canal descarta anexos, resposta e menções em andamento.
watch(
  () => [nav.grupo, nav.canal],
  () => {
    pendentes.value = [];
    responder(null);
    mencoes.clear();
    sugestao.value = null;
  },
);

// ---- "Fulano está digitando…" ----
const digitando = doApp(() => {
  if (!props.g || !props.canal) return '';
  const nomes = app.quemDigita(props.g.id, props.canal.id).map((pub) => nomeNoGrupo(props.g.estado, pub));
  if (!nomes.length) return '';
  if (nomes.length === 1) return `${nomes[0]} está digitando…`;
  if (nomes.length <= 3) return `${nomes.slice(0, -1).join(', ')} e ${nomes.at(-1)} estão digitando…`;
  return 'Várias pessoas estão digitando…';
});

// ---- menções ----
const mencoes = new Map(); // apelido inserido -> chave (para virar <@chave> ao enviar)
const sugestao = ref(null); // { inicio, busca } enquanto se digita "@algo"
const escolhida = ref(0);
const normalizar = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const candidatos = computed(() => {
  if (!sugestao.value || !props.g) return [];
  const q = normalizar(sugestao.value.busca);
  return membrosPorStatus(props.g.estado)
    .aceito.filter((m) => m.pub !== app.eu)
    .map((m) => ({ pub: m.pub, nome: nomeNoGrupo(props.g.estado, m.pub) }))
    .filter((m) => normalizar(m.nome).includes(q))
    // Quem começa com o que foi digitado vem primeiro; depois, ordem alfabética.
    .sort((a, b) => normalizar(b.nome).startsWith(q) - normalizar(a.nome).startsWith(q) || a.nome.localeCompare(b.nome))
    .slice(0, 8);
});

/** Procura "@algo" logo antes do cursor. */
function verificarMencao() {
  const el = campo.value;
  if (!el) return;
  const antes = texto.value.slice(0, el.selectionStart);
  const m = /(^|s)@([^s@]{0,32})$/u.exec(antes);
  sugestao.value = m ? { inicio: antes.length - m[2].length - 1, busca: m[2] } : null;
  escolhida.value = 0;
}

async function mencionar(c) {
  const el = campo.value;
  const { inicio } = sugestao.value;
  const fim = el.selectionStart;
  const inserir = `@${c.nome} `;
  texto.value = texto.value.slice(0, inicio) + inserir + texto.value.slice(fim);
  mencoes.set(c.nome, c.pub);
  sugestao.value = null;
  await nextTick();
  el.focus();
  el.selectionStart = el.selectionEnd = inicio + inserir.length;
}

function aoDigitar() {
  verificarMencao();
  if (texto.value.trim() && props.g && props.canal) app.anunciarDigitando(props.g.id, props.canal.id);
}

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
  if (candidatos.value.length) {
    const n = candidatos.value.length;
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      escolhida.value = (escolhida.value + (ev.key === 'ArrowDown' ? 1 : n - 1)) % n;
      return;
    }
    if ((ev.key === 'Enter' && !ev.shiftKey) || ev.key === 'Tab') {
      ev.preventDefault();
      return mencionar(candidatos.value[escolhida.value]);
    }
    if (ev.key === 'Escape') {
      ev.stopPropagation();
      sugestao.value = null;
      return;
    }
  }
  // No celular, Enter quebra a linha (como nos apps de mensagem) e envia-se pelo botão de enviar.
  if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && !tela.toque) {
    ev.preventDefault();
    enviar();
  } else if (ev.key === 'Escape' && composicao.respondendo) {
    responder(null);
  }
}

async function enviar() {
  const t = deEdicao(texto.value.trim(), mencoes);
  const arquivos = pendentes.value;
  if ((!t && !arquivos.length) || !ativo.value) return;
  const grupo = props.g.id;
  const canal = props.canal.id;
  const respondeA = composicao.respondendo ?? undefined;
  texto.value = '';
  pendentes.value = [];
  mencoes.clear();
  sugestao.value = null;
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
  <form class="relative flex-none px-2 pb-1 md:px-3 md:pb-2" @submit.prevent="enviar">
    <!-- sugestões de menção -->
    <div
      v-if="candidatos.length"
      class="popup absolute inset-x-2 bottom-full z-10 mb-1.5 md:inset-x-3"
      role="listbox"
    >
      <div class="popup-titulo">Membros</div>
      <button
        v-for="(c, i) in candidatos"
        :key="c.pub"
        type="button"
        role="option"
        :aria-selected="i === escolhida"
        class="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left"
        :class="i === escolhida ? 'bg-fundo-4 text-texto' : 'hover:bg-hover-msg'"
        @pointerdown.prevent
        @click="mencionar(c)"
      >
        <Avatar :pub="c.pub" :nome="c.nome" :grupo="g.id" tamanho="size-6 text-[10px]" />
        <span class="reticencias">{{ c.nome }}</span>
      </button>
    </div>

    <div v-if="aguardando" class="mb-2 flex items-center gap-3 rounded-xl bg-alerta/10 px-3 py-2 text-[13px] text-alerta">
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

    <div v-if="respondendo" class="mb-1.5 flex items-center justify-between rounded-xl border border-borda bg-fundo-0 px-3 py-1.5 text-sm text-texto-fraco">
      <span class="flex items-center gap-1.5">
        <span class="icon-[lucide--corner-up-left]"></span>
        <span>Respondendo a <strong class="text-texto">{{ respondendo.autor }}</strong></span>
      </span>
      <button type="button" class="text-lg hover:text-texto" title="Cancelar resposta (Esc)" @click="responder(null)"><span class="icon-[lucide--x]"></span></button>
    </div>

    <div v-if="pendentes.length" class="flex flex-wrap gap-2 pb-2">
      <div v-for="(f, i) in pendentes" :key="i" class="flex max-w-[260px] items-center gap-2 rounded-xl border border-borda bg-fundo-0 px-2.5 py-1.5 text-[13px]">
        <span class="icon-[lucide--paperclip] flex-none"></span>
        <span class="reticencias">{{ f.name }}</span>
        <small class="flex-none text-texto-fraco">{{ tamanhoLegivel(f.size) }}</small>
        <button type="button" class="text-base text-texto-fraco hover:text-perigo" title="Remover" @click="remover(i)"><span class="icon-[lucide--x]"></span></button>
      </div>
    </div>

    <!-- Campo de vidro; ganha um halo na cor de destaque quando está em foco. -->
    <div
      class="vidro-forte flex items-end rounded-2xl transition-shadow focus-within:border-[color-mix(in_oklab,var(--destaque)_70%,white)] focus-within:shadow-[0_0_0_4px_color-mix(in_oklab,var(--destaque)_22%,transparent),inset_0_1px_0_var(--brilho)]"
    >
      <button
        type="button"
        class="m-1.5 grid size-9 flex-none place-items-center rounded-xl text-xl text-texto-fraco transition-colors hover:bg-fundo-4 hover:text-texto disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
        title="Anexar arquivos"
        :disabled="!ativo"
        @click="seletor.click()"
      >
        <span class="icon-[lucide--circle-plus]"></span>
      </button>
      <input ref="seletor" type="file" multiple hidden @change="aoEscolher" />
      <textarea
        ref="campo"
        v-model="texto"
        rows="1"
        class="field-sizing-content max-h-[50vh] min-w-0 flex-1 resize-none bg-transparent py-3 pr-4 pl-1 outline-none placeholder:text-texto-fraco/80 disabled:cursor-not-allowed"
        :placeholder="dica"
        :disabled="!ativo"
        maxlength="4000"
        @keydown="aoTeclar"
        @input="aoDigitar"
        @click="verificarMencao"
        @blur="sugestao = null"
        @paste="aoColar"
      />
      <button
        v-if="tela.toque"
        type="button"
        class="m-1.5 grid size-9 flex-none place-items-center rounded-xl bg-destaque text-white shadow-[0_4px_14px_-4px_var(--destaque)] disabled:opacity-30 disabled:shadow-none"
        title="Enviar"
        :disabled="!ativo || (!texto.trim() && !pendentes.length)"
        @pointerdown.prevent
        @click="enviar"
      >
        <span class="icon-[lucide--send-horizontal]"></span>
      </button>
    </div>
    <!-- Altura fixa: a linha não faz o campo pular quando alguém começa/para de digitar. -->
    <div class="h-4 truncate px-2 pt-0.5 text-xs text-texto-fraco" aria-live="polite">
      <template v-if="digitando"><span class="font-semibold">{{ digitando }}</span></template>
    </div>
  </form>
</template>
