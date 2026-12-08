// Funções de apoio da interface (sem Vue).

import { nomeDe } from '../core/estado.js';
import { curta } from '../core/identidade.js';

export function hora(hlc) {
  const d = new Date(Number(hlc.split('-')[0]));
  const hoje = new Date().toDateString() === d.toDateString();
  return hoje
    ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

export function tamanhoLegivel(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

/** Cor estável derivada da chave pública, para o avatar. */
export function corDe(pub) {
  let n = 0;
  for (const ch of pub ?? '?') n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${n % 360} 55% 50%)`;
}

/** Apelido do membro no grupo, ou o começo da chave pública. */
export const nomeNoGrupo = (estado, pub) => (estado && nomeDe(estado, pub)) ?? curta(pub ?? '?');

export const iniciais = (t) => (t ?? '?').trim().slice(0, 2).toUpperCase();

export async function copiar(texto) {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    return false;
  }
}

export function baixarBlob(nome, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function explicarErroMic(nome) {
  switch (nome) {
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'Nenhum microfone encontrado. Conecte um e clique em "Tentar de novo".';
    case 'NotAllowedError':
      return 'Permissão de microfone negada. Libere o microfone nas permissões do site (ícone ao lado do endereço) e tente de novo.';
    case 'NotReadableError':
      return 'O microfone está em uso por outro programa. Feche-o e tente de novo.';
    case 'SecurityError':
      return 'O navegador não permite usar o microfone aqui (o site precisa estar em HTTPS).';
    default:
      return 'Não foi possível usar o microfone.';
  }
}

/** Roda uma ação do usuário mostrando o erro, se houver (e pedindo confirmação antes, se `pergunta`). */
export async function agir(fn, pergunta) {
  if (pergunta && !confirm(pergunta)) return;
  try {
    await fn();
  } catch (err) {
    alert(err.message);
  }
}
