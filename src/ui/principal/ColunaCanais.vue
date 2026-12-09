<script setup>
// Coluna 2: nome do grupo (com silenciar), convite, canais de texto (com não lidas) e de voz
// (com quem está em cada um), painel da voz conectada e o rodapé com status, microfone, fone e configurações.
// O dono renomeia, reordena e apaga canais pelos botões que aparecem ao passar o mouse (ou sempre, no toque).
import { computed, onBeforeUnmount, ref } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { nav, pedirTexto, selecionar, abrirConfiguracoes, abrirMenuVoz } from '../estado-ui.js';
import { canaisVisiveis } from '../../core/estado.js';
import { agir, copiar, nomeNoGrupo } from '../util.js';
import Avatar from '../comum/Avatar.vue';
import PainelVoz from './PainelVoz.vue';

const props = defineProps({ g: { type: Object, default: null } });
const { app } = usarApp();

const estado = computed(() => props.g?.estado ?? null);
const souDono = computed(() => estado.value?.dono === app.eu);
const textos = doApp(() => {
  if (!estado.value) return [];
  const nao = app.naoLidas(props.g.id).canais;
  return canaisVisiveis(estado.value, 'texto').map((c) => ({ ...c, naoLidas: nao.get(c.id) ?? null }));
});
const vozes = doApp(() =>
  estado.value
    ? canaisVisiveis(estado.value, 'voz').map((c) => ({
        ...c,
        conectado: app.voz.atual?.grupo === props.g.id && app.voz.atual?.canal === c.id,
        participantes: app.participantesVoz(props.g.id, c.id),
      }))
    : [],
);
const voz = doApp(() => ({
  ativa: !!app.voz.atual,
  mudo: app.voz.mudo,
  surdo: app.voz.surdo,
  semMic: app.voz.semMicrofone,
  silenciado: app.voz.silenciado,
  nome: app.nome,
  eu: app.eu,
  status: app.config.get('status'),
}));
const silenciado = doApp(() => !!props.g && app.config.get('gruposSilenciados').includes(props.g.id));

async function copiarConvite() {
  const link = `${location.origin}${location.pathname}#convite=${app.convite(props.g.id)}`;
  if (await copiar(link)) alert('Convite copiado! Quem tiver este link entra no grupo.');
  else await pedirTexto('Copie o convite', { valor: link });
}

async function revogarConvite() {
  const pergunta =
    'Revogar o convite? O link atual deixa de funcionar para quem ainda não é membro, e um link novo é gerado. ' +
    'Os membros passam para o novo sozinhos (quem estiver offline, ao voltar).';
  if (!confirm(pergunta)) return;
  try {
    await app.revogarConvite(props.g.id);
    await copiarConvite();
  } catch (err) {
    alert(err.message);
  }
}

function alternarSilencio() {
  const lista = app.config.get('gruposSilenciados');
  const id = props.g.id;
  agir(() => app.config.definir({ gruposSilenciados: lista.includes(id) ? lista.filter((x) => x !== id) : [...lista, id] }));
}

async function criarCanal(tipo) {
  const nome = await pedirTexto(tipo === 'voz' ? 'Nome do canal de voz' : 'Nome do canal de texto', { botao: 'Criar' });
  if (!nome) return;
  const base =
    nome
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 28) || 'canal';
  const grupoId = props.g.id;
  const { estado } = app.grupo(grupoId);
  let id = base;
  for (let i = 2; estado.canais.has(id); i++) id = `${base}-${i}`;
  try {
    await app.publicar(grupoId, 'canal.criar', { id, nome, tipo });
    if (tipo === 'texto') selecionar(grupoId, id);
  } catch (err) {
    alert(err.message);
  }
}

