<script setup>
// Cartão de perfil: abre ao clicar em alguém (mensagem, membros, pedido de contato, conversa direta) e na
// prévia de um cartão de contato, antes de adicionar. Mostra foto, nome, se está online e os grupos em
// comum, com as ações de contato: adicionar, aceitar/recusar, cancelar o pedido, abrir a conversa, remover.
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { perfilAberto, selecionar, abrirConfiguracoes } from '../estado-ui.js';
import { agir, copiar, corDe } from '../util.js';
import { curta } from '../../core/identidade.js';
import Avatar from './Avatar.vue';
import { urlDaFoto } from '../fotos.js';

const { app } = usarApp();
const aberto = computed(() => perfilAberto.value);
const p = doApp(() => (aberto.value ? app.perfilDe(aberto.value.pub, aberto.value.grupo) : null));
const previa = computed(() => !!aberto.value?.cartao);
// Fundo: baixado como a foto (do grupo, ou pela conexão de contato); até chegar, a miniatura que vem no
// perfil assinado (um rascunho borrado) ou, sem ela, a faixa na cor da pessoa.
const urlFundo = doApp(() => {
  const x = p.value;
  return x?.fundo ? (urlDaFoto(app, x.grupoFoto, x.fundo, x.souEu ? null : x.pub) ?? x.fundo.mini ?? null) : null;
});

function fechar() {
  const a = perfilAberto.value;
  perfilAberto.value = null;
  if (a?.cartao) app.contatos?.fecharPrevia(a.pub);
}

const aoTecla = (ev) => ev.key === 'Escape' && perfilAberto.value && (ev.stopPropagation(), fechar());
onMounted(() => document.addEventListener('keydown', aoTecla, true));
onBeforeUnmount(() => document.removeEventListener('keydown', aoTecla, true));

const situacao = computed(() => {
  const x = p.value;
  if (!x || x.souEu) return null;
  if (x.contato === 'aceito') return { icone: 'icon-[lucide--user-check]', texto: 'Contato' };
  if (x.contato === 'enviado') return { icone: 'icon-[lucide--clock]', texto: 'Pedido enviado: aparece como contato quando aceitar' };
  if (x.contato === 'recebido') return { icone: 'icon-[lucide--user-plus]', texto: 'Quer adicionar você como contato', destaque: true };
  return null;
});

const pub = () => aberto.value.pub;
const adicionar = () =>
  agir(async () => {
    if (aberto.value.cartao) await app.contatos.adicionar(aberto.value.cartao);
    else await app.contatos.pedirPorGrupo(pub());
  });
const aceitar = () => agir(() => app.contatos.aceitar(pub()));
const recusar = () => agir(() => app.contatos.recusar(pub()), `Recusar o pedido de ${p.value.nome}? Os próximos pedidos dessa pessoa serão ignorados.`);
const cancelar = () => agir(() => app.contatos.cancelar(pub()), 'Cancelar o pedido de contato?');
const remover = () =>
  agir(
    async () => {
      await app.contatos.remover(pub());
      fechar();
    },
    `Remover ${p.value.nome} dos contatos? A conversa é apagada deste aparelho. A pessoa ainda tem o seu cartão: para que ela não consiga mais te chamar, gere um cartão novo em Configurações → Perfil.`,
  );
function abrirConversa() {
  selecionar(p.value.dm);
  fechar();
}
function editarPerfil() {
  fechar();
  abrirConfiguracoes('perfil');
}
const copiarChave = async () => alert((await copiar(pub())) ? 'Chave copiada.' : pub());

const dicaPedir = computed(() =>
  p.value && !p.value.souEu && !p.value.contato && !p.value.podePedir && !previa.value
    ? 'Para adicionar, a pessoa precisa estar online num grupo em comum (ou te passar o cartão de contato dela).'
    : null,
);
</script>

