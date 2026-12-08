// Reconstrói o estado de um grupo reaplicando o log em ordem.
// Cada cliente aplica as mesmas regras sobre o mesmo log e chega ao mesmo estado:
// é isso que substitui o servidor. Entradas sem permissão são simplesmente ignoradas.

import { compararEntradas } from './entrada.js';

const CANAL_ID_RE = /^[a-z0-9-]{1,32}$/;
const MAX_NOME = 32;
const MAX_TEXTO = 4000;
export const MAX_ANEXOS = 10;
export const MAX_ARQUIVO = 100 * 1024 * 1024; // 100 MiB por arquivo
const HASH_RE = /^[A-Za-z0-9_-]{43}$/;
const TIPOS_CANAL = ['texto', 'voz'];
export const MAX_REACOES_DISTINTAS = 20;

/** Um emoji (inclui sequências com modificadores/ZWJ, como 👍🏽 ou 👨‍👩‍👧). */
export const emojiValido = (s) =>
  typeof s === 'string' && s.length >= 1 && s.length <= 16 && !/\s/u.test(s) && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(s);

const nomeValido = (s) => typeof s === 'string' && s.trim().length > 0 && s.length <= MAX_NOME;
const textoValido = (s) => typeof s === 'string' && s.trim().length > 0 && s.length <= MAX_TEXTO;

/** Anexo = só metadados; o conteúdo é buscado pelo hash (SHA-256) fora do log. */
function anexosValidos(lista) {
  if (lista === undefined) return [];
  if (!Array.isArray(lista) || lista.length > MAX_ANEXOS) return null;
  const out = [];
  for (const a of lista) {
    if (!a || typeof a !== 'object') return null;
    const { hash, nome, tamanho, mime } = a;
    if (!HASH_RE.test(hash ?? '')) return null;
    if (typeof nome !== 'string' || !nome || nome.length > 255) return null;
    if (!Number.isInteger(tamanho) || tamanho < 0 || tamanho > MAX_ARQUIVO) return null;
    if (typeof mime !== 'string' || mime.length > 100) return null;
    out.push({ hash, nome, tamanho, mime });
  }
  return out;
}

export function estadoVazio(grupoId) {
  return {
    id: grupoId,
    pronto: false, // false até a entrada de criação chegar
    nome: null,
    dono: null,
    canais: new Map(), // id -> { id, nome, tipo: 'texto'|'voz', apagado }
    mensagens: new Map(), // canalId -> [mensagem]
    msgPorId: new Map(),
    membros: new Map(), // pub -> { pub, nome }
    total: 0,
  };
}

const regras = {
  'grupo.renomear'(s, e) {
    if (e.autor !== s.dono || !nomeValido(e.dados.nome)) return false;
    s.nome = e.dados.nome;
  },

  'perfil.definir'(s, e) {
    if (!nomeValido(e.dados.nome)) return false;
    s.membros.get(e.autor).nome = e.dados.nome;
  },

  'canal.criar'(s, e) {
    const { id, nome, tipo = 'texto' } = e.dados;
    if (e.autor !== s.dono || !CANAL_ID_RE.test(id ?? '') || s.canais.has(id) || !nomeValido(nome)) return false;
    if (!TIPOS_CANAL.includes(tipo)) return false;
    s.canais.set(id, { id, nome, tipo, apagado: false });
    s.mensagens.set(id, []);
  },

  'canal.renomear'(s, e) {
    const canal = s.canais.get(e.dados.id);
    if (e.autor !== s.dono || !canal || canal.apagado || !nomeValido(e.dados.nome)) return false;
    canal.nome = e.dados.nome;
  },

  'canal.apagar'(s, e) {
    const canal = s.canais.get(e.dados.id);
    if (e.autor !== s.dono || !canal) return false;
    canal.apagado = true;
  },

  'msg.criar'(s, e) {
    const { canal, texto = '', respondeA } = e.dados;
    const c = s.canais.get(canal);
    const anexos = anexosValidos(e.dados.anexos);
    if (!c || c.apagado || c.tipo !== 'texto' || !anexos) return false;
    // Texto pode ser vazio se houver anexo.
    if (!(textoValido(texto) || (anexos.length > 0 && texto === ''))) return false;
    // Só responde a mensagem existente do mesmo canal; caso contrário vira mensagem comum.
    const citada = typeof respondeA === 'string' ? s.msgPorId.get(respondeA) : null;
    const m = {
      id: e.id, autor: e.autor, canal, texto, anexos, hlc: e.hlc,
      respondeA: citada && citada.canal === canal ? citada.id : null,
      reacoes: new Map(), // emoji -> Set(chave pública)
      editado: false, apagado: false,
    };
    s.mensagens.get(canal).push(m);
    s.msgPorId.set(m.id, m);
  },

  'msg.editar'(s, e) {
    const m = s.msgPorId.get(e.dados.alvo);
    if (!m || m.apagado || m.autor !== e.autor || !textoValido(e.dados.texto)) return false;
    m.texto = e.dados.texto;
    m.editado = true;
  },

  'msg.apagar'(s, e) {
    const m = s.msgPorId.get(e.dados.alvo);
    if (!m || (m.autor !== e.autor && e.autor !== s.dono)) return false;
    m.apagado = true;
    m.texto = null; // "lápide": o conteúdo some da exibição
    m.anexos = [];
    m.reacoes.clear();
  },

  'reacao.add'(s, e) {
    const m = s.msgPorId.get(e.dados.alvo);
    const { emoji } = e.dados;
    if (!m || m.apagado || !emojiValido(emoji)) return false;
    let quem = m.reacoes.get(emoji);
    if (!quem) {
      if (m.reacoes.size >= MAX_REACOES_DISTINTAS) return false;
      m.reacoes.set(emoji, (quem = new Set()));
    }
    quem.add(e.autor);
  },

  'reacao.remover'(s, e) {
    const m = s.msgPorId.get(e.dados.alvo);
    const quem = m?.reacoes.get(e.dados.emoji);
    if (!quem) return false;
    quem.delete(e.autor);
    if (!quem.size) m.reacoes.delete(e.dados.emoji);
  },
};

function aplicar(s, e) {
  const regra = regras[e.tipo];
  if (!regra) return; // tipo desconhecido (versão mais nova do app): ignora
  if (!s.membros.has(e.autor)) s.membros.set(e.autor, { pub: e.autor, nome: null });
  regra(s, e);
}

/** `entradas` já validadas (assinatura/hash) e deduplicadas. */
export function construirEstado(grupoId, entradas) {
  const s = estadoVazio(grupoId);
  s.total = entradas.length;

  const genesis = entradas.find((e) => e.id === grupoId && e.grupo === null && e.tipo === 'grupo.criar');
  if (!genesis || !nomeValido(genesis.dados.nome)) return s;

  s.pronto = true;
  s.nome = genesis.dados.nome;
  s.dono = genesis.autor;
  s.membros.set(genesis.autor, { pub: genesis.autor, nome: null });

  const resto = entradas.filter((e) => e !== genesis).sort(compararEntradas);
  for (const e of resto) aplicar(s, e);
  return s;
}

export function canaisVisiveis(s, tipo = null) {
  return [...s.canais.values()].filter((c) => !c.apagado && (!tipo || c.tipo === tipo));
}

export function nomeDe(s, pub) {
  return s.membros.get(pub)?.nome ?? null;
}
