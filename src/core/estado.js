// Reconstrói o estado de um grupo reaplicando o log em ordem.
// Cada cliente aplica as mesmas regras sobre o mesmo log e chega ao mesmo estado:
// é isso que substitui o servidor. Entradas sem permissão são simplesmente ignoradas.

import { compararEntradas } from './entrada.js';

const CANAL_ID_RE = /^[a-z0-9-]{1,32}$/;
const MAX_NOME = 32;
const MAX_TEXTO = 4000;
export const MAX_ANEXOS = 10;
// 1 GiB por arquivo. Versões com limite de 100 MiB descartam a mensagem inteira com anexo maior.
export const MAX_ARQUIVO = 1024 * 1024 * 1024;
const HASH_RE = /^[A-Za-z0-9_-]{43}$/;
const TIPOS_CANAL = ['texto', 'voz'];
const MIMES_FOTO = ['image/webp', 'image/png', 'image/jpeg'];
export const MAX_FOTO = 256 * 1024; // foto de perfil (já reduzida no aparelho de quem envia)
// Fundo do cartão de perfil: a imagem vai como está (GIF animado inclusive), até 1,5 MB. SVG não.
// Só os metadados vão no log; a imagem é baixada sob demanda por quem abre o cartão.
export const MAX_FUNDO = 1.5 * 1024 * 1024;
export const TEXTO_MAX_FUNDO = '1,5 MB';
export const MAX_DESCRICAO = 300;
const MIME_FUNDO_RE = /^image\/(?!svg)[a-z0-9.+-]{1,50}$/;
export const mimeFundoValido = (m) => typeof m === 'string' && MIME_FUNDO_RE.test(m);
const MAX_CANAIS_ORDEM = 200;
export const MAX_REACOES_DISTINTAS = 20;

// Efeitos sonoros (soundboard): o arquivo vai como anexo; o log guarda só os metadados.
export const MAX_SONS = 50; // por grupo
export const MAX_SOM_BYTES = 300 * 1024;
export const MAX_SOM_MS = 5000;
export const MIMES_SOM = ['audio/mpeg', 'audio/ogg', 'audio/webm', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/mp4', 'audio/aac', 'audio/flac'];

/** Um emoji (inclui sequências com modificadores/ZWJ, como 👍🏽 ou 👨‍👩‍👧). */
export const emojiValido = (s) =>
  typeof s === 'string' && s.length >= 1 && s.length <= 16 && !/\s/u.test(s) && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(s);

export const nomeValido = (s) => typeof s === 'string' && s.trim().length > 0 && s.length <= MAX_NOME;
const textoValido = (s) => typeof s === 'string' && s.trim().length > 0 && s.length <= MAX_TEXTO;

/** Foto de perfil: só metadados, como um anexo. null/ausente = sem foto. */
export function fotoValida(f) {
  if (f === undefined || f === null) return null;
  if (!f || typeof f !== 'object' || !HASH_RE.test(f.hash ?? '')) return false;
  if (!MIMES_FOTO.includes(f.mime) || !Number.isInteger(f.tamanho) || f.tamanho <= 0 || f.tamanho > MAX_FOTO) return false;
  return { hash: f.hash, mime: f.mime, tamanho: f.tamanho };
}

/** Fundo do perfil: metadados como a foto. Inválido = sem fundo (não derruba o resto do perfil). */
export function fundoValido(f) {
  if (!f || typeof f !== 'object' || !HASH_RE.test(f.hash ?? '')) return null;
  if (!mimeFundoValido(f.mime) || !Number.isInteger(f.tamanho) || f.tamanho <= 0 || f.tamanho > MAX_FUNDO) return null;
  return { hash: f.hash, mime: f.mime, tamanho: f.tamanho };
}

/** Descrição ("sobre mim"): texto curto; vazia ou inválida = sem descrição. */
export function descricaoValida(s) {
  return typeof s === 'string' && s.trim() && s.length <= MAX_DESCRICAO ? s.trim() : null;
}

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
    aprovacao: false, // true = quem entra precisa ser aceito por um admin
    abertoDesde: '', // hlc a partir do qual o grupo voltou a ser aberto
    canais: new Map(), // id -> { id, nome, tipo: 'texto'|'voz', apagado, ordem }
    mensagens: new Map(), // canalId -> [mensagem]
    msgPorId: new Map(),
    // pub -> { pub, nome, foto, status: null|'pendente'|'aceito'|'banido', cargo: 'dono'|'admin'|'membro', janelas, pedidoEm, silenciadoVoz, no }
    // janelas: [{ de: hlc, ate: seq }] — entradas do autor só valem se hlc >= de e seq <= ate em alguma janela.
    // adminJanelas: o mesmo, para as moderações de quem é ou foi admin.
    membros: new Map(),
    sons: new Map(), // hash -> { hash, nome, emoji, mime, tamanho, duracao, autor, hlc } (efeitos sonoros)
    sonsAtivos: true, // o dono pode desligar os efeitos sonoros no grupo (grupo.sons)
    segredo: null, // segredo atual do convite, se algum admin já o trocou (grupo.convite)
    segredoEm: null,
    total: 0, // entradas consideradas (inclusive inválidas e a criação)
    membrosAplicados: 0, // quantas eram de membros
    ultima: null, // { id, hlc } da última entrada (fora as de membros) aplicada, na ordem do log
    versao: 0, // muda a cada avancarEstado (o objeto é o mesmo: quem guarda cache usa isto)
    versaoEstado: VERSAO_ESTADO,
  };
}

