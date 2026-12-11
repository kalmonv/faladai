// Perfil: um documento assinado e substituível, fora do log dos grupos.
//
// { v, autor, versao, nome, descricao, foto, fundo, id, sig }
//   versao: ms (relógio de quem publica); de cada autor vale o documento de maior (versao, id).
//           Baseada em tempo, não num contador: um aparelho restaurado de backup não sabe o último
//           número usado, mas o relógio dele já passou de todos (e quem publica usa max(agora, visto + 1)).
//   foto:   { hash, mime, tamanho } como no log (o conteúdo é baixado pelo hash, conferido).
//   fundo:  { hash, mime, tamanho, mini? }; mini = miniatura em data URL (alguns pixels), um rascunho
//           para mostrar na hora, enquanto a imagem de verdade (até 1,5 MB, GIF inclusive) chega.
//   id:     sha256("faladai-perfil-v1|" + JSON canônico do corpo); sig: Ed25519 do autor sobre o id.
//           O prefixo separa o domínio: a assinatura de um perfil nunca vale como entrada nem como prova.
//
// Por ser assinado, qualquer peer pode repassar o perfil de outra pessoa sem poder alterá-lo. Quem repassa
// decide para quem (app/perfis.js): só a quem tem contexto em comum com o autor.

import { canonical, utf8, sha256, b64url } from './bytes.js';
import { assinar, verificar } from './identidade.js';
import { nomeValido, fotoValida, fundoValido, descricaoValida } from './estado.js';

export const VERSAO_PERFIL = 1;
export const PERFIL_MAX_BYTES = 6 * 1024;
export const MINI_MAX = 3000; // caracteres da data URL da miniatura do fundo
const TOLERANCIA_FUTURO_MS = 5 * 60 * 1000;
const HASH_RE = /^[A-Za-z0-9_-]{43}$/;
const MINI_RE = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/;
const DOMINIO = 'faladai-perfil-v1|';

export const miniValida = (m) => typeof m === 'string' && m.length <= MINI_MAX && MINI_RE.test(m);

/** Normaliza os campos do perfil (o que não vale vira null). Devolve null se o nome não vale. */
export function camposDoPerfil(d) {
  if (!d || typeof d !== 'object' || !nomeValido(d.nome)) return null;
  const foto = fotoValida(d.foto) || null;
  const base = fundoValido(d.fundo);
  const fundo = base && (miniValida(d.fundo.mini) ? { ...base, mini: d.fundo.mini } : base);
  return { nome: d.nome.trim(), descricao: descricaoValida(d.descricao), foto, fundo };
}

const corpoDe = (p) => ({
  v: p.v, autor: p.autor, versao: p.versao, nome: p.nome, descricao: p.descricao, foto: p.foto, fundo: p.fundo,
});

const bytesDoCorpo = (p) => utf8(DOMINIO + canonical(corpoDe(p)));

/** Assina um perfil. `campos`: { nome, descricao, foto, fundo }; `versao`: ms, maior que a anterior. */
export async function criarPerfil(chaves, versao, campos) {
  const c = camposDoPerfil(campos);
  if (!c) throw new Error('Perfil sem apelido');
  const corpo = { v: VERSAO_PERFIL, autor: chaves.pub, versao, ...c };
  const bytes = bytesDoCorpo(corpo);
  if (bytes.length > PERFIL_MAX_BYTES) throw new Error('Perfil grande demais');
  const hash = await sha256(bytes);
  return { ...corpo, id: b64url(hash), sig: b64url(await assinar(chaves.privateKey, hash)) };
}

/** Confere formato, campos, hash e assinatura. Devolve o perfil normalizado, ou null. */
export async function validarPerfil(p, agora = Date.now()) {
  if (!p || typeof p !== 'object' || p.v !== VERSAO_PERFIL) return null;
  if (!HASH_RE.test(p.autor ?? '') || typeof p.id !== 'string' || typeof p.sig !== 'string' || p.sig.length > 200) return null;
  if (!Number.isSafeInteger(p.versao) || p.versao <= 0 || p.versao > agora + TOLERANCIA_FUTURO_MS) return null;
  const c = camposDoPerfil(p);
  // Só aceita o documento como foi assinado: campos inválidos (que viraram null) invalidam o todo.
  if (!c || c.nome !== p.nome || c.descricao !== (p.descricao ?? null) || canonical(c.foto) !== canonical(p.foto ?? null)) return null;
  if (canonical(c.fundo) !== canonical(p.fundo ?? null)) return null;
  const perfil = { v: p.v, autor: p.autor, versao: p.versao, ...c, id: p.id, sig: p.sig };
  const bytes = bytesDoCorpo(perfil);
  if (bytes.length > PERFIL_MAX_BYTES) return null;
  const hash = await sha256(bytes);
  if (b64url(hash) !== p.id) return null;
  try {
    return (await verificar(p.autor, p.sig, hash)) ? perfil : null;
  } catch {
    return null;
  }
}

/** `a` substitui `b`? (Mesmo autor; vale o maior (versao, id): todos escolhem o mesmo.) */
export const maisNovo = (a, b) => !b || a.versao > b.versao || (a.versao === b.versao && a.id > b.id);