<template>
  <div v-if="p" class="dialogo-fundo fixed inset-0 z-40 grid place-items-center p-4" @pointerdown.self="fechar">
    <section class="dialogo w-[min(360px,94vw)] overflow-hidden" role="dialog" aria-modal="true" :aria-label="`Perfil de ${p.nome}`">
      <!-- Fundo escolhido pela pessoa ou, sem ele, uma faixa na cor dela (a mesma das iniciais) -->
      <div
        class="relative h-28 bg-cover bg-center"
        :style="urlFundo ? { backgroundImage: `url(${urlFundo})` } : { background: `linear-gradient(135deg, ${corDe(p.pub)}, var(--a1))` }"
      >
        <button type="button" class="mini absolute top-2 right-2 grid size-8 place-items-center rounded-lg bg-black/25 text-white hover:bg-black/40" title="Fechar" @click="fechar">
          <span class="icon-[lucide--x]"></span>
        </button>
      </div>
      <div class="flex flex-col gap-3 px-5 pb-5">
        <div class="-mt-10 flex items-end gap-3">
          <div class="rounded-full p-1" style="background: var(--f2)">
            <Avatar :pub="p.pub" :nome="p.nome" :grupo="p.grupoFoto" :foto="p.foto" tamanho="size-20 text-2xl" sem-anel />
          </div>
          <span v-if="p.online" class="mb-2 flex items-center gap-1.5 text-xs text-texto-fraco">
            <span class="size-2 rounded-full bg-sucesso shadow-[0_0_6px_var(--color-sucesso)]"></span> Online
          </span>
        </div>

        <div>
          <h2 class="truncate text-xl font-semibold">{{ p.nome }}<span v-if="p.souEu" class="ml-1.5 text-sm font-normal text-texto-fraco">(você)</span></h2>
          <button type="button" class="font-mono text-xs text-texto-fraco hover:text-texto" :title="`${p.pub} — clique para copiar`" @click="copiarChave">
            {{ `${curta(p.pub)}…${p.pub.slice(-6)}` }}
          </button>
        </div>

        <p v-if="p.descricao" class="max-h-40 overflow-y-auto text-sm break-words whitespace-pre-line">{{ p.descricao }}</p>

        <p v-if="previa && !p.contato && !p.online" class="ajuda">
          Conectando para mostrar o perfil… Se a pessoa estiver offline, o pedido chega quando vocês dois estiverem online.
        </p>
        <div v-if="situacao" class="flex items-center gap-2 text-sm" :class="situacao.destaque ? 'text-alerta' : 'text-texto-fraco'">
          <span :class="situacao.icone"></span> {{ situacao.texto }}
        </div>

        <div v-if="p.grupos.length">
          <div class="mb-1 text-[11px] font-semibold tracking-wider text-texto-fraco uppercase">Grupos em comum</div>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="gr in p.grupos"
              :key="gr.id"
              type="button"
              class="rounded-lg border border-borda bg-fundo-3 px-2 py-0.5 text-xs hover:bg-fundo-4"
              @click="(selecionar(gr.id), fechar())"
            >
              {{ gr.nome }}
            </button>
          </div>
        </div>

        <div class="flex flex-wrap gap-2 pt-1">
          <button v-if="p.souEu" type="button" class="btn btn-md" @click="editarPerfil">Editar perfil</button>
          <template v-else-if="p.contato === 'aceito'">
            <button v-if="p.dm" type="button" class="btn btn-md" @click="abrirConversa">
              <span class="icon-[lucide--message-circle]"></span> Conversar
            </button>
            <button type="button" class="btn btn-sec btn-md" @click="remover"><span class="icon-[lucide--user-x]"></span> Remover contato</button>
          </template>
          <template v-else-if="p.contato === 'recebido'">
            <button type="button" class="btn btn-md" @click="aceitar"><span class="icon-[lucide--check]"></span> Aceitar</button>
            <button type="button" class="btn btn-sec btn-md" @click="recusar">Recusar</button>
          </template>
          <button v-else-if="p.contato === 'enviado'" type="button" class="btn btn-sec btn-md" @click="cancelar">Cancelar pedido</button>
          <button v-else type="button" class="btn btn-md" :disabled="!previa && !p.podePedir" @click="adicionar">
            <span class="icon-[lucide--user-round-plus]"></span> Adicionar contato
          </button>
        </div>
        <p v-if="dicaPedir" class="ajuda -mt-1">{{ dicaPedir }}</p>
      </div>
    </section>
  </div>
</template>