// ---------- membros: aprovação, banimento e cargos ----------
//
// Status: null (nunca pediu / recusado / desbanido) → 'pendente' (membro.pedir) → 'aceito' (membro.aceitar)
//         qualquer um → 'banido' (membro.banir). Em grupo aberto (sem aprovação), status null = aceito.
// O banimento leva `ateSeq`: a última entrada do banido que o admin tinha visto. Entradas com seq maior
// são descartadas por todos, mesmo com data falsa (hlc antigo) — a ordem por seq não dá para forjar.
// O rebaixamento de admin (membro.cargo → 'membro') leva `ateSeq` do mesmo jeito, mas só corta o poder de
// moderar: as ações de moderação do ex-admin com seq maior deixam de valer (adminJanelas), as mensagens não.

const TIPOS_MEMBRO = new Set(['grupo.aprovacao', 'membro.pedir', 'membro.aceitar', 'membro.recusar', 'membro.banir', 'membro.desbanir', 'membro.cargo']);
const TIPOS_MODERACAO = new Set(['membro.aceitar', 'membro.recusar', 'membro.banir', 'membro.desbanir']);
const CARGOS = ['admin', 'membro'];

function membro(s, pub) {
  let m = s.membros.get(pub);
  if (!m) {
    m = {
      pub, nome: null, foto: null, status: null, cargo: pub === s.dono ? 'dono' : 'membro', pedidoEm: null, silenciadoVoz: false, no: false,
      janelas: s.aprovacao ? [] : [{ de: s.abertoDesde, ate: Infinity }],
      adminJanelas: [], // [{ de: hlc, ate: seq }] — quando foi admin (como `janelas`, mas para moderar)
    };
    s.membros.set(pub, m);
  }
  return m;
}

/** 'aceito' | 'pendente' | 'banido' | null (desconhecido, num grupo com aprovação). */
export function statusDe(s, pub) {
  if (pub === s.dono) return 'aceito';
  const st = s.membros.get(pub)?.status ?? null;
  if (st) return st;
  return s.aprovacao ? null : 'aceito';
}

export const ehAdmin = (s, pub) => pub === s.dono || (s.membros.get(pub)?.cargo === 'admin' && statusDe(s, pub) === 'aceito');

/** O dono modera todos; admins moderam quem não é dono nem admin. Ninguém modera a si mesmo. */
export const podeModerar = (s, ator, alvo) =>
  typeof alvo === 'string' && alvo !== s.dono && alvo !== ator && ehAdmin(s, ator) && (ator === s.dono || s.membros.get(alvo)?.cargo !== 'admin');

/** A entrada vem de alguém autorizado a publicar naquele momento? */
function permitido(s, e) {
  if (e.autor === s.dono) return true;
  const m = s.membros.get(e.autor);
  const janelas = m ? m.janelas : s.aprovacao ? [] : [{ de: s.abertoDesde, ate: Infinity }];
  return janelas.some((w) => e.hlc >= w.de && e.seq <= w.ate);
}

/** Uma moderação de admin está dentro de uma janela em que o autor era admin? (Outras entradas: sim.) */
function moderacaoNaJanela(s, e) {
  if (!TIPOS_MODERACAO.has(e.tipo) || e.autor === s.dono) return true;
  return !!s.membros.get(e.autor)?.adminJanelas?.some((w) => e.hlc >= w.de && e.seq <= w.ate);
}

