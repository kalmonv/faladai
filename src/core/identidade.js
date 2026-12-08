// Identidade sem conta: um par de chaves Ed25519 gerado no aparelho.
// A chave pública (base64url) é o "usuário"; a privada nunca sai daqui (exceto em backup explícito).

import { b64url, fromB64url } from './bytes.js';

const ALG = { name: 'Ed25519' };

/** Gera um novo par de chaves, já serializado para guardar no IndexedDB. */
export async function gerarChaves() {
  const kp = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  const pub = b64url(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)));
  const priv = b64url(new Uint8Array(await crypto.subtle.exportKey('pkcs8', kp.privateKey)));
  return { pub, priv };
}

/** Converte o registro salvo em { pub, privateKey } pronto para assinar. */
export async function carregarChaves({ pub, priv }) {
  const privateKey = await crypto.subtle.importKey('pkcs8', fromB64url(priv), ALG, false, ['sign']);
  return { pub, privateKey };
}

export async function assinar(privateKey, bytes) {
  return new Uint8Array(await crypto.subtle.sign(ALG, privateKey, bytes));
}

const cachePublicas = new Map();

export async function verificar(pub, sig, bytes) {
  let key = cachePublicas.get(pub);
  if (!key) {
    key = await crypto.subtle.importKey('raw', fromB64url(pub), ALG, false, ['verify']);
    cachePublicas.set(pub, key);
  }
  return crypto.subtle.verify(ALG, key, fromB64url(sig), bytes);
}

/** Forma curta e legível de uma chave pública, para exibir quando não há apelido. */
export const curta = (pub) => pub.slice(0, 6);
