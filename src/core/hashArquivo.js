// SHA-256 de um Blob (anexos de até 1 GB) sem carregar o arquivo inteiro na memória.
//
// Arquivos pequenos vão direto ao WebCrypto (nativo e rápido). Os maiores são lidos em partes pelo
// blob.stream() e passam pelo SHA-256 incremental do @noble/hashes (o WebCrypto só calcula de uma vez).

import { sha256 as sha256Incremental } from '@noble/hashes/sha2.js';
import { b64url, sha256 } from './bytes.js';

const LIMITE_DIRETO = 32 * 1024 * 1024;

/** SHA-256 (bytes) do conteúdo do Blob. */
export async function sha256DeBlob(blob, { limiteDireto = LIMITE_DIRETO } = {}) {
  if (blob.size <= limiteDireto) return sha256(new Uint8Array(await blob.arrayBuffer()));
  const h = sha256Incremental.create();
  const leitor = blob.stream().getReader();
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    h.update(value);
  }
  return h.digest();
}

/** Hash de um anexo como vai no log: SHA-256 em base64url. */
export async function hashDe(blob, opcoes) {
  return b64url(await sha256DeBlob(blob, opcoes));
}