/** Fecha as janelas de admin abertas: moderações com seq maior que `ateSeq` deixam de valer. */
function fecharAdmin(m, ateSeq) {
  for (const w of m.adminJanelas) if (w.ate > ateSeq) w.ate = ateSeq;
}

const regrasMembro = {
  'grupo.aprovacao'(s, e, ctx) {
    const { ativa } = e.dados;
    if (e.autor !== s.dono || typeof ativa !== 'boolean' || ativa === s.aprovacao) return false;
    if (ativa) {
      // Quem já participava do grupo aberto vira membro aceito.
      for (const autor of ctx.autoresAntes(e.hlc)) {
        if (autor === s.dono) continue;
        const m = membro(s, autor);
        if (m.status === null && m.janelas.some((w) => w.ate === Infinity)) m.status = 'aceito';
      }
      s.aprovacao = true;
    } else {
      s.aprovacao = false;
      s.abertoDesde = e.hlc;
      for (const m of s.membros.values()) {
        if (m.status === 'banido' || m.pub === s.dono) continue;
        if (m.status === 'pendente') m.status = null;
        if (!m.janelas.some((w) => w.ate === Infinity)) m.janelas.push({ de: e.hlc, ate: Infinity });
      }
    }
  },

  'membro.pedir'(s, e) {
    if (!s.aprovacao || e.autor === s.dono) return false;
    const m = membro(s, e.autor);
    if (m.status !== null) return false;
    m.status = 'pendente';
    m.pedidoEm = e.hlc;
    if (nomeValido(e.dados.nome)) {
      m.nome = e.dados.nome;
      m.perfilEm = e.hlc;
      m.log = null; // ver perfil.definir
    }
    m.no = e.dados.no === true;
  },

  'membro.aceitar'(s, e) {
    const alvo = e.dados.chave;
    if (!podeModerar(s, e.autor, alvo) || s.membros.get(alvo)?.status !== 'pendente') return false;
    const m = membro(s, alvo);
    m.status = 'aceito';
    m.janelas.push({ de: e.hlc, ate: Infinity });
  },

  'membro.recusar'(s, e) {
    const alvo = e.dados.chave;
    if (!podeModerar(s, e.autor, alvo) || s.membros.get(alvo)?.status !== 'pendente') return false;
    s.membros.get(alvo).status = null;
  },

  'membro.banir'(s, e) {
    const { chave: alvo, ateSeq } = e.dados;
    if (!podeModerar(s, e.autor, alvo) || !Number.isInteger(ateSeq) || ateSeq < 0) return false;
    const m = membro(s, alvo);
    if (m.status === 'banido') return false;
    m.status = 'banido';
    m.cargo = 'membro';
    for (const w of m.janelas) if (w.ate > ateSeq) w.ate = ateSeq;
    fecharAdmin(m, ateSeq);
  },

  'membro.desbanir'(s, e) {
    const alvo = e.dados.chave;
    if (!podeModerar(s, e.autor, alvo) || s.membros.get(alvo)?.status !== 'banido') return false;
    const m = s.membros.get(alvo);
    m.status = null; // com aprovação, precisa pedir de novo
    if (!s.aprovacao) m.janelas.push({ de: e.hlc, ate: Infinity });
  },

  'membro.cargo'(s, e) {
    const { chave: alvo, cargo, ateSeq } = e.dados;
    if (e.autor !== s.dono || typeof alvo !== 'string' || alvo === s.dono || !CARGOS.includes(cargo)) return false;
    // ateSeq (rebaixamento): opcional, porque versões antigas não o mandam; nesse caso o corte não acontece.
    if (ateSeq !== undefined && (!Number.isInteger(ateSeq) || ateSeq < 0)) return false;
    const m = membro(s, alvo);
    if (m.status === 'banido') return false;
    if (cargo === 'admin' && statusDe(s, alvo) !== 'aceito') {
      // O dono garante por quem promove: vira aceito também.
      m.status = 'aceito';
      m.janelas.push({ de: e.hlc, ate: Infinity });
    }
    if (cargo === 'admin' && m.cargo !== 'admin') m.adminJanelas.push({ de: e.hlc, ate: Infinity });
    if (cargo === 'membro' && ateSeq !== undefined) fecharAdmin(m, ateSeq);
    m.cargo = cargo;
  },
};

