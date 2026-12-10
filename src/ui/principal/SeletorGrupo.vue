<script setup>
// Seletor de grupo no topo da barra lateral (como o "Personal ▾" do Arc): mostra o grupo (ou a conversa
// direta) aberto e, ao clicar, a lista de grupos e de conversas diretas (com não lidas), os pedidos de
// contato, "Criar grupo", "Entrar com convite", "Adicionar contato" e "Copiar meu cartão".
// Substitui a antiga coluna de ícones de grupos.
import { computed, onBeforeUnmount, ref } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { nav, pedirTexto, selecionar, adicionarContato, copiarCartao, abrirPerfil } from '../estado-ui.js';
import Avatar from '../comum/Avatar.vue';
import { agir, corDe, iniciais } from '../util.js';
import { curta } from '../../core/identidade.js';

const props = defineProps({ g: { type: Object, default: null } });
const { app } = usarApp();
const todos = doApp(() => app.listaGrupos().map((g) => ({ ...g, naoLidas: app.naoLidas(g.id) })));
const grupos = computed(() => todos.value.filter((g) => !g.dm));
const conversas = computed(() => todos.value.filter((g) => g.dm));
// Contatos ainda sem conversa: pedidos para aceitar, pedidos meus esperando, aceitos aguardando a conversa.
const temContatos = doApp(() => !!app.contatos);
const contatos = doApp(() => (app.contatos?.lista() ?? []).map((r) => ({ ...r, nome: r.nome ?? curta(r.pub) })));
const pedidos = computed(() => contatos.value.filter((r) => r.status === 'recebido'));
const esperando = computed(() =>
  contatos.value.filter((r) => r.status === 'enviado' || (r.status === 'aceito' && !conversas.value.some((c) => c.dm === r.pub))),
);
// Aviso no seletor: menções (número) ou mensagens não lidas (bolinha) em OUTROS grupos e conversas,
// e pedidos de contato (contam como menção).
const outros = computed(() => todos.value.filter((g) => g.id !== nav.grupo));
const secoes = computed(() =>
  [
    { titulo: 'Seus grupos', itens: grupos.value },
    { titulo: 'Conversas diretas', itens: conversas.value },
  ].filter((x) => x.itens.length),
);
const mencoesFora = computed(() => outros.value.reduce((n, g) => n + g.naoLidas.mencoes, 0) + pedidos.value.length);
const naoLidasFora = computed(() => outros.value.some((g) => g.naoLidas.total));

const aberto = ref(false);
const raiz = ref(null);
const fora = (ev) => aberto.value && !raiz.value?.contains(ev.target) && (aberto.value = false);
const esc = (ev) => ev.key === 'Escape' && aberto.value && (ev.stopPropagation(), (aberto.value = false));
document.addEventListener('pointerdown', fora, true);
document.addEventListener('keydown', esc, true);
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', fora, true);
  document.removeEventListener('keydown', esc, true);
});

function escolher(id) {
  aberto.value = false;
  selecionar(id);
}

async function criarGrupo() {
  aberto.value = false;
  const nome = await pedirTexto('Nome do novo grupo', { botao: 'Criar' });
  if (!nome) return;
  try {
    selecionar(await app.criarGrupo(nome));
  } catch (err) {
    alert(err.message);
  }
}

const aceitar = (r) => agir(() => app.contatos.aceitar(r.pub));
const recusar = (r) => agir(() => app.contatos.recusar(r.pub), `Recusar o pedido de ${r.nome}? Os próximos pedidos dessa pessoa serão ignorados.`);

function novoContato() {
  aberto.value = false;
  adicionarContato(app);
}

function meuCartao() {
  aberto.value = false;
  copiarCartao(app);
}

async function entrarConvite() {
  aberto.value = false;
  const texto = await pedirTexto('Cole o link ou código de convite', { botao: 'Entrar' });
  if (!texto) return;
  try {
    selecionar(await app.entrarPorConvite(texto));
  } catch (err) {
    alert(err.message);
  }
}

const quadro = 'grid flex-none place-items-center font-semibold text-white';
</script>

