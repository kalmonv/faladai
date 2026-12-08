// Entrada do log: a unidade imutável, assinada, que todos os peers replicam.
//
// { v, grupo, autor, seq, hlc, tipo, dados, id, sig }
//   grupo: id do grupo (null só na entrada de criação, cujo id vira o id do grupo)
//   autor: chave pública Ed25519
//   seq:   contador do autor dentro do grupo (1, 2, 3...)
//   hlc:   carimbo do relógio lógico híbrido
//   id:    sha256 do corpo canônico; sig: assinatura do autor sobre esse hash

import { canonical, utf8, sha256, b64url } from './bytes.js';
import { assinar, verificar } from './identidade.js';
import { HLC_RE, ler, TOLERANCIA_FUTURO_MS } from './relogio.js';

export const VERSAO = 1;
export const TAMANHO_MAX = 64 * 1024;
const TIPO_RE = /^[a-z]+\.[a-z]+$/;

const corpoDe = (e) => ({
  v: e.v, grupo: e.grupo, autor: e.autor, seq: e.seq, hlc: e.hlc, tipo: e.tipo, dados: e.dados,
});

export async function criarEntrada(chaves, { grupo, seq, hlc, tipo, dados }) {
  const corpo = { v: VERSAO, grupo, autor: chaves.pub, seq, hlc, tipo, dados };
  const bytes = utf8(canonical(corpo));
  if (bytes.length > TAMANHO_MAX) throw new Error('Entrada grande demais');
  const hash = await sha256(bytes);
  const sig = await assinar(chaves.privateKey, hash);
  return { ...corpo, id: b64url(hash), sig: b64url(sig) };
}

/**
 * Confere formato, hash e assinatura. Não confere permissões: isso é papel do estado
 * (depende do que veio antes no log). `grupo` é o id do grupo esperado.
 */
export async function validarEntrada(e, grupo, agora = Date.now()) {
  if (!e || typeof e !== 'object') return false;
  if (e.v !== VERSAO) return false;
  if (typeof e.autor !== 'string' || typeof e.id !== 'string' || typeof e.sig !== 'string') return false;
  if (!Number.isInteger(e.seq) || e.seq < 1) return false;
  if (typeof e.hlc !== 'string' || !HLC_RE.test(e.hlc)) return false;
  if (ler(e.hlc).ms > agora + TOLERANCIA_FUTURO_MS) return false;
  if (typeof e.tipo !== 'string' || !TIPO_RE.test(e.tipo)) return false;
  if (!e.dados || typeof e.dados !== 'object' || Array.isArray(e.dados)) return false;

  if (e.grupo === null) {
    // Entrada de criação: o id dela É o id do grupo.
    if (e.tipo !== 'grupo.criar' || e.id !== grupo || e.seq !== 1) return false;
  } else if (e.grupo !== grupo) {
    return false;
  }

  const bytes = utf8(canonical(corpoDe(e)));
  if (bytes.length > TAMANHO_MAX) return false;
  const hash = await sha256(bytes);
  if (b64url(hash) !== e.id) return false;
  try {
    return await verificar(e.autor, e.sig, hash);
  } catch {
    return false;
  }
}

/** Ordem total usada por todos para reaplicar o log. */
export const compararEntradas = (a, b) =>
  a.hlc < b.hlc ? -1 : a.hlc > b.hlc ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
