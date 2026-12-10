<script setup>
// Coluna 4: pedidos de entrada (admins), membros online/offline, banidos e a opção de aprovação (dono).
// Numa conversa direta: só as duas pessoas, sem moderação nem opções de grupo.
import { computed } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { membrosPorStatus, podeModerar } from '../../core/estado.js';
import { agir, nomeNoGrupo } from '../util.js';
import { abrirPerfil } from '../estado-ui.js';
import Avatar from '../comum/Avatar.vue';

const props = defineProps({ g: { type: Object, default: null } });
const { app } = usarApp();

const visivel = computed(() => !!props.g?.estado.pronto && props.g.meuStatus === 'aceito');
const estado = computed(() => props.g?.estado);
const nome = (pub) => nomeNoGrupo(estado.value, pub);

/** Depois de banir, oferece revogar o convite: quem foi banido ainda tem o link (e veria quem está online). */
async function banir(id, pub) {
  await app.banirMembro(id, pub);
  if (confirm('Revogar também o convite? Quem foi banido ainda tem o link atual; um link novo é gerado para os membros.')) {
    await app.revogarConvite(id);
  }
}

const secoes = computed(() => {
  if (!visivel.value) return null;
  const { id, online, souAdmin } = props.g;
  const est = estado.value;
  const grupos = membrosPorStatus(est);
  const souDono = est.dono === app.eu;
  const estaOnline = (pub) => pub === app.eu || online.has(pub);
  const acao = (icone, titulo, fn, pergunta) => ({ icone, titulo, rodar: () => agir(fn, pergunta) });

  // Ações sobre membros aceitos: banir (admins) e cargos (dono).
  const acoesMembro = (mb) => {
    if (props.g.dm || !podeModerar(est, app.eu, mb.pub)) return [];
    const n = nome(mb.pub);
    return [
      souDono && mb.cargo !== 'admin' &&
        acao('icon-[lucide--shield]', 'Tornar admin', () => app.definirCargo(id, mb.pub, 'admin'), `Tornar ${n} admin? Admins aceitam, recusam e banem membros.`),
      souDono && mb.cargo === 'admin' && acao('icon-[lucide--shield-off]', 'Remover admin', () => app.definirCargo(id, mb.pub, 'membro')),
      acao('icon-[lucide--user-x]', 'Banir', () => banir(id, mb.pub), `Banir ${n}? A pessoa é desconectada e nada do que ela publicar depois vale.`),
    ].filter(Boolean);
  };

  const item = (mb, acoes, tipo) => ({ mb, acoes, tipo });
  const on = grupos.aceito.filter((m) => estaOnline(m.pub));
  const off = grupos.aceito.filter((m) => !estaOnline(m.pub));
  const lista = [];
  if (souAdmin && grupos.pendente.length) {
    lista.push({
      titulo: `PEDIDOS — ${grupos.pendente.length}`,
      destaque: true,
      itens: grupos.pendente.map((mb) =>
        item(
          mb,
          [
            acao('icon-[lucide--check]', 'Aceitar', () => app.aceitarMembro(id, mb.pub)),
            acao('icon-[lucide--x]', 'Recusar (pode pedir de novo)', () => app.recusarMembro(id, mb.pub)),
            acao('icon-[lucide--user-x]', 'Banir', () => app.banirMembro(id, mb.pub), `Banir ${nome(mb.pub)}? Não poderá pedir para entrar de novo.`),
          ],
          'pedido',
        ),
      ),
    });
  }
  lista.push({ titulo: `ONLINE — ${on.length}`, itens: on.map((mb) => item(mb, acoesMembro(mb), 'online')) });
  if (off.length) lista.push({ titulo: `OFFLINE — ${off.length}`, itens: off.map((mb) => item(mb, acoesMembro(mb), 'offline')) });
  if (souAdmin && grupos.banido.length) {
    const pergunta = est.aprovacao ? 'Desbanir? A pessoa poderá pedir para entrar de novo.' : 'Desbanir? A pessoa volta a participar.';
    lista.push({
      titulo: `BANIDOS — ${grupos.banido.length}`,
      itens: grupos.banido.map((mb) =>
        item(mb, podeModerar(est, app.eu, mb.pub) ? [acao('icon-[lucide--rotate-ccw]', 'Desbanir', () => app.desbanirMembro(id, mb.pub), pergunta)] : [], 'banido'),
      ),
    });
  }
  return { lista, souDono: souDono && !props.g.dm, aprovacao: est.aprovacao, sonsAtivos: est.sonsAtivos };
});

