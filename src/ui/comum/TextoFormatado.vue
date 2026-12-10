<script>
// Desenha o texto de uma mensagem já formatado (ver ../formatacao.js). Tudo vira elementos Vue:
// nenhum trecho do texto é tratado como HTML.
import { computed, h, ref } from 'vue';
import { formatar } from '../formatacao.js';

const Spoiler = {
  props: { filhos: Array, desenhar: Function },
  setup(props) {
    const aberto = ref(false);
    return () =>
      h(
        'span',
        {
          class: aberto.value ? 'rounded bg-fundo-4/60 px-0.5' : 'cursor-pointer rounded bg-fundo-0 px-0.5 text-transparent select-none [&_*]:invisible',
          title: aberto.value ? undefined : 'Spoiler: clique para ver',
          onClick: (ev) => {
            if (aberto.value) return;
            ev.stopPropagation();
            aberto.value = true;
          },
        },
        props.desenhar(props.filhos),
      );
  },
};

export default {
  name: 'TextoFormatado',
  props: {
    texto: { type: String, default: '' },
    nomeDe: { type: Function, required: true }, // pub -> apelido
    eu: { type: String, default: null }, // para destacar menções a mim
  },
  setup(props) {
    const nos = computed(() => formatar(props.texto));

    function desenhar(lista) {
      return lista.map((n) => {
        switch (n.t) {
          case 'texto':
            return n.v;
          case 'negrito':
            return h('strong', { class: 'font-bold' }, desenhar(n.filhos));
          case 'italico':
            return h('em', desenhar(n.filhos));
          case 'riscado':
            return h('s', desenhar(n.filhos));
          case 'spoiler':
            return h(Spoiler, { filhos: n.filhos, desenhar });
          case 'codigo':
            return h('code', { class: 'rounded-md bg-fundo-0 px-1 py-px font-mono text-[0.85em]' }, n.v);
          case 'bloco':
            return h('pre', { class: 'my-1 overflow-x-auto rounded-lg border border-borda bg-fundo-0 p-2 font-mono text-[13px] whitespace-pre' }, n.v);
          case 'link':
            // rel=noopener: a página aberta não controla a nossa; nofollow/noreferrer: não vaza de onde veio.
            return h('a', { href: n.url, target: '_blank', rel: 'noopener noreferrer nofollow', class: 'text-link hover:underline break-all' }, n.url);
          case 'mencao':
            return h(
              'span',
              {
                class:
                  n.pub === props.eu
                    ? 'rounded-md bg-alerta/25 px-1 font-semibold text-alerta'
                    : 'rounded-md bg-destaque/25 px-1 font-semibold text-destaque-claro',
                title: n.pub,
              },
              `@${props.nomeDe(n.pub)}`,
            );
          default:
            return null;
        }
      });
    }

    return () => h('span', desenhar(nos.value));
  },
};
</script>