async function renomear(c) {
  const nome = await pedirTexto('Renomear canal', { valor: c.nome, botao: 'Salvar' });
  if (nome && nome !== c.nome) agir(() => app.renomearCanal(props.g.id, c.id, nome));
}
const mover = (c, delta) => agir(() => app.moverCanal(props.g.id, c.id, delta));
const apagar = (c) =>
  agir(
    () => app.apagarCanal(props.g.id, c.id),
    c.tipo === 'texto' ? `Apagar o canal #${c.nome}? As mensagens dele deixam de aparecer para todos.` : `Apagar o canal de voz ${c.nome}?`,
  );

async function entrarVoz(canalId) {
  try {
    await app.voz.entrar(props.g.id, canalId);
  } catch (err) {
    // Falta de microfone não chega aqui (entra só ouvindo); só erros inesperados.
    alert(`Não foi possível entrar na voz: ${err.message}`);
  }
}

// ---- status (menu do rodapé) ----
const STATUS = [
  { id: 'online', nome: 'Disponível', cor: 'bg-sucesso' },
  { id: 'ausente', nome: 'Ausente', cor: 'bg-alerta' },
  { id: 'ocupado', nome: 'Não perturbe', cor: 'bg-perigo', dica: 'Sem notificações' },
];
const menuStatus = ref(false);
const raizMenu = ref(null);
const nomeStatus = computed(() => STATUS.find((s) => s.id === voz.value.status)?.nome ?? '');
function escolherStatus(s) {
  menuStatus.value = false;
  agir(() => app.definirStatus(s));
}
const fora = (ev) => menuStatus.value && !raizMenu.value?.contains(ev.target) && (menuStatus.value = false);
document.addEventListener('pointerdown', fora, true);
onBeforeUnmount(() => document.removeEventListener('pointerdown', fora, true));

const canalBase = 'flex min-w-0 flex-1 items-center gap-1 truncate rounded px-2 py-1.5 text-left toque:py-2.5';
const canalClasse = (ativo, naoLido) => [
  canalBase,
  ativo ? 'bg-fundo-3 text-white' : naoLido ? 'font-semibold text-white hover:bg-fundo-3' : 'text-texto-fraco hover:bg-fundo-3 hover:text-texto',
];
const botaoGerenciar = 'mini rounded px-1 text-xs hover:bg-fundo-4 toque:px-1.5 toque:py-1';
</script>