// Quem está comigo no canal de voz deste grupo: chave pública -> chave de voz ('eu' ou peerId),
// para o anel verde de quem está falando. (Só ouvimos o canal em que estamos.)
const chaveVoz = doApp(() => {
  const v = app.voz.atual;
  if (!v || v.grupo !== props.g?.id) return new Map();
  return new Map(app.participantesVoz(v.grupo, v.canal).map((p) => [p.autor, p.chave]));
});

const selo = (mb) => (props.g?.dm ? null : mb.pub === estado.value.dono ? ['icon-[lucide--crown]', 'Dono'] : mb.cargo === 'admin' ? ['icon-[lucide--shield]', 'Admin'] : null);

async function mudarAprovacao(ev) {
  const c = ev.target;
  await agir(() => app.definirAprovacao(props.g.id, c.checked));
  c.checked = estado.value.aprovacao; // volta se falhou
}

async function mudarSons(ev) {
  const c = ev.target;
  await agir(() => app.definirSonsAtivos(props.g.id, c.checked));
  c.checked = estado.value.sonsAtivos;
}
</script>

<template>
  <!-- Coluna fixa (lg+): sem caixa, direto sobre o "vidro da janela". Gaveta (abaixo do lg): painel de vidro. -->
  <aside class="vidro overflow-y-auto rounded-2xl pb-4 lg:w-56 lg:rounded-none lg:border-0 lg:bg-transparent lg:shadow-none lg:backdrop-blur-none">

    <template v-if="secoes">
      <template v-for="s in secoes.lista" :key="s.titulo">
        <div class="px-4 pt-4 pb-1.5 text-[11px] font-semibold tracking-wider uppercase" :class="s.destaque ? 'text-alerta' : 'text-texto-fraco'">
          {{ s.titulo }}
        </div>
        <div
          v-for="it in s.itens"
          :key="it.mb.pub"
          class="group mx-2 flex items-center gap-2.5 rounded-xl px-2 py-1.5 transition-colors hover:bg-hover-msg"
          :class="it.tipo === 'offline' ? 'opacity-40 hover:opacity-80' : ''"
          :title="it.mb.pub"
        >
          <!-- Foto e nome abrem o cartão de perfil -->
          <button type="button" class="flex min-w-0 flex-1 items-center gap-2.5 text-left" @click="abrirPerfil(it.mb.pub, { grupo: g.id })">
            <Avatar
              :pub="it.mb.pub"
              :nome="nome(it.mb.pub)"
              :grupo="g.id"
              :falante="chaveVoz.get(it.mb.pub) ?? null"
              :status="it.tipo === 'online' ? app.statusDe(g.id, it.mb.pub) : null"
              tamanho="size-8 text-xs"
            />
            <span class="reticencias flex-1">
              {{ nome(it.mb.pub) }}
              <span v-if="selo(it.mb)" :class="selo(it.mb)[0]" class="ml-0.5 text-xs text-alerta" :title="selo(it.mb)[1]"></span>
            </span>
          </button>
          <span
            v-if="it.mb.no"
            class="flex-none rounded-md border border-borda bg-fundo-3 px-1.5 text-[10px] font-bold text-texto-fraco"
            title="Nó sempre ligado: um computador do grupo que guarda e repassa o histórico e os anexos quando ninguém mais está online"
          >
            <span class="icon-[lucide--server]"></span> NÓ
          </span>
          <span
            v-if="it.acoes.length"
            class="gap-0.5"
            :class="it.tipo === 'pedido' ? 'flex' : 'hidden group-focus-within:flex group-hover:flex toque:flex'"
          >
            <button
              v-for="a in it.acoes"
              :key="a.titulo"
              type="button"
              class="mini rounded-lg text-sm hover:bg-fundo-4 toque:px-2 toque:py-1.5"
              :title="a.titulo"
              @click="a.rodar()"
            >
              <span :class="a.icone"></span>
            </button>
          </span>
        </div>
      </template>

      <label
        v-if="secoes.souDono"
        class="m-4 flex cursor-pointer items-center gap-2 text-[13px] text-texto-fraco"
        title="Quem entrar pelo convite precisa ser aceito por um admin"
      >
        <input type="checkbox" class="accent-destaque" :checked="secoes.aprovacao" @change="mudarAprovacao" />
        <span>Aprovar novos membros</span>
      </label>
      <label
        v-if="secoes.souDono"
        class="mx-4 -mt-2 flex cursor-pointer items-center gap-2 text-[13px] text-texto-fraco"
        title="Permite tocar efeitos sonoros (soundboard) nos canais de voz"
      >
        <input type="checkbox" class="accent-destaque" :checked="secoes.sonsAtivos" @change="mudarSons" />
        <span>Efeitos sonoros na voz</span>
      </label>
    </template>
  </aside>
</template>
