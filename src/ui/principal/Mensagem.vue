<script setup>
import { computed } from 'vue';
import { usarApp } from '../contexto.js';
import { abrirSeletorEmoji, irParaMensagem, msgAtiva, pedirTexto, responder, tela } from '../estado-ui.js';
import { ehAdmin } from '../../core/estado.js';
import { mencionaA, textoSimples, paraEdicao, deEdicao } from '../../core/mencoes.js';
import TextoFormatado from '../comum/TextoFormatado.vue';
import { agir, hora, nomeNoGrupo } from '../util.js';
import Avatar from '../comum/Avatar.vue';
import Anexo from './Anexo.vue';

const props = defineProps({
  m: { type: Object, required: true },
  citada: { type: Object, default: null },
  agrupada: Boolean,
  g: { type: Object, required: true },
  piscar: Boolean,
  novas: Boolean, // primeira mensagem não lida: mostra a linha "Novas mensagens" antes
});
const { app } = usarApp();

const estado = computed(() => props.g.estado);
const nome = (pub) => nomeNoGrupo(estado.value, pub);
const minha = computed(() => props.m.autor === app.eu);
const podeApagar = computed(() => minha.value || ehAdmin(estado.value, app.eu));
// Menção a mim (ou resposta a uma mensagem minha): fundo destacado.
const mencionaMe = computed(() => mencionaA(props.m, app.eu, props.citada));
const souAdmin = computed(() => ehAdmin(estado.value, app.eu));
const reacoes = computed(() =>
  [...props.m.reacoes].map(([emoji, quem]) => ({ emoji, n: quem.size, minha: quem.has(app.eu), quem: [...quem].map(nome).join(', ') })),
);
const resumoCitada = computed(() => {
  const c = props.citada;
  if (!c) return '';
  if (c.apagado) return 'mensagem original apagada';
  return textoSimples(c.texto, nome) || (c.anexos.length ? `📎 ${c.anexos[0].nome}` : '');
});

const reagir = (emoji) => agir(() => app.alternarReacao(props.g.id, props.m.id, emoji));
const escolherReacao = (ev) => {
  msgAtiva.value = null;
  abrirSeletorEmoji(ev.currentTarget, reagir);
};

// Tela de toque: tocar na mensagem mostra/esconde as ações (no desktop elas aparecem no hover).
const acoesAbertas = computed(() => msgAtiva.value === props.m.id);
function aoTocar(ev) {
  if (!tela.toque || props.m.apagado || ev.target.closest('button, a, video, audio, input, [data-sem-acoes]')) return;
  msgAtiva.value = acoesAbertas.value ? null : props.m.id;
}
function responderEsta() {
  msgAtiva.value = null;
  responder(props.m);
}

async function editar() {
  msgAtiva.value = null;
  // As menções aparecem como @apelido no campo e voltam a ser <@chave> ao salvar.
  const { texto: valor, mapa } = paraEdicao(props.m.texto, nome);
  const editado = await pedirTexto('Editar mensagem', { valor, botao: 'Salvar' });
  const texto = editado && deEdicao(editado, mapa);
  if (texto && texto !== props.m.texto) agir(() => app.publicar(props.g.id, 'msg.editar', { alvo: props.m.id, texto }));
}

function fixar() {
  msgAtiva.value = null;
  const fixa = !props.m.fixada;
  agir(() => app.fixarMensagem(props.g.id, props.m.id, fixa), fixa ? null : 'Desafixar esta mensagem?');
}

const apagar = () => {
  msgAtiva.value = null;
  agir(() => app.publicar(props.g.id, 'msg.apagar', { alvo: props.m.id }), 'Apagar esta mensagem?');
};
</script>