/** Aplica as entradas de membros em ordem. `filtro` descarta entradas de autores não autorizados. */
function processarMembros(s, genesis, lista, ctx, filtro) {
  s.aprovacao = genesis.dados.aprovacao === true;
  s.abertoDesde = '';
  s.membros = new Map();
  membro(s, genesis.autor);
  for (const e of lista) {
    if (filtro && !filtro(e)) continue;
    regrasMembro[e.tipo](s, e, ctx);
  }
}

const regras = {
  'grupo.renomear'(s, e) {
    if (e.autor !== s.dono || !nomeValido(e.dados.nome)) return false;
    s.nome = e.dados.nome;
  },

  // O perfil vai inteiro em cada entrada: sem `foto` = sem foto.
  'perfil.definir'(s, e) {
    const foto = fotoValida(e.dados.foto);
    if (!nomeValido(e.dados.nome) || foto === false) return false;
    const m = s.membros.get(e.autor);
    m.nome = e.dados.nome;
    m.foto = foto;
    // Campos opcionais (versões antigas os ignoram): inválidos viram "sem", sem recusar a entrada.
    m.fundo = fundoValido(e.dados.fundo);
    m.descricao = descricaoValida(e.dados.descricao);
    m.no = e.dados.no === true; // "nó sempre ligado": um peer sem interface que guarda e repassa o histórico
    // Quando o log definiu o perfil. O App sobrepõe nome, foto, fundo e descrição com o perfil assinado
    // (core/perfil.js) se ele for mais novo, guardando os valores do log em m.log; o log mudou, então o
    // que estava guardado não vale mais.
    m.perfilEm = e.hlc;
    m.log = null;
  },

  // Revogar convite: um admin troca o segredo do grupo. Só membros aceitos recebem esta entrada
  // (não é pública: core/acesso.js), então quem só tinha o link antigo não fica sabendo do novo.
  'grupo.convite'(s, e) {
    const { segredo } = e.dados;
    if (!ehAdmin(s, e.autor) || typeof segredo !== 'string' || !SEGREDO_RE.test(segredo)) return false;
    s.segredo = segredo;
    s.segredoEm = e.hlc;
  },

  'canal.criar'(s, e) {
    const { id, nome, tipo = 'texto' } = e.dados;
    if (e.autor !== s.dono || !CANAL_ID_RE.test(id ?? '') || s.canais.has(id) || !nomeValido(nome)) return false;
    if (!TIPOS_CANAL.includes(tipo)) return false;
    s.canais.set(id, { id, nome, tipo, apagado: false, ordem: null });
    s.mensagens.set(id, []);
  },

  'canal.renomear'(s, e) {
    const canal = s.canais.get(e.dados.id);
    if (e.autor !== s.dono || !canal || canal.apagado || !nomeValido(e.dados.nome)) return false;
    canal.nome = e.dados.nome;
  },

  /** Nova ordem dos canais: os listados vêm primeiro, nessa ordem; os outros depois, na ordem de criação. */
  'canal.ordenar'(s, e) {
    const { ids } = e.dados;
    if (e.autor !== s.dono || !Array.isArray(ids) || !ids.length || ids.length > MAX_CANAIS_ORDEM) return false;
    if (new Set(ids).size !== ids.length || !ids.every((id) => s.canais.has(id))) return false;
    for (const c of s.canais.values()) c.ordem = null;
    ids.forEach((id, i) => (s.canais.get(id).ordem = i));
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
      editado: false, apagado: false, fixada: false,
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
    if (!m || (m.autor !== e.autor && !ehAdmin(s, e.autor))) return false;
    m.apagado = true;
    m.texto = null; // "lápide": o conteúdo some da exibição
    m.anexos = [];
    m.reacoes.clear();
    m.fixada = false;
  },

  // Fixar: admins (e o dono). A mensagem aparece na lista de fixadas do canal.
  'msg.fixar'(s, e) {
    const m = s.msgPorId.get(e.dados.alvo);
    if (!m || m.apagado || m.fixada || !ehAdmin(s, e.autor)) return false;
    m.fixada = true;
    m.fixadaEm = e.hlc;
  },

  'msg.desfixar'(s, e) {
    const m = s.msgPorId.get(e.dados.alvo);
    if (!m || !m.fixada || !ehAdmin(s, e.autor)) return false;
    m.fixada = false;
  },

  // Silenciar na voz (moderação): vale até ser desfeito. Quem recebe o áudio deixa de tocá-lo,
  // e o app de quem foi silenciado não envia o microfone.
  'voz.silenciar'(s, e) {
    const { chave: alvo, silenciado } = e.dados;
    if (!podeModerar(s, e.autor, alvo) || typeof silenciado !== 'boolean') return false;
    const m = membro(s, alvo);
    if (m.silenciadoVoz === silenciado) return false;
    m.silenciadoVoz = silenciado;
  },

  // ---------- efeitos sonoros ----------

  // O dono liga/desliga os efeitos sonoros no grupo (os sons cadastrados continuam guardados).
  'grupo.sons'(s, e) {
    const { ativos } = e.dados;
    if (e.autor !== s.dono || typeof ativos !== 'boolean' || ativos === s.sonsAtivos) return false;
    s.sonsAtivos = ativos;
  },

  // Qualquer membro cadastra um som (até MAX_SONS por grupo). O conteúdo é buscado pelo hash, como um anexo.
  'som.add'(s, e) {
    const { hash, nome, emoji = null, mime, tamanho, duracao } = e.dados;
    if (!HASH_RE.test(hash ?? '') || s.sons.has(hash) || s.sons.size >= MAX_SONS || !nomeValido(nome)) return false;
    if (emoji !== null && !emojiValido(emoji)) return false;
    if (!MIMES_SOM.includes(mime) || !Number.isInteger(tamanho) || tamanho <= 0 || tamanho > MAX_SOM_BYTES) return false;
    if (!Number.isInteger(duracao) || duracao <= 0 || duracao > MAX_SOM_MS) return false;
    s.sons.set(hash, { hash, nome, emoji, mime, tamanho, duracao, autor: e.autor, hlc: e.hlc });
  },

  // Quem cadastrou ou um admin apaga.
  'som.remover'(s, e) {
    const som = s.sons.get(e.dados.hash);
    if (!som || (som.autor !== e.autor && !ehAdmin(s, e.autor))) return false;
    s.sons.delete(som.hash);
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
  if (!permitido(s, e)) return; // autor não aceito, banido, ou entrada fora da janela dele
  membro(s, e.autor);
  regra(s, e);
}

const SEGREDO_RE = /^[A-Za-z0-9_-]{43}$/;

/** Muda sempre que as regras (ou o formato do estado) mudam: fotografias antigas deixam de valer. */
export const VERSAO_ESTADO = 5;

/** `entradas` já validadas (assinatura/hash) e deduplicadas. */
export function construirEstado(grupoId, entradas) {
  const s = estadoVazio(grupoId);
  s.total = entradas.length;

  const genesis = entradas.find((e) => e.id === grupoId && e.grupo === null && e.tipo === 'grupo.criar');
  if (!genesis || !nomeValido(genesis.dados.nome)) return s;

  s.pronto = true;
  s.nome = genesis.dados.nome;
  s.dono = genesis.autor;

  const resto = entradas.filter((e) => e !== genesis).sort(compararEntradas);
  const ctx = { autoresAntes: (hlc) => new Set(resto.filter((e) => e.hlc < hlc).map((e) => e.autor)) };
  const deMembros = resto.filter((e) => TIPOS_MEMBRO.has(e.tipo));

  // 1ª passagem: quem é o quê. 2ª: refaz ignorando ações de quem ficou fora da própria janela
  // (ex.: um admin banido ou rebaixado que publica aceites com data antiga).
  processarMembros(s, genesis, deMembros, ctx);
  const previa = { ...s, membros: s.membros };
  processarMembros(s, genesis, deMembros, ctx, (e) => e.tipo === 'membro.pedir' || (permitido(previa, e) && moderacaoNaJanela(previa, e)));

  s.membrosAplicados = deMembros.length;
  for (const e of resto) if (!TIPOS_MEMBRO.has(e.tipo)) aplicar(s, e);
  s.ultima = resto.findLast((e) => !TIPOS_MEMBRO.has(e.tipo)) ?? null;
  if (s.ultima) s.ultima = { id: s.ultima.id, hlc: s.ultima.hlc };
  return s;
}

/**
 * Aplica entradas novas sobre um estado já construído, sem reprocessar o log — o caso comum
 * (mensagens, reações, edições chegando em ordem). Só dá quando nenhuma delas é de membros
 * (que podem mudar a validade de entradas antigas) e todas vêm depois da última aplicada.
 * Devolve o novo estado, ou null (sem mexer em nada) quando é preciso reconstruir com construirEstado.
 * Atenção: as coleções (Maps, listas) são compartilhadas com o estado anterior, que deixa de valer.
 */
export function avancarEstado(s, novas) {
  if (!s.pronto || !novas.length) return s;
  const ordenadas = [...novas].sort(compararEntradas);
  if (ordenadas.some((e) => TIPOS_MEMBRO.has(e.tipo) || e.tipo === 'grupo.criar')) return null;
  if (s.ultima && compararEntradas(ordenadas[0], s.ultima) <= 0) return null;
  // Objeto novo (as coleções são as mesmas): quem compara por identidade percebe a mudança.
  const n = { ...s };
  for (const e of ordenadas) {
    copiarAlvos(n, e);
    aplicar(n, e);
  }
  const ultima = ordenadas.at(-1);
  n.ultima = { id: ultima.id, hlc: ultima.hlc };
  n.total += novas.length;
  n.versao = (s.versao ?? 0) + 1;
  return n;
}

/**
 * Antes de aplicar uma entrada no lugar, troca por cópias os objetos que ela pode alterar
 * (mensagem alvo, canais, o membro autor): a interface compara por identidade para redesenhar.
 */
function copiarAlvos(s, e) {
  const m = typeof e.dados?.alvo === 'string' ? s.msgPorId.get(e.dados.alvo) : null;
  if (m) {
    const copia = { ...m, reacoes: new Map([...m.reacoes].map(([k, v]) => [k, new Set(v)])) };
    s.msgPorId.set(m.id, copia);
    const lista = s.mensagens.get(m.canal);
    const i = lista.lastIndexOf(m);
    if (i >= 0) lista[i] = copia;
  }
  if (e.tipo.startsWith('canal.')) for (const [id, c] of s.canais) s.canais.set(id, { ...c });
  if (e.tipo.startsWith('som.')) s.sons = new Map(s.sons);
  for (const pub of [e.autor, e.dados?.chave]) {
    const mb = typeof pub === 'string' && s.membros.get(pub);
    if (mb) s.membros.set(pub, { ...mb });
  }
}

/**
 * Uma fotografia (estado salvo) ainda vale para estas entradas? Vale se as entradas de membros são
 * as mesmas e as demais até s.ultima também (o log só cresce: basta contar). As que vierem depois
 * são aplicadas com avancarEstado. Devolve as entradas que faltam aplicar, ou null se não vale.
 */
export function restoDaFotografia(s, entradas) {
  if (!s?.pronto || s.versaoEstado !== VERSAO_ESTADO) return null;
  let membros = 0;
  let ate = 0;
  const depois = [];
  for (const e of entradas) {
    if (e.id === s.id) continue; // a criação do grupo
    if (TIPOS_MEMBRO.has(e.tipo)) membros++;
    else if (s.ultima && compararEntradas(e, s.ultima) <= 0) ate++;
    else depois.push(e);
  }
  const naoMembros = s.total - 1 - s.membrosAplicados;
  return membros === s.membrosAplicados && ate === naoMembros ? depois : null;
}

/** Membros agrupados por status, para a interface. */
export function membrosPorStatus(s) {
  const out = { aceito: [], pendente: [], banido: [] };
  for (const m of s.membros.values()) {
    const st = statusDe(s, m.pub);
    if (out[st]) out[st].push(m);
  }
  return out;
}

/** Canais não apagados, na ordem definida pelo dono (canal.ordenar) e depois na de criação. */
export function canaisVisiveis(s, tipo = null) {
  const lista = [...s.canais.values()].filter((c) => !c.apagado && (!tipo || c.tipo === tipo));
  return lista.sort((a, b) => (a.ordem ?? Infinity) - (b.ordem ?? Infinity) || 0);
}

/** Sons do grupo, na ordem em que foram cadastrados. */
export function sonsDoGrupo(s) {
  return [...s.sons.values()];
}

/** Mensagens fixadas de um canal, da fixada mais recentemente para a mais antiga. */
export function fixadas(s, canal) {
  return (s.mensagens.get(canal) ?? []).filter((m) => m.fixada).sort((a, b) => (a.fixadaEm < b.fixadaEm ? 1 : -1));
}

export function nomeDe(s, pub) {
  return s.membros.get(pub)?.nome ?? null;
}
