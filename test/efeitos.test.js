// Efeitos de voz: o processador de tom (rodado fora do navegador) e a montagem/troca da cadeia.

import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import {
  criarCadeiaEfeito,
  curvaDistorcao,
  efeitoValido,
  ganhoMicValido,
  semitons,
  suportaEfeito,
  usaTom,
  EFEITOS,
  GANHO_MIC_MAX,
  GANHO_MIC_MIN,
} from '../src/app/efeitos.js';

// ---------- processador de tom ----------

let Tom;
beforeAll(async () => {
  vi.stubGlobal('AudioWorkletProcessor', class {
    port = { onmessage: null };
  });
  vi.stubGlobal('registerProcessor', (nome, classe) => {
    if (nome === 'faladai-tom') Tom = classe;
  });
  await import('../src/app/tom.worklet.js');
  vi.unstubAllGlobals();
});

const TAXA = 48000;

/** Passa uma senoide pelo processador em blocos de 128 e devolve a saída. */
function processar(razao, freq, segundos = 0.5) {
  const p = new Tom({ processorOptions: { razao } });
  const total = Math.round(TAXA * segundos);
  const saida = new Float32Array(total);
  for (let i = 0; i < total; i += 128) {
    const entrada = new Float32Array(128).map((_, k) => Math.sin((2 * Math.PI * freq * (i + k)) / TAXA));
    const bloco = [new Float32Array(128)];
    p.process([[entrada]], [bloco]);
    saida.set(bloco[0].subarray(0, Math.min(128, total - i)), i);
  }
  return saida;
}

/** Frequência dominante estimada por cruzamentos de zero (ignora o começo, ainda enchendo o buffer). */
function frequencia(sinal) {
  const inicio = 4096;
  let cruzamentos = 0;
  for (let i = inicio + 1; i < sinal.length; i++) if (sinal[i - 1] < 0 && sinal[i] >= 0) cruzamentos++;
  return (cruzamentos * TAXA) / (sinal.length - inicio);
}

describe('processador de tom', () => {
  it('razão 1 mantém a frequência', () => {
    expect(frequencia(processar(1, 220))).toBeCloseTo(220, -1);
  });

  it('sobe e desce o tom na razão pedida', () => {
    expect(Math.abs(frequencia(processar(1.5, 200)) - 300)).toBeLessThan(15);
    expect(Math.abs(frequencia(processar(0.5, 400)) - 200)).toBeLessThan(15);
  });

  it('não estoura o volume nem gera NaN', () => {
    const s = processar(semitons(-9), 150);
    expect(s.every(Number.isFinite)).toBe(true);
    expect(Math.max(...s.map(Math.abs))).toBeLessThanOrEqual(1.01);
  });

  it('para de rodar quando recebe "parar"', () => {
    const p = new Tom({ processorOptions: { razao: 2 } });
    expect(p.process([[new Float32Array(128)]], [[new Float32Array(128)]])).toBe(true);
    p.port.onmessage({ data: 'parar' });
    expect(p.process([[new Float32Array(128)]], [[new Float32Array(128)]])).toBe(false);
  });
});

// ---------- lista e auxiliares ----------

describe('lista de efeitos', () => {
  it('valida ids e marca os que mudam o tom', () => {
    expect(efeitoValido('robo')).toBe('robo');
    expect(efeitoValido('xyz')).toBe('nenhum');
    expect(EFEITOS.filter((e) => usaTom(e.id)).map((e) => e.id)).toEqual(['grave', 'esquilo', 'demonio']);
  });

  it('sem AudioWorklet, só os efeitos que mudam o tom ficam indisponíveis', () => {
    expect(suportaEfeito('eco')).toBe(true);
    expect(suportaEfeito('grave')).toBe(false); // Node não tem AudioWorkletNode
  });

  it('a curva de distorção é limitada e simétrica', () => {
    const c = curvaDistorcao(25, 101);
    expect(c[0]).toBeCloseTo(-1);
    expect(c[100]).toBeCloseTo(1);
    expect(c[50]).toBeCloseTo(0);
  });
});

// ---------- cadeia ----------

/** Contexto de áudio falso: cada nó registra as ligações. */
function ctxFalso() {
  const nos = [];
  const no = (tipo, extra = {}) => {
    const n = {
      tipo,
      saidas: new Set(),
      connect: vi.fn((alvo) => (n.saidas.add(alvo), alvo)),
      disconnect: vi.fn((alvo) => (alvo ? n.saidas.delete(alvo) : n.saidas.clear())),
      ...extra,
    };
    nos.push(n);
    return n;
  };
  const param = () => ({ value: 0, setTargetAtTime: vi.fn() });
  const ctx = {
    nos,
    sampleRate: TAXA,
    currentTime: 0,
    createMediaStreamSource: () => no('fonte'),
    createMediaStreamDestination: () => no('destino', { stream: { getTracks: () => [{ stop: vi.fn() }] } }),
    createGain: () => no('ganho', { gain: param() }),
    createDynamicsCompressor: () =>
      no('limitador', { threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }),
    createBiquadFilter: () => no('filtro', { frequency: param(), Q: param(), gain: param() }),
    createDelay: () => no('atraso', { delayTime: param() }),
    createWaveShaper: () => no('distorcao'),
    createConvolver: () => no('convolucao'),
    createOscillator: () => no('oscilador', { frequency: param(), start: vi.fn(), stop: vi.fn() }),
    createBuffer: (canais, n) => ({ getChannelData: () => new Float32Array(n) }),
  };
  return ctx;
}

