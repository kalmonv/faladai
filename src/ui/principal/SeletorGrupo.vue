<script setup>
// Seletor de grupo no topo da barra lateral (como o "Personal ▾" do Arc): mostra o grupo aberto e,
// ao clicar, a lista de grupos (com não lidas), "Criar grupo" e "Entrar com convite".
// Substitui a antiga coluna de ícones de grupos.
import { computed, onBeforeUnmount, ref } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { nav, pedirTexto, selecionar } from '../estado-ui.js';
import { corDe, iniciais } from '../util.js';

const props = defineProps({ g: { type: Object, default: null } });
const { app } = usarApp();
const grupos = doApp(() => app.listaGrupos().map((g) => ({ ...g, naoLidas: app.naoLidas(g.id) })));
// Aviso no seletor: menções (número) ou mensagens não lidas (bolinha) em OUTROS grupos.
const outros = computed(() => grupos.value.filter((g) => g.id !== nav.grupo));
const mencoesFora = computed(() => outros.value.reduce((n, g) => n + g.naoLidas.mencoes, 0));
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
      :title="g ? 'Trocar de grupo' : 'Criar ou entrar num grupo'"
      @click="aberto = !aberto"
    >
      <span
        v-if="g"
        :class="quadro"
        class="size-7 rounded-lg text-[11px] shadow-[0_4px_12px_-4px_var(--destaque)]"
        :style="{ background: corDe(g.id) }"
      >
        {{ iniciais(g.estado.nome) }}
      </span>
      <span v-else class="grid size-7 flex-none place-items-center rounded-lg bg-fundo-3 text-texto-fraco"><span class="icon-[lucide--users]"></span></span>
      <span class="min-w-0 flex-1 truncate text-[15px] font-semibold">{{ g ? (g.estado.nome ?? 'Sincronizando…') : 'Seus grupos' }}</span>
      <span
        v-if="mencoesFora"
        class="grid min-w-[18px] flex-none place-items-center rounded-full bg-perigo px-1 text-[10px] leading-[18px] font-bold text-white"
        :title="`${mencoesFora} menção(ões) em outros grupos`"
      >
        {{ mencoesFora > 99 ? '99+' : mencoesFora }}
      </span>
      <span v-else-if="naoLidasFora" class="size-2 flex-none rounded-full bg-texto" title="Mensagens não lidas em outros grupos" />
      <span class="icon-[lucide--chevron-down] flex-none text-texto-fraco transition-transform" :class="aberto && 'rotate-180'"></span>
    </button>

    <div v-if="aberto" class="popup absolute inset-x-0 top-full z-20 mt-1 max-h-[60vh] overflow-y-auto" role="menu" aria-label="Grupos">
      <div v-if="grupos.length" class="popup-titulo">Seus grupos</div>
      <button
        v-for="gr in grupos"
        :key="gr.id"
        type="button"
        role="menuitemradio"
        :aria-checked="gr.id === nav.grupo"
        class="popup-item text-sm toque:py-2.5"
        @click="escolher(gr.id)"
      >
        <span :class="quadro" class="size-6 rounded-md text-[10px]" :style="{ background: corDe(gr.id) }">{{ iniciais(gr.estado.nome) }}</span>
        <span class="min-w-0 flex-1 truncate" :class="gr.naoLidas.total && gr.id !== nav.grupo && 'font-semibold'">{{ gr.estado.nome ?? 'Sincronizando…' }}</span>
        <span v-if="gr.id === nav.grupo" class="icon-[lucide--check] flex-none text-xs"></span>
        <span
          v-else-if="gr.naoLidas.mencoes"
          class="grid min-w-[18px] flex-none place-items-center rounded-full bg-perigo px-1 text-[10px] leading-[18px] font-bold text-white"
        >
          {{ gr.naoLidas.mencoes > 99 ? '99+' : gr.naoLidas.mencoes }}
        </span>
        <span v-else-if="gr.naoLidas.total" class="size-2 flex-none rounded-full bg-texto" :title="`${gr.naoLidas.total} não lida(s)`" />
      </button>
      <div v-if="grupos.length" class="popup-sep" />
      <button type="button" role="menuitem" class="popup-item text-sm toque:py-2.5" @click="criarGrupo">
        <span class="grid size-6 flex-none place-items-center"><span class="icon-[lucide--plus]"></span></span> Criar grupo
      </button>
      <button type="button" role="menuitem" class="popup-item text-sm toque:py-2.5" @click="entrarConvite">
        <span class="grid size-6 flex-none place-items-center"><span class="icon-[lucide--link]"></span></span> Entrar com convite
      </button>
    </div>
  </div>
</template>