<template>
  <div ref="raiz" class="relative min-w-0 flex-1">
    <button
      type="button"
      class="flex w-full min-w-0 items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-hover-msg"
      :class="aberto && 'bg-hover-msg'"
      aria-haspopup="menu"
      :aria-expanded="aberto"
      :title="g ? (g.dm ? 'Trocar de conversa' : 'Trocar de grupo') : 'Criar ou entrar num grupo'"
      @click="aberto = !aberto"
    >
      <span
        v-if="g"
        :class="quadro"
        class="size-7 rounded-lg text-[11px] shadow-[0_4px_12px_-4px_var(--destaque)]"
        :style="{ background: corDe(g.id) }"
      >
        {{ iniciais(g.nome) }}
      </span>
      <span v-else class="grid size-7 flex-none place-items-center rounded-lg bg-fundo-3 text-texto-fraco"><span class="icon-[lucide--users]"></span></span>
      <span class="min-w-0 flex-1 truncate text-[15px] font-semibold">{{ g ? (g.nome ?? 'Sincronizando…') : 'Seus grupos' }}</span>
      <span
        v-if="mencoesFora"
        class="grid min-w-[18px] flex-none place-items-center rounded-full bg-perigo px-1 text-[10px] leading-[18px] font-bold text-white"
        :title="pedidos.length ? `${pedidos.length} pedido(s) de contato e menções em outras conversas` : `${mencoesFora} menção(ões) em outros grupos`"
      >
        {{ mencoesFora > 99 ? '99+' : mencoesFora }}
      </span>
      <span v-else-if="naoLidasFora" class="size-2 flex-none rounded-full bg-texto" title="Mensagens não lidas em outros grupos" />
      <span class="icon-[lucide--chevron-down] flex-none text-texto-fraco transition-transform" :class="aberto && 'rotate-180'"></span>
    </button>

    <div v-if="aberto" class="popup absolute inset-x-0 top-full z-20 mt-1 max-h-[60vh] overflow-y-auto" role="menu" aria-label="Grupos e conversas">
      <template v-for="secao in secoes" :key="secao.titulo">
        <div class="popup-titulo">{{ secao.titulo }}</div>
        <button
          v-for="gr in secao.itens"
          :key="gr.id"
          type="button"
          role="menuitemradio"
          :aria-checked="gr.id === nav.grupo"
          class="popup-item text-sm toque:py-2.5"
          @click="escolher(gr.id)"
        >
          <span :class="quadro" class="relative size-6 rounded-md text-[10px]" :style="{ background: corDe(gr.dm ?? gr.id) }">
            {{ iniciais(gr.nome) }}
            <span
              v-if="gr.dm && gr.contatoConectado"
              class="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-sucesso ring-2 ring-fundo-2"
              title="Conectado agora"
            />
          </span>
          <span class="min-w-0 flex-1 truncate" :class="gr.naoLidas.total && gr.id !== nav.grupo && 'font-semibold'">{{ gr.nome ?? 'Sincronizando…' }}</span>
          <span v-if="gr.id === nav.grupo" class="icon-[lucide--check] flex-none text-xs"></span>
          <span
            v-else-if="gr.naoLidas.mencoes"
            class="grid min-w-[18px] flex-none place-items-center rounded-full bg-perigo px-1 text-[10px] leading-[18px] font-bold text-white"
          >
            {{ gr.naoLidas.mencoes > 99 ? '99+' : gr.naoLidas.mencoes }}
          </span>
          <span v-else-if="gr.naoLidas.total" class="size-2 flex-none rounded-full bg-texto" :title="`${gr.naoLidas.total} não lida(s)`" />
        </button>
      </template>

      <template v-if="pedidos.length">
        <div class="popup-titulo text-alerta!">Pedidos de contato</div>
        <div v-for="r in pedidos" :key="r.pub" class="popup-item cursor-default text-sm" role="group" :aria-label="`Pedido de ${r.nome}`" :title="r.pub">
          <!-- Foto e nome abrem o cartão de perfil de quem pediu -->
          <button type="button" class="flex min-w-0 flex-1 items-center gap-2 text-left" title="Ver perfil" @click="(aberto = false), abrirPerfil(r.pub)">
            <Avatar :pub="r.pub" :nome="r.nome" :foto="r.foto ?? null" tamanho="size-6 text-[10px]" sem-anel />
            <span class="min-w-0 flex-1 truncate hover:underline">{{ r.nome }}</span>
          </button>
          <button type="button" class="mini rounded-lg hover:bg-fundo-4 toque:px-2 toque:py-1.5" title="Aceitar" @click="aceitar(r)">
            <span class="icon-[lucide--check]"></span>
          </button>
          <button type="button" class="mini rounded-lg hover:bg-fundo-4 toque:px-2 toque:py-1.5" title="Recusar" @click="recusar(r)">
            <span class="icon-[lucide--x]"></span>
          </button>
        </div>
      </template>
      <div
        v-for="r in esperando"
        :key="r.pub"
        class="popup-item cursor-default text-sm text-texto-fraco"
        role="menuitem"
        aria-disabled="true"
        :title="r.status === 'enviado' ? 'A conversa aparece quando a pessoa aceitar (ela precisa estar online).' : 'Esperando conectar para abrir a conversa.'"
      >
        <span class="grid size-6 flex-none place-items-center"><span class="icon-[lucide--clock]"></span></span>
        <span class="min-w-0 flex-1 truncate">{{ r.nome }} · {{ r.status === 'enviado' ? 'aguardando aceitar' : 'conectando…' }}</span>
      </div>

      <div v-if="secoes.length || pedidos.length || esperando.length" class="popup-sep" />
      <button type="button" role="menuitem" class="popup-item text-sm toque:py-2.5" @click="criarGrupo">
        <span class="grid size-6 flex-none place-items-center"><span class="icon-[lucide--plus]"></span></span> Criar grupo
      </button>
      <button type="button" role="menuitem" class="popup-item text-sm toque:py-2.5" @click="entrarConvite">
        <span class="grid size-6 flex-none place-items-center"><span class="icon-[lucide--link]"></span></span> Entrar com convite
      </button>
      <template v-if="temContatos">
        <button type="button" role="menuitem" class="popup-item text-sm toque:py-2.5" @click="novoContato">
          <span class="grid size-6 flex-none place-items-center"><span class="icon-[lucide--user-round-plus]"></span></span> Adicionar contato
        </button>
        <button type="button" role="menuitem" class="popup-item text-sm toque:py-2.5" @click="meuCartao">
          <span class="grid size-6 flex-none place-items-center"><span class="icon-[lucide--contact-round]"></span></span> Copiar meu cartão de contato
        </button>
      </template>
    </div>
  </div>
</template>