afterEach(() => vi.unstubAllGlobals());

describe('cadeia de efeito', () => {
  it('liga fonte -> volume -> efeito -> limitador -> destino, e trocar mantém o stream de saída', async () => {
    const ctx = ctxFalso();
    const cadeia = await criarCadeiaEfeito(ctx, {}, 'robo');
    const origem = ctx.nos.find((n) => n.tipo === 'fonte');
    const fonte = [...origem.saidas][0]; // o volume do microfone
    const limite = ctx.nos.find((n) => n.tipo === 'limitador');
    const destino = ctx.nos.find((n) => n.tipo === 'destino');
    expect(fonte.tipo).toBe('ganho');
    expect(limite.saidas.has(destino)).toBe(true);
    const osc = ctx.nos.find((n) => n.tipo === 'oscilador');
    expect(cadeia.efeito).toBe('robo');
    expect(fonte.saidas.size).toBe(1);
    expect(osc.start).toHaveBeenCalled();
    const stream = cadeia.stream;

    await cadeia.trocar('eco');
    expect(cadeia.stream).toBe(stream);
    expect(cadeia.efeito).toBe('eco');
    expect(fonte.saidas.size).toBe(1); // só o efeito novo
    expect(osc.stop).toHaveBeenCalled(); // o do robô foi desmontado
    expect(ctx.nos.some((n) => n.tipo === 'atraso' && n.saidas.size)).toBe(true);
    expect([...ctx.nos].filter((n) => n.saidas.has(limite)).length).toBeGreaterThan(0);

    cadeia.destruir();
    expect(origem.saidas.size).toBe(0);
    expect(fonte.saidas.size).toBe(0);
  });

  it('volume do microfone: começa no pedido, muda na hora e fica dentro dos limites', async () => {
    const ctx = ctxFalso();
    const cadeia = await criarCadeiaEfeito(ctx, {}, 'nenhum', { ganho: 2.5 });
    const fonte = [...ctx.nos.find((n) => n.tipo === 'fonte').saidas][0];
    expect(fonte.gain.value).toBe(2.5);
    cadeia.definirGanho(10);
    expect(fonte.gain.setTargetAtTime).toHaveBeenLastCalledWith(GANHO_MIC_MAX, 0, expect.any(Number));
    expect(ganhoMicValido(0)).toBe(GANHO_MIC_MIN);
    expect(ganhoMicValido('x')).toBe(1);
  });

  it('todos os efeitos sem tom montam sem erro', async () => {
    for (const { id } of EFEITOS.filter((e) => !usaTom(e.id))) {
      const cadeia = await criarCadeiaEfeito(ctxFalso(), {}, id);
      expect(cadeia.efeito).toBe(id);
    }
  });

  it('efeito de tom sem AudioWorklet falha e mantém o anterior', async () => {
    const ctx = ctxFalso();
    const cadeia = await criarCadeiaEfeito(ctx, {}, 'radio', { urlTom: '/tom.js' });
    await expect(cadeia.trocar('esquilo')).rejects.toThrow(/AudioWorklet/);
    expect(cadeia.efeito).toBe('radio');
  });

  it('efeito de tom carrega o worklet uma vez por contexto', async () => {
    const criados = [];
    vi.stubGlobal('AudioWorkletNode', class {
      constructor(ctx, nome, opcoes) {
        Object.assign(this, { nome, opcoes, port: { postMessage: vi.fn() }, connect: vi.fn((a) => a), disconnect: vi.fn() });
        criados.push(this);
      }
    });
    const ctx = ctxFalso();
    ctx.audioWorklet = { addModule: vi.fn(async () => {}) };
    const cadeia = await criarCadeiaEfeito(ctx, {}, 'esquilo', { urlTom: '/tom.js' });
    await cadeia.trocar('grave');
    expect(ctx.audioWorklet.addModule).toHaveBeenCalledTimes(1);
    expect(ctx.audioWorklet.addModule).toHaveBeenCalledWith('/tom.js');
    expect(criados[0].nome).toBe('faladai-tom');
    expect(criados[0].opcoes.processorOptions.razao).toBeCloseTo(semitons(7));
    expect(criados[0].port.postMessage).toHaveBeenCalledWith('parar'); // o esquilo foi desmontado
    expect(criados[1].opcoes.processorOptions.razao).toBeCloseTo(semitons(-6));
  });
});