<template>
  <div v-if="novas" class="mx-3 mt-3 flex items-center gap-2 md:mx-4" role="separator">
    <span class="h-px flex-1 bg-perigo" />
    <span class="rounded bg-perigo px-1.5 text-[11px] font-bold text-white">NOVAS</span>
  </div>
  <div
    :data-id="m.id"
    class="group relative py-1 pr-3 md:pr-4"
    :class="[
      agrupada ? 'pl-[64px] md:pl-[72px]' : 'mt-3 pl-3 md:pl-4',
      mencionaMe
        ? 'bg-mencao shadow-[inset_2px_0_0_var(--color-alerta)] hover:bg-mencao-hover'
        : acoesAbertas
          ? 'bg-hover-msg'
          : 'hover:bg-hover-msg',
      piscar && 'animate-piscar',
    ]"
    @click="aoTocar"
  >
    <!-- citação da mensagem respondida -->
    <div
      v-if="citada"
      class="mb-1 ml-[18px] flex min-w-0 cursor-pointer items-center gap-1.5 pl-9 text-[13px] text-texto-fraco hover:text-texto"
      title="Ir para a mensagem"
      data-sem-acoes
      @click="irParaMensagem(g.id, m.canal, citada.id)"
    >
      <span class="-mr-1 h-2.5 w-8 flex-none self-end rounded-tl-md border-t-2 border-l-2 border-linha" />
      <Avatar :pub="citada.autor" :nome="nome(citada.autor)" :grupo="g.id" tamanho="size-4 text-[8px]" />
      <strong class="flex-none font-semibold text-texto">{{ nome(citada.autor) }}</strong>
      <span class="reticencias" :class="citada.apagado && 'italic'">{{ resumoCitada }}</span>
    </div>

    <div class="flex gap-3 md:gap-4">
      <Avatar v-if="!agrupada" :pub="m.autor" :nome="nome(m.autor)" :grupo="g.id" />
      <div class="min-w-0 flex-1">
        <div v-if="!agrupada" class="flex items-baseline gap-2">
          <strong class="font-semibold">{{ nome(m.autor) }}</strong>
          <span class="text-xs text-texto-fraco">{{ hora(m.hlc) }}</span>
          <span v-if="m.fixada" class="icon-[lucide--pin] text-xs" title="Mensagem fixada"></span>
        </div>
        <div v-if="m.apagado" class="text-texto-fraco italic">mensagem apagada</div>
        <div v-else-if="m.texto" class="break-words whitespace-pre-wrap">
          <span v-if="agrupada && m.fixada" class="icon-[lucide--pin] mr-1 text-xs" title="Mensagem fixada"></span>
          <TextoFormatado :texto="m.texto" :nome-de="nome" :eu="app.eu" /><span v-if="m.editado" class="text-[11px] text-texto-fraco"> (editado)</span>
        </div>
        <div v-if="m.anexos.length" class="mt-1 flex flex-col gap-1.5">
          <Anexo v-for="a in m.anexos" :key="a.hash" :a="a" :grupo-id="g.id" />
        </div>
        <div v-if="reacoes.length" class="mt-1 flex flex-wrap gap-1">
          <button
            v-for="r in reacoes"
            :key="r.emoji"
            type="button"
            class="flex items-center gap-1 rounded-lg border px-1.5 py-0.5"
            :class="r.minha ? 'border-destaque bg-reacao-minha' : 'border-transparent bg-fundo-1 hover:border-linha'"
            :title="r.quem"
            @click="reagir(r.emoji)"
          >
            <span>{{ r.emoji }}</span>
            <span class="text-[13px] font-semibold" :class="r.minha ? 'text-destaque-claro' : 'text-texto-fraco'">{{ r.n }}</span>
          </button>
          <button
            type="button"
            class="rounded-lg border border-transparent bg-fundo-1 px-2 py-0.5 text-texto-fraco opacity-0 group-hover:opacity-100 hover:border-linha focus-visible:opacity-100 toque:opacity-100"
            title="Adicionar reação"
            @click="escolherReacao"
          >
            <span class="icon-[lucide--smile-plus]"></span>
          </button>
        </div>
      </div>
    </div>

    <div
      v-if="!m.apagado"
      class="absolute -top-4 right-3 z-10 overflow-hidden rounded-md border border-fundo-0 bg-fundo-2 shadow md:right-4"
      :class="acoesAbertas ? 'flex' : 'hidden group-focus-within:flex group-hover:flex'"
    >
      <button type="button" class="px-2 py-1 hover:bg-fundo-3 toque:px-3 toque:py-2" title="Reagir" @click="escolherReacao"><span class="icon-[lucide--smile-plus]"></span></button>
      <button type="button" class="px-2 py-1 hover:bg-fundo-3 toque:px-3 toque:py-2" title="Responder" @click="responderEsta"><span class="icon-[lucide--reply]"></span></button>
      <button v-if="minha && m.texto" type="button" class="px-2 py-1 hover:bg-fundo-3 toque:px-3 toque:py-2" title="Editar" @click="editar"><span class="icon-[lucide--pencil]"></span></button>
      <button
        v-if="souAdmin"
        type="button"
        class="px-2 py-1 hover:bg-fundo-3 toque:px-3 toque:py-2"
        :title="m.fixada ? 'Desafixar' : 'Fixar'"
        @click="fixar"
      >
        <span class="icon-[lucide--pin]"></span>
      </button>
      <button v-if="podeApagar" type="button" class="px-2 py-1 hover:bg-fundo-3 toque:px-3 toque:py-2" title="Apagar" @click="apagar"><span class="icon-[lucide--trash-2]"></span></button>
    </div>
  </div>
</template>
