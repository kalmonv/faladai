<script setup>
import { computed } from 'vue';
import { usarApp } from '../contexto.js';
import { abrirPerfil, abrirSeletorEmoji, irParaMensagem, msgAtiva, pedirTexto, responder, tela } from '../estado-ui.js';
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
  <div v-if="novas" class="mx-3 mt-4 flex items-center gap-2 md:mx-4" role="separator">
    <span class="h-px flex-1 bg-perigo/60" />
    <span class="rounded-full bg-perigo px-2 py-px text-[10px] font-bold tracking-wider text-white">NOVAS</span>
    <span class="h-px flex-1 bg-perigo/60" />
  </div>
  <!-- Balões: os dos outros à esquerda (com avatar), os meus à direita (na cor de destaque, sem avatar).
       Agrupada = mesma pessoa em seguida: sem avatar/nome, balão colado ao anterior. -->
  <div
    :data-id="m.id"
    class="group relative px-3 md:px-4"
    :class="[agrupada ? 'pt-0.5' : 'pt-3', acoesAbertas && 'bg-hover-msg', piscar && 'animate-piscar']"
    @click="aoTocar"
  >
    <div class="flex gap-2.5" :class="minha && 'flex-row-reverse'">
      <template v-if="!minha">
        <button v-if="!agrupada" type="button" class="h-fit flex-none rounded-full" :title="`Perfil de ${nome(m.autor)}`" @click.stop="abrirPerfil(m.autor, { grupo: g.id })">
          <Avatar :pub="m.autor" :nome="nome(m.autor)" :grupo="g.id" tamanho="size-9 text-sm" />
        </button>
        <div v-else class="w-9 flex-none" />
      </template>

      <div class="flex max-w-[min(85%,640px)] min-w-0 flex-col gap-1 md:max-w-[min(75%,640px)]" :class="minha ? 'items-end' : 'items-start'">
        <div v-if="!agrupada" class="flex items-baseline gap-2 px-1">
          <button v-if="!minha" type="button" class="text-sm font-semibold hover:underline" @click.stop="abrirPerfil(m.autor, { grupo: g.id })">{{ nome(m.autor) }}</button>
          <span class="text-[11px] text-texto-fraco">{{ hora(m.hlc) }}</span>
          <span v-if="m.fixada" class="icon-[lucide--pin] text-xs text-texto-fraco" title="Mensagem fixada"></span>
        </div>

        <!-- citação da mensagem respondida -->
        <button
          v-if="citada"
          type="button"
          class="flex max-w-full min-w-0 items-center gap-1.5 rounded-xl border border-borda bg-fundo-0 px-2.5 py-1 text-[13px] text-texto-fraco hover:text-texto"
          title="Ir para a mensagem"
          data-sem-acoes
          @click="irParaMensagem(g.id, m.canal, citada.id)"
        >
          <span class="icon-[lucide--corner-up-left] flex-none"></span>
          <Avatar :pub="citada.autor" :nome="nome(citada.autor)" :grupo="g.id" tamanho="size-4 text-[8px]" sem-anel />
          <strong class="flex-none font-semibold text-texto">{{ nome(citada.autor) }}</strong>
          <span class="reticencias" :class="citada.apagado && 'italic'">{{ resumoCitada }}</span>
        </button>

        <div v-if="m.apagado" class="rounded-2xl border border-dashed border-linha px-3.5 py-2 text-sm text-texto-fraco italic">mensagem apagada</div>
        <div
          v-else-if="m.texto"
          class="max-w-full rounded-2xl px-3.5 py-2 break-words whitespace-pre-wrap"
          :class="[
            minha
              ? 'balao-meu bg-linear-to-br from-[var(--destaque)] to-[color-mix(in_oklab,var(--destaque)_70%,var(--a2))] text-white shadow-[0_6px_18px_-8px_var(--destaque)]'
              : mencionaMe
                ? 'vidro-forte border-alerta/50 bg-[color-mix(in_oklab,var(--color-alerta)_14%,var(--f3))]'
                : 'vidro-forte',
            !agrupada && !citada && (minha ? 'rounded-tr-md' : 'rounded-tl-md'),
          ]"
        >
          <span v-if="agrupada && m.fixada" class="icon-[lucide--pin] mr-1 text-xs" title="Mensagem fixada"></span>
          <TextoFormatado :texto="m.texto" :nome-de="nome" :eu="app.eu" /><span v-if="m.editado" class="text-[11px] text-texto-fraco"> (editado)</span>
        </div>

        <div v-if="m.anexos.length" class="flex max-w-full flex-col gap-1.5" :class="minha ? 'items-end' : 'items-start'">
          <Anexo v-for="a in m.anexos" :key="a.hash" :a="a" :grupo-id="g.id" />
        </div>

        <div v-if="reacoes.length" class="flex flex-wrap gap-1" :class="minha && 'justify-end'">
          <button
            v-for="r in reacoes"
            :key="r.emoji"
            type="button"
            class="flex items-center gap-1 rounded-full border px-2 py-0.5 transition-colors"
            :class="r.minha ? 'border-destaque bg-reacao-minha' : 'border-borda bg-fundo-0 hover:border-linha'"
            :title="r.quem"
            @click="reagir(r.emoji)"
          >
            <span>{{ r.emoji }}</span>
            <span class="text-xs font-semibold" :class="r.minha ? 'text-destaque-claro' : 'text-texto-fraco'">{{ r.n }}</span>
          </button>
          <button
            type="button"
            class="rounded-full border border-borda bg-fundo-0 px-2 py-0.5 text-texto-fraco opacity-0 group-hover:opacity-100 hover:border-linha focus-visible:opacity-100 toque:opacity-100"
            title="Adicionar reação"
            @click="escolherReacao"
          >
            <span class="icon-[lucide--smile-plus]"></span>
          </button>
        </div>
      </div>
    </div>

    <!-- Ações: aparecem no hover (ou ao tocar, no celular), do lado oposto ao balão. -->
    <div
      v-if="!m.apagado"
      class="vidro absolute -top-3 z-10 overflow-hidden rounded-xl bg-fundo-2 p-0.5"
      :class="[minha ? 'left-3 md:left-4' : 'right-3 md:right-4', acoesAbertas ? 'flex' : 'hidden group-focus-within:flex group-hover:flex']"
    >
      <button type="button" class="rounded-lg px-2 py-1 hover:bg-hover-msg toque:px-3 toque:py-2" title="Reagir" @click="escolherReacao"><span class="icon-[lucide--smile-plus]"></span></button>
      <button type="button" class="rounded-lg px-2 py-1 hover:bg-hover-msg toque:px-3 toque:py-2" title="Responder" @click="responderEsta"><span class="icon-[lucide--reply]"></span></button>
      <button v-if="minha && m.texto" type="button" class="rounded-lg px-2 py-1 hover:bg-hover-msg toque:px-3 toque:py-2" title="Editar" @click="editar"><span class="icon-[lucide--pencil]"></span></button>
      <button
        v-if="souAdmin"
        type="button"
        class="rounded-lg px-2 py-1 hover:bg-hover-msg toque:px-3 toque:py-2"
        :title="m.fixada ? 'Desafixar' : 'Fixar'"
        @click="fixar"
      >
        <span class="icon-[lucide--pin]"></span>
      </button>
      <button v-if="podeApagar" type="button" class="rounded-lg px-2 py-1 hover:bg-hover-msg hover:text-perigo toque:px-3 toque:py-2" title="Apagar" @click="apagar"><span class="icon-[lucide--trash-2]"></span></button>
    </div>
  </div>
</template>
