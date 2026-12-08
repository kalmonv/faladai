// Backup da identidade: a chave privada + os grupos (id e senha), para restaurar em outro aparelho.
//
// Formato (JSON, depois base64url num "código" de texto):
//   { tipo: 'faladai-backup', v: 1, pub, priv, nome, grupos: [{ id, secret }] }
// Com senha, o conteúdo vai cifrado (PBKDF2-SHA256 600k iterações + AES-GCM):
//   { tipo: 'faladai-backup', v: 1, cifrado: true, sal, iv, dados }

import { b64url, fromB64url, utf8 } from './bytes.js';

const TIPO = 'faladai-backup';
export const ITERACOES = 600_000;
const dec = new TextDecoder();

/** Chave AES-GCM derivada da senha (também usada pelo backup completo). */
export async function chaveDaSenha(senha, sal, iteracoes) {
  const base = await crypto.subtle.importKey('raw', utf8(senha), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: iteracoes },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Gera o código de backup (texto). Sem senha, qualquer um com o código vira você. */
export async function exportarBackup({ pub, priv, nome, grupos }, senha = '', { iteracoes = ITERACOES } = {}) {
  const conteudo = { tipo: TIPO, v: 1, pub, priv, nome: nome ?? null, grupos: grupos.map(({ id, secret }) => ({ id, secret })) };
  let pacote = conteudo;
  if (senha) {
    const sal = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const chave = await chaveDaSenha(senha, sal, iteracoes);
    const dados = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, chave, utf8(JSON.stringify(conteudo))));
    pacote = { tipo: TIPO, v: 1, cifrado: true, it: iteracoes, sal: b64url(sal), iv: b64url(iv), dados: b64url(dados) };
  }
  return b64url(utf8(JSON.stringify(pacote)));
}

/** Lê o código sem decifrar: diz se precisa de senha. Lança se não for um backup válido. */
export function inspecionarBackup(codigo) {
  let pacote;
  try {
    pacote = JSON.parse(dec.decode(fromB64url(codigo.trim())));
  } catch {
    throw new Error('Código de backup inválido');
  }
  if (pacote?.tipo !== TIPO || pacote.v !== 1) throw new Error('Isto não é um backup do faladai');
  return { pacote, precisaSenha: !!pacote.cifrado };
}

/** Decifra (se preciso) e valida. Devolve { pub, priv, nome, grupos }. */
export async function importarBackup(codigo, senha = '') {
  let { pacote } = inspecionarBackup(codigo);
  if (pacote.cifrado) {
    if (!senha) throw new Error('Este backup tem senha');
    try {
      const chave = await chaveDaSenha(senha, fromB64url(pacote.sal), pacote.it ?? ITERACOES);
      const claro = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64url(pacote.iv) }, chave, fromB64url(pacote.dados));
      pacote = JSON.parse(dec.decode(claro));
    } catch {
      throw new Error('Senha incorreta');
    }
  }
  const { pub, priv, nome, grupos } = pacote;
  const idRe = /^[A-Za-z0-9_-]{43}$/;
  if (typeof pub !== 'string' || typeof priv !== 'string') throw new Error('Backup incompleto');
  if (!Array.isArray(grupos) || !grupos.every((g) => idRe.test(g?.id ?? '') && idRe.test(g?.secret ?? ''))) {
    throw new Error('Lista de grupos inválida no backup');
  }
  return { pub, priv, nome: typeof nome === 'string' ? nome : null, grupos };
}
