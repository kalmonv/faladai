# faladai

Chat no estilo Discord, 100% P2P (WebRTC via [peerlink](https://github.com/kalmonv/peerlink)), sem servidor e sem conta.

## Rodar

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # testes do núcleo e do app (rede simulada em memória); use npm test, não npx vitest (ver scripts/vitest.mjs)
npm run build    # PWA em dist/
```

### Publicar no GitHub Pages

O workflow `.github/workflows/deploy.yml` roda testes + build e publica `dist/` a cada push na `main`.
Uma vez só: em **Settings → Pages → Source**, escolha **GitHub Actions**.
O site fica em `https://<usuario>.github.io/<repositorio>/` (o workflow ajusta o `base` do Vite pelo nome do repositório).

### Testar duas pessoas no mesmo navegador

Cada `?perfil=` tem identidade e banco próprios:

1. Abra `http://localhost:5173/?perfil=ana`, crie um grupo e clique em **Copiar convite**.
2. Abra `http://localhost:5173/?perfil=bia` em outra aba, clique em **⇲** e cole o convite.

## Como funciona

- **Identidade**: par de chaves Ed25519 gerado no aparelho (`src/core/identidade.js`). A chave pública é o usuário.
- **Banco = log de ações**: cada grupo é uma lista de entradas assinadas e imutáveis
  (`grupo.criar`, `canal.criar`, `msg.criar`, `msg.editar`, `msg.apagar`, `perfil.definir`...) — `src/core/entrada.js`.
- **Estado**: reconstruído reaplicando o log em ordem (relógio lógico híbrido) e validando permissões — `src/core/estado.js`.
- **Sync**: ao conectar, cada peer manda um resumo ("de cada autor tenho até o seq N") e recebe o que falta — `src/core/sync.js`, `src/net/sala.js`.
- **Convite**: `<id do grupo>.<segredo>`. O id do grupo é o hash da entrada de criação; o segredo autentica a sala no peerlink.
- **Persistência**: IndexedDB (Dexie) — `src/db/banco.js`.
- **Anexos**: a mensagem leva só `{ hash, nome, tamanho, mime }`; o conteúdo fica no IndexedDB e é pedido a
  qualquer peer online que o tenha (`sendFile`), conferido pelo SHA-256 antes de salvar. Até 10 arquivos de 100 MB por mensagem;
  imagens/áudio/vídeo até 25 MB baixam sozinhos.
- **Voz**: canais `tipo: 'voz'`. Quem está em cada canal é presença efêmera da sala (fora do log); cada participante
  envia o microfone para os demais (`sendMedia`) — `src/app/voz.js`.
- **Vídeo e tela**: dentro de um canal de voz, câmera (640×360, 24 fps) e tela (até 15 fps, com som da aba quando
  o navegador permite) viram sessões `sendMedia` separadas, com `meta.tipo` = `camera` | `tela`. A presença anuncia
  o que cada um tem ligado. Em malha, cada vídeo é enviado uma vez por participante: pense em ~4 pessoas com câmera.

- **Supressão de ruído**: botão **✨ Ruído** no painel de voz. Ligado (padrão no desktop), o microfone passa pelo
  RNNoise (IA, WebAssembly num AudioWorklet, via `@sapphi-red/web-noise-suppressor`) e a supressão nativa é desligada;
  desligado, ou se o RNNoise não puder rodar, usa a do navegador. O `.wasm` (~115 KB gzip) só é baixado na primeira
  vez que é usado — `src/app/supressor.js`.

- **Configurações** (⚙ no rodapé) — `src/ui/configuracoes.js`, salvas por perfil no IndexedDB (`src/app/config.js`):
  - *Perfil e identidade*: apelido, chave pública, **backup** (código com a chave privada e os grupos, cifrado com
    senha via PBKDF2 + AES-GCM) e **restauração**, proteção dos dados (`navigator.storage.persist()`).
    Ao restaurar, cada grupo só aceita novas mensagens depois de sincronizar com alguém, para não repetir `seq`.
  - *Voz e vídeo*: RNNoise, microfone/alto-falante/câmera, teste de microfone.
  - *Conexão*: trackers extras (somados aos padrão), servidores STUN/TURN com teste, "esconder meu IP"
    (só TURN) e diagnóstico por peer (latência, conexão direta ou via TURN).
  - *Armazenamento*: espaço usado, limpar anexos baixados (nunca os enviados), download automático.

### Voz em outros aparelhos

O navegador só libera o microfone em contexto seguro: `localhost` funciona, mas para testar de outro aparelho
da rede é preciso HTTPS (ex.: `npm run build` + hospedar em HTTPS, ou um túnel). No mesmo computador, use fone para evitar eco.

## Limitações conhecidas

- Só sincroniza com quem está online; sem ninguém do grupo online, quem entra fica aguardando.
- Malha completa: pensado para grupos pequenos/médios.
- A presença (online) é declarada pelo peer, não comprovada por assinatura.
- Estado é reconstruído inteiro a cada mudança (otimizar com snapshots quando o log crescer).