<template>
  <aside class="flex min-w-0 flex-col bg-fundo-1">
    <template v-if="g">
      <div class="flex items-center gap-1 border-b border-fundo-0 py-2 pr-2 pl-4">
        <span class="min-w-0 flex-1 truncate py-1.5 font-bold">{{ estado.nome ?? 'Sincronizando…' }}</span>
        <button
          type="button"
          class="mini p-1"
          :title="silenciado ? 'Grupo silenciado: clique para voltar a notificar' : 'Silenciar notificações deste grupo'"
          @click="alternarSilencio"
        >
          <span :class="silenciado ? 'icon-[lucide--bell-off]' : 'icon-[lucide--bell]'"></span>
        </button>
      </div>
      <div class="mx-3 mt-3 flex gap-1.5">
        <button type="button" class="btn flex-1" @click="copiarConvite">Copiar convite</button>
        <button v-if="g.souAdmin" type="button" class="btn btn-sec px-3" title="Revogar convite (gera um link novo)" @click="revogarConvite">
          <span class="icon-[lucide--refresh-cw]"></span>
        </button>
      </div>

      <div class="flex flex-1 flex-col overflow-y-auto pb-2">
        <div class="flex items-center justify-between px-4 pt-4 pb-1 text-xs font-bold text-texto-fraco">
          <span>CANAIS DE TEXTO</span>
          <button v-if="souDono" type="button" class="mini" title="Criar canal" @click="criarCanal('texto')"><span class="icon-[lucide--plus]"></span></button>
        </div>
        <div v-for="(c, i) in textos" :key="c.id" class="group relative mx-2 flex items-center">
          <!-- bolinha de não lidas, como no Discord -->
          <span v-if="c.naoLidas && c.id !== nav.canal" class="absolute -left-2 h-2 w-1 rounded-r-full bg-white" />
          <button type="button" :class="canalClasse(c.id === nav.canal, !!c.naoLidas)" @click="selecionar(g.id, c.id)">
            <span class="reticencias flex-1"># {{ c.nome }}</span>
            <span
              v-if="c.naoLidas?.mencoes"
              class="grid min-w-4 flex-none place-items-center rounded-full bg-perigo px-1 text-[10px] leading-4 font-bold text-white"
              :title="`${c.naoLidas.mencoes} menção(ões)`"
            >
              {{ c.naoLidas.mencoes }}
            </span>
          </button>
          <span v-if="souDono" class="hidden flex-none items-center group-focus-within:flex group-hover:flex toque:flex">
            <button type="button" :class="botaoGerenciar" title="Renomear" @click="renomear(c)"><span class="icon-[lucide--pencil]"></span></button>
            <button v-if="i > 0" type="button" :class="botaoGerenciar" title="Subir" @click="mover(c, -1)"><span class="icon-[lucide--arrow-up]"></span></button>
            <button v-if="i < textos.length - 1" type="button" :class="botaoGerenciar" title="Descer" @click="mover(c, 1)"><span class="icon-[lucide--arrow-down]"></span></button>
            <button type="button" :class="botaoGerenciar" title="Apagar canal" @click="apagar(c)"><span class="icon-[lucide--trash-2]"></span></button>
          </span>
        </div>

        <div class="flex items-center justify-between px-4 pt-4 pb-1 text-xs font-bold text-texto-fraco">
          <span>CANAIS DE VOZ</span>
          <button v-if="souDono" type="button" class="mini" title="Criar canal" @click="criarCanal('voz')"><span class="icon-[lucide--plus]"></span></button>
        </div>
        <template v-for="(c, i) in vozes" :key="c.id">
          <div class="group mx-2 flex items-center">
            <button type="button" :class="canalClasse(c.conectado, false)" @click="entrarVoz(c.id)">
              <span class="icon-[lucide--volume-2] flex-none"></span>
              <span class="reticencias">{{ c.nome }}</span>
            </button>
            <span v-if="souDono" class="hidden flex-none items-center group-focus-within:flex group-hover:flex toque:flex">
              <button type="button" :class="botaoGerenciar" title="Renomear" @click="renomear(c)"><span class="icon-[lucide--pencil]"></span></button>
              <button v-if="i > 0" type="button" :class="botaoGerenciar" title="Subir" @click="mover(c, -1)"><span class="icon-[lucide--arrow-up]"></span></button>
              <button v-if="i < vozes.length - 1" type="button" :class="botaoGerenciar" title="Descer" @click="mover(c, 1)"><span class="icon-[lucide--arrow-down]"></span></button>
              <button type="button" :class="botaoGerenciar" title="Apagar canal" @click="apagar(c)"><span class="icon-[lucide--trash-2]"></span></button>
            </span>
          </div>
          <component
            :is="p.chave === 'eu' ? 'div' : 'button'"
            v-for="p in c.participantes"
            :key="p.chave"
            :type="p.chave === 'eu' ? undefined : 'button'"
            class="mx-2 flex items-center gap-2 rounded py-0.5 pr-2 pl-7 text-left text-sm text-texto-fraco"
            :class="p.chave !== 'eu' && 'hover:bg-fundo-3 hover:text-texto toque:py-1.5'"
            :title="p.chave === 'eu' ? undefined : 'Volume e opções'"
            @click="p.chave !== 'eu' && abrirMenuVoz($event, g.id, c.id, p.autor)"
          >
            <Avatar :pub="p.autor" :nome="nomeNoGrupo(estado, p.autor)" :grupo="g.id" :falante="p.chave" tamanho="size-6 text-[10px]" />
            <span class="reticencias flex-1">{{ nomeNoGrupo(estado, p.autor) }}</span>
            <span v-if="p.tela" title="Compartilhando a tela" class="icon-[lucide--monitor-up]"></span>
            <span v-if="p.camera" title="Câmera ligada" class="icon-[lucide--video]"></span>
            <!-- Ensurdecer também silencia o microfone: mostra só o fone riscado. -->
            <span v-if="p.mutadoPorMim" title="Silenciado por você" class="icon-[lucide--volume-x]"></span>
            <span v-if="p.silenciado" class="icon-[lucide--ban] text-perigo" title="Silenciado por um admin"></span>
            <span v-else-if="p.surdo" title="Ensurdecido (não está ouvindo)" class="icon-[lucide--headphone-off]"></span>
            <span v-else-if="p.semMic" title="Sem microfone (só ouvindo)" class="icon-[lucide--ear]"></span>
            <span v-else-if="p.mudo" title="Mudo" class="icon-[lucide--mic-off]"></span>
          </component>
        </template>
      </div>
    </template>
    <div v-else class="flex-1 p-6 text-center text-texto-fraco">Crie um grupo ou entre com um convite.</div>

    <PainelVoz v-if="voz.ativa" />

    <!-- Rodapé sempre visível: dá acesso às configurações mesmo sem grupo. -->
    <div ref="raizMenu" class="relative flex items-center gap-1 bg-rodape px-2 py-2">
      <div
        v-if="menuStatus"
        class="absolute bottom-full left-2 z-10 mb-1 w-56 overflow-hidden rounded-lg border border-fundo-0 bg-fundo-0 py-1 shadow-xl"
        role="menu"
      >
        <button
          v-for="s in STATUS"
          :key="s.id"
          type="button"
          role="menuitem"
          class="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-fundo-3"
          @click="escolherStatus(s.id)"
        >
          <span class="size-2.5 flex-none rounded-full" :class="s.cor" />
          <span class="flex-1">{{ s.nome }}</span>
          <small v-if="s.dica" class="text-texto-fraco">{{ s.dica }}</small>
          <span v-if="s.id === voz.status" class="icon-[lucide--check] text-xs"></span>
        </button>
      </div>
      <button
        type="button"
        class="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-fundo-3"
        title="Mudar status"
        @click="menuStatus = !menuStatus"
      >
        <Avatar :pub="voz.eu" :nome="voz.nome" falante="eu" :status="voz.status" tamanho="size-8 text-xs" />
        <div class="min-w-0 flex-1">
          <div class="truncate text-sm font-semibold">{{ voz.nome }}</div>
          <div class="truncate text-xs text-texto-fraco">{{ nomeStatus }}{{ g ? ` · ${g.conectados} peer(s)` : '' }}</div>
        </div>
      </button>
      <button v-if="voz.semMic" type="button" class="mini" disabled title='Sem microfone — use "Tentar de novo" no painel de voz'><span class="icon-[lucide--ear]"></span></button>
      <button v-else-if="voz.silenciado && !voz.mudo" type="button" class="mini text-perigo" disabled title="Um admin silenciou você na voz"><span class="icon-[lucide--ban]"></span></button>
      <button v-else type="button" class="mini" :title="voz.mudo ? 'Ativar microfone' : 'Silenciar microfone'" @click="app.voz.alternarMudo()">
        <span :class="voz.mudo ? 'icon-[lucide--mic-off]' : 'icon-[lucide--mic]'"></span>
      </button>
      <button type="button" class="mini" :title="voz.surdo ? 'Voltar a ouvir' : 'Ensurdecer'" @click="app.voz.alternarSurdo()">
        <span :class="voz.surdo ? 'icon-[lucide--headphone-off]' : 'icon-[lucide--headphones]'"></span>
      </button>
      <button type="button" class="mini" title="Configurações" @click="abrirConfiguracoes()"><span class="icon-[lucide--settings]"></span></button>
    </div>
  </aside>
</template>
