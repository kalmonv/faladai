// O que cada peer (já identificado pela prova de chave) pode receber e enviar numa sala.
//
// - Membro aceito: tudo (histórico completo, presença de voz, anexos, mídia).
// - Pendente / desconhecido: só o necessário para acompanhar o próprio pedido — a criação do grupo,
//   a configuração de aprovação, os cargos (para saber quem é admin) e as entradas sobre ele mesmo.
// - Banido: conexão encerrada.
//
// Se EU ainda não sou membro aceito (ou não tenho o grupo), não há o que proteger: troco tudo o que tenho.

import { statusDe } from './estado.js';

const TIPOS_PUBLICOS = new Set(['grupo.criar', 'grupo.aprovacao', 'membro.cargo']);

/**
 * completo: pode receber tudo de mim.
 * banido: devo derrubar a conexão.
 * restringir: das entradas que ele me manda, aceito de autoria dele só o pedido de entrada.
 */
export function politica(s, eu, autor) {
  if (!s.pronto || statusDe(s, eu) !== 'aceito') return { completo: true, banido: false, restringir: false };
  const st = statusDe(s, autor);
  return { completo: st === 'aceito', banido: st === 'banido', restringir: st === 'pendente' || st === 'banido' };
}

/** Entradas que alguém de fora (pendente/desconhecido) pode ver. */
export function entradasVisiveis(entradas, autor) {
  return entradas.filter(
    (e) => TIPOS_PUBLICOS.has(e.tipo) || (e.tipo.startsWith('membro.') && (e.autor === autor || e.dados?.chave === autor)),
  );
}

/** De um pendente, só aceito entradas de outros autores (repasse) ou o pedido dele. */
export function filtrarRecebidas(lista, autor) {
  return lista.filter((e) => e?.autor !== autor || e.tipo === 'membro.pedir');
}
