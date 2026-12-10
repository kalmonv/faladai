<script setup>
// Barra lateral (sem caixa, estilo Arc): seletor de grupo, convite e silenciar no topo; seções recolhíveis de canais de texto (com não lidas) e de voz
// (com quem está em cada um), painel da voz conectada e o rodapé com status, microfone, fone e configurações.
// O dono renomeia, reordena e apaga canais pelos botões que aparecem ao passar o mouse (ou sempre, no toque).
import { computed, onBeforeUnmount, reactive, ref } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { nav, pedirTexto, selecionar, abrirConfiguracoes, abrirMenuVoz } from '../estado-ui.js';
import { canaisVisiveis } from '../../core/estado.js';
import { agir, copiar, nomeNoGrupo } from '../util.js';
import Avatar from '../comum/Avatar.vue';
import PainelVoz from './PainelVoz.vue';
import SeletorGrupo from './SeletorGrupo.vue';

const props = defineProps({ g: { type: Object, default: null } });
const { app } = usarApp();

const estado = computed(() => props.g?.estado ?? null);
// Numa conversa direta os canais são fixos (texto e chamada): ninguém gerencia.
const souDono = computed(() => !props.g?.dm && estado.value?.dono === app.eu);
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

const removerContato = () =>
  agir(
    () => app.contatos.remover(props.g.dm),
    `Remover ${props.g.nome} dos contatos? A conversa é apagada deste aparelho. A pessoa ainda tem o seu cartão: para que ela não consiga mais te chamar, gere um cartão novo em Configurações → Perfil.`,
  );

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

// Item ativo = cartão sólido com sombra (.item-ativo); os outros sem fundo, só no hover.
const canalBase = 'flex min-w-0 flex-1 items-center gap-2 truncate rounded-[10px] px-2.5 py-1.5 text-left transition-colors toque:py-2.5';
const canalClasse = (ativo, naoLido) => [
  canalBase,
  ativo ? 'item-ativo font-medium' : naoLido ? 'font-semibold text-texto hover:bg-hover-msg' : 'text-texto-fraco hover:bg-hover-msg hover:text-texto',
];
const botaoGerenciar = 'mini rounded-md px-1 text-xs hover:bg-fundo-4 toque:px-1.5 toque:py-1';
const botaoTopo = 'mini grid size-8 flex-none place-items-center rounded-lg text-[15px] hover:bg-hover-msg';

// Seções recolhíveis (só nesta sessão).
const fechadas = reactive({ texto: false, voz: false });
const secao = 'flex min-w-0 flex-1 items-center gap-2 rounded-[10px] px-2 py-1.5 text-left text-[13px] font-semibold text-texto-fraco hover:bg-hover-msg hover:text-texto';
</script>

<template>
  <!-- Barra lateral sem caixa (fica direto sobre o "vidro da janela"); na gaveta do celular vira um painel de vidro. -->
  <aside class="vidro flex min-w-0 flex-col overflow-hidden rounded-2xl md:rounded-none md:border-0 md:bg-transparent md:shadow-none md:backdrop-blur-none">
    <div class="flex flex-none items-center gap-0.5 px-1.5 pt-1.5 pb-2 md:px-1 md:pt-0.5">
      <SeletorGrupo :g="g" />
      <template v-if="g">
        <button v-if="g.dm" type="button" :class="botaoTopo" title="Remover contato" @click="removerContato">
          <span class="icon-[lucide--user-x]"></span>
        </button>
        <button v-else type="button" :class="botaoTopo" title="Copiar convite" @click="copiarConvite"><span class="icon-[lucide--user-plus]"></span></button>
        <button v-if="g.souAdmin && !g.dm" type="button" :class="botaoTopo" title="Revogar convite (gera um link novo)" @click="revogarConvite">
          <span class="icon-[lucide--refresh-cw]"></span>
        </button>
        <button
          type="button"
          :class="botaoTopo"
          :title="silenciado ? 'Silenciado: clique para voltar a notificar' : g.dm ? 'Silenciar notificações desta conversa' : 'Silenciar notificações deste grupo'"
          @click="alternarSilencio"
        >
          <span :class="silenciado ? 'icon-[lucide--bell-off]' : 'icon-[lucide--bell]'"></span>
        </button>
      </template>
    </div>

    <template v-if="g">
      <div class="flex flex-1 flex-col overflow-y-auto px-1.5 pb-2 md:px-1">
        <div class="flex items-center">
          <button type="button" :class="secao" :aria-expanded="!fechadas.texto" @click="fechadas.texto = !fechadas.texto">
            <span class="text-sm">💬</span> Texto
            <span class="icon-[lucide--chevron-down] ml-auto transition-transform" :class="fechadas.texto && '-rotate-90'"></span>
          </button>
          <button v-if="souDono" type="button" :class="botaoGerenciar" class="ml-0.5" title="Criar canal de texto" @click="criarCanal('texto')">
            <span class="icon-[lucide--plus]"></span>
          </button>
        </div>
        <div v-for="(c, i) in textos" v-show="!fechadas.texto" :key="c.id" class="group relative mx-0.5 flex items-center">
          <!-- bolinha de não lidas, como no Discord -->
          <span v-if="c.naoLidas && c.id !== nav.canal" class="absolute -left-2 h-2 w-1 rounded-r-full bg-texto" />
          <button type="button" :class="canalClasse(c.id === nav.canal, !!c.naoLidas)" @click="selecionar(g.id, c.id)">
            <span class="icon-[lucide--hash] flex-none opacity-70"></span>
            <span class="reticencias flex-1">{{ c.nome }}</span>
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

        <div class="h-2" aria-hidden="true"></div>
        <div class="flex items-center">
          <button type="button" :class="secao" :aria-expanded="!fechadas.voz" @click="fechadas.voz = !fechadas.voz">
            <span class="text-sm">🔊</span> Voz
            <span class="icon-[lucide--chevron-down] ml-auto transition-transform" :class="fechadas.voz && '-rotate-90'"></span>
          </button>
          <button v-if="souDono" type="button" :class="botaoGerenciar" class="ml-0.5" title="Criar canal de voz" @click="criarCanal('voz')">
            <span class="icon-[lucide--plus]"></span>
          </button>
        </div>
        <template v-for="(c, i) in fechadas.voz ? [] : vozes" :key="c.id">
          <div class="group mx-0.5 flex items-center">
            <button type="button" :class="canalClasse(c.conectado, false)" @click="entrarVoz(c.id)">
              <span class="icon-[lucide--volume-2] flex-none opacity-70"></span>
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
            class="mx-0.5 flex items-center gap-2 rounded-lg py-0.5 pr-2 pl-8 text-left text-sm text-texto-fraco"
            :class="p.chave !== 'eu' && 'hover:bg-hover-msg hover:text-texto toque:py-1.5'"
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
    <!-- Cartão "eu": status, microfone, fone e configurações. -->
    <div ref="raizMenu" class="bloco-sutil relative m-1.5 mt-0 flex items-center gap-0.5 p-1.5 md:mx-1 md:mb-0">
      <div
        v-if="menuStatus"
        class="popup absolute bottom-full left-0 z-10 mb-1.5 w-56"
        role="menu"
      >
        <button
          v-for="s in STATUS"
          :key="s.id"
          type="button"
          role="menuitem"
          class="popup-item py-2 text-sm"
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
        class="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1 py-0.5 text-left hover:bg-hover-msg"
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
