// Senha do aparelho: guarda a chave privada cifrada no banco local (PBKDF2-SHA256 + AES-GCM, como no
// backup). Sem a senha, quem pegar o aparelho (ou uma cópia do perfil do navegador) não consegue se
// passar por você. As mensagens não são cifradas: os outros membros do grupo também as têm.
//
// Formato: { v: 1, it, sal, iv, dados } (base64url), dados = AES-GCM(chave privada pkcs8 em base64url).

import { b64url, fromB64url, utf8 } from './bytes.js';
import { chaveDaSenha, ITERACOES } from './backup.js';

export const SENHA_MIN = 6;

export async function cifrarChave(priv, senha, { iteracoes = ITERACOES } = {}) {
  if ((senha ?? '').length < SENHA_MIN) throw new Error(`A senha precisa ter pelo menos ${SENHA_MIN} caracteres`);
  const sal = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const chave = await chaveDaSenha(senha, sal, iteracoes);
  const dados = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, chave, utf8(priv)));
  return { v: 1, it: iteracoes, sal: b64url(sal), iv: b64url(iv), dados: b64url(dados) };
}

/** Devolve a chave privada; lança "Senha incorreta" se não abrir. */
export async function decifrarChave(cofre, senha) {
  try {
    const chave = await chaveDaSenha(senha ?? '', fromB64url(cofre.sal), cofre.it ?? ITERACOES);
    const dados = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64url(cofre.iv) }, chave, fromB64url(cofre.dados));
    return new TextDecoder().decode(dados);
  } catch {
    throw new Error('Senha incorreta');
  }
}
