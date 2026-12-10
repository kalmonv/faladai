// Leitura em voz alta (speechSynthesis) de quem acabou de entrar no canal de voz.
//
// O nome é escrito pelo próprio usuário: antes de ler, tira links, emojis e símbolos e corta em
// MAX_NOME_FALADO caracteres (no fim de uma palavra, sem "..." — algumas vozes leriam "ponto ponto ponto").
// Sem voz em português no aparelho, não fala (fica só o aviso sonoro): ler com voz em inglês soa errado.
// A fala sai na saída de som padrão do sistema: speechSynthesis não deixa escolher o alto-falante.

export const MAX_NOME_FALADO = 20;
export const MAX_NOMES_FALADOS = 3; // mais que isso: "Ana, Bia e mais 2 pessoas"

/** Nome pronto para ler: sem links, emojis e símbolos, com no máximo MAX_NOME_FALADO caracteres. '' se não sobrar nada. */
export function nomeFalado(nome) {
  let s = String(nome ?? '')
    .normalize('NFC')
    .replace(/(?:https?:\/\/|www\.)\S*/gi, ' ')
    .replace(/[^\p{L}\p{M}\p{N}\s'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length > MAX_NOME_FALADO) {
    const espaco = s.slice(0, MAX_NOME_FALADO + 1).lastIndexOf(' ');
    s = espaco > 0 ? s.slice(0, espaco) : s.slice(0, MAX_NOME_FALADO);
  }
  s = s.replace(/^['\s-]+|['\s-]+$/g, '');
  return /[\p{L}\p{N}]/u.test(s) ? s : '';
}

/** "Ana acabou de entrar na chamada." / "Ana e Bia acabaram..." / "Ana, Bia e mais 2 pessoas acabaram..." */
export function fraseEntrada(nomes) {
  const n = nomes.map((x) => nomeFalado(x) || 'Alguém');
  if (!n.length) return '';
  let lista;
  if (n.length === 1) lista = n[0];
  else if (n.length <= MAX_NOMES_FALADOS) lista = `${n.slice(0, -1).join(', ')} e ${n.at(-1)}`;
  else lista = `${n[0]}, ${n[1]} e mais ${n.length - 2} ${n.length - 2 === 1 ? 'pessoa' : 'pessoas'}`;
  return `${lista} ${n.length === 1 ? 'acabou' : 'acabaram'} de entrar na chamada.`;
}

const suportaFala = () => typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';

/** Pede a lista de vozes (alguns navegadores só carregam na primeira chamada; ao entrar na chamada já fica pronta). */
export function prepararFala() {
  try {
    if (suportaFala()) speechSynthesis.getVoices();
  } catch {}
}

function vozPortugues() {
  const vozes = speechSynthesis.getVoices();
  const br = vozes.filter((v) => /^pt[-_]br$/i.test(v.lang));
  return br.find((v) => v.localService) ?? br[0] ?? vozes.find((v) => /^pt\b/i.test(v.lang)) ?? null;
}

/** Lê o texto, interrompendo o que estiver sendo lido. Devolve false se não deu para falar. */
export function falar(texto, { volume = 1 } = {}) {
  if (!texto || !suportaFala()) return false;
  try {
    const voz = vozPortugues();
    if (!voz) return false;
    speechSynthesis.cancel(); // nunca acumula fila
    const msg = new SpeechSynthesisUtterance(texto);
    msg.voice = voz;
    msg.lang = voz.lang;
    msg.rate = 1;
    msg.pitch = 1;
    msg.volume = Math.min(1, Math.max(0, volume));
    speechSynthesis.speak(msg);
    return true;
  } catch {
    return false;
  }
}

/** Para a leitura em andamento (ao sair da chamada ou ensurdecer). */
export function calar() {
  try {
    if (suportaFala()) speechSynthesis.cancel();
  } catch {}
}

export const leitorPadrao = { preparar: prepararFala, falar, calar };
