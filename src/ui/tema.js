// Tema visual (Glass / Aurora). É preferência do APARELHO, não do perfil: fica no localStorage,
// não entra no backup e vale antes do desbloqueio. Vira atributos no <html>, que o estilo.css lê:
//   data-espaco="oceano"  paleta da aurora e cor de destaque
//   data-modo="escuro"    escuro | claro
//   data-leve="sim"       sim = sem desfoque nem animação (celular fraco, bateria); nao = vidro de verdade
// As cores de cada espaço ficam só no estilo.css. O index.html repete a leitura (script inline) para
// aplicar o tema antes do app carregar: mudou a chave ou o formato aqui, mude lá também.
import { reactive, watch } from 'vue';

export const CHAVE_TEMA = 'faladai:tema';

export const ESPACOS = [
  { id: 'oceano', nome: 'Oceano' },
  { id: 'aurora', nome: 'Aurora' },
  { id: 'brasil', nome: 'Brasil' },
  { id: 'por-do-sol', nome: 'Pôr do sol' },
  { id: 'neon', nome: 'Neon' },
];

export const TEMA_PADRAO = Object.freeze({ espaco: 'oceano', claro: false, leve: true });

/** Aceita qualquer coisa (JSON antigo, lixo) e devolve um tema válido. */
export function normalizarTema(v) {
  const t = v && typeof v === 'object' ? v : {};
  return {
    espaco: ESPACOS.some((e) => e.id === t.espaco) ? t.espaco : TEMA_PADRAO.espaco,
    claro: typeof t.claro === 'boolean' ? t.claro : TEMA_PADRAO.claro,
    leve: typeof t.leve === 'boolean' ? t.leve : TEMA_PADRAO.leve,
  };
}

export function lerTema(armazenamento = globalThis.localStorage) {
  try {
    return normalizarTema(JSON.parse(armazenamento?.getItem(CHAVE_TEMA) ?? 'null'));
  } catch {
    return { ...TEMA_PADRAO };
  }
}

export function aplicarTema(t, raiz = globalThis.document?.documentElement) {
  if (!raiz?.dataset) return;
  raiz.dataset.espaco = t.espaco;
  raiz.dataset.modo = t.claro ? 'claro' : 'escuro';
  raiz.dataset.leve = t.leve ? 'sim' : 'nao';
}

/**
 * Pinta a barra do navegador/sistema (meta theme-color, no celular e no app instalado) com o fundo do tema.
 * O fundo é um color-mix; o canvas o converte num #rrggbb que qualquer navegador aceita na meta.
 */
let pincel = null;
function atualizarCorBarra() {
  const doc = globalThis.document;
  const meta = doc?.querySelector?.('meta[name="theme-color"]');
  if (!meta || !doc.body) return;
  const cor = getComputedStyle(doc.body).backgroundColor;
  pincel ??= doc.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!pincel) return;
  pincel.fillStyle = '#000';
  pincel.fillStyle = cor;
  pincel.fillRect(0, 0, 1, 1);
  const [r, g, b] = pincel.getImageData(0, 0, 1, 1).data;
  meta.content = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/** Estado reativo: a seção Aparência altera, o watch aplica e salva. */
export const tema = reactive(lerTema());

let iniciado = false;
export function iniciarTema() {
  if (iniciado) return;
  iniciado = true;
  aplicarTema(tema);
  atualizarCorBarra();
  watch(tema, (t) => {
    aplicarTema(t);
    atualizarCorBarra();
    try {
      globalThis.localStorage?.setItem(CHAVE_TEMA, JSON.stringify(t));
    } catch {}
  });
}
