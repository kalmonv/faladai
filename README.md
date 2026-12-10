# faladai

Chat no estilo Discord, 100% P2P (WebRTC via [peerlink](https://github.com/kalmonv/peerlink)), sem servidor e sem conta.
Interface em Vue 3 + Tailwind CSS v4.

Documentação por tema em [`docs/`](docs/): [áudio](docs/audio.md), [vídeo](docs/video.md),
[banco de dados](docs/banco_dados.md), [segurança](docs/segurança.md) e [WebRTC](docs/webrtc.md).

## Rodar

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # testes do núcleo, do app (rede simulada em memória) e fumaça da interface; use npm test, não npx vitest (ver scripts/vitest.mjs)
npm run build    # PWA em dist/
```

### Publicar no GitHub Pages

O workflow `.github/workflows/deploy.yml` roda testes + build e publica `dist/` a cada push na `main`.
Uma vez só: em **Settings → Pages → Source**, escolha **GitHub Actions**.
O site fica em `https://<usuario>.github.io/<repositorio>/` (o workflow ajusta o `base` do Vite pelo nome do repositório).

### Testar duas pessoas no mesmo navegador

Cada `?perfil=` tem identidade e banco próprios:

1. Abra `http://localhost:5173/?perfil=ana`, escolha um apelido na tela de início, crie um grupo e clique em **Copiar convite**.
2. Abra `http://localhost:5173/?perfil=bia` em outra aba, clique em **Iniciar**, depois em **⇲** e cole o convite.
3. Na aba da Ana, aceite o pedido da Bia em **PEDIDOS** (coluna de membros).

## Como funciona

- **Identidade**: par de chaves Ed25519 gerado no aparelho (`src/core/identidade.js`). A chave pública é o usuário.
  Ela só é criada no **Iniciar** da tela de início (`src/ui/inicio/TelaInicio.vue`, mostrada no primeiro acesso), que também
  permite começar restaurando um backup. Um link `#convite=` aberto no primeiro acesso é seguido depois do Iniciar.
- **Banco = log de ações**: cada grupo é uma lista de entradas assinadas e imutáveis
  (`grupo.criar`, `canal.criar`, `msg.criar`, `msg.editar`, `msg.apagar`, `perfil.definir`...) — `src/core/entrada.js`.
- **Estado**: reconstruído reaplicando o log em ordem (relógio lógico híbrido) e validando permissões — `src/core/estado.js`.
- **Sync**: ao conectar, cada peer manda um resumo ("de cada autor tenho até o seq N") e recebe o que falta — `src/core/sync.js`, `src/net/sala.js`.
- **Convite**: `<id do grupo>.<segredo>`. O id do grupo é o hash da entrada de criação; o segredo autentica a sala no peerlink.
- **Prova de identidade na conexão**: o peerlink só garante que o outro lado tem o convite. Logo depois, cada
  peer manda um desafio e o outro o assina com a chave Ed25519, junto com as fingerprints DTLS daquela conexão
  (`src/net/sala.js`). Assim cada conexão sabe *qual membro* está do outro lado, e ninguém repassa a prova de outro.
- **Aprovação de membros** (padrão em grupos novos; o dono liga/desliga na coluna de membros): quem entra pelo
  convite publica `membro.pedir` e fica **pendente**, recebendo só a criação do grupo, os cargos e o que é sobre
  ele (`src/core/acesso.js`). Um admin publica `membro.aceitar` e o histórico chega. `membro.banir` derruba a
  conexão e descarta tudo o que o banido publicar depois. O banimento guarda até que `seq` do banido o admin tinha
  visto, então nem mensagens com data falsa passam. O dono nomeia admins (`membro.cargo`). As regras ficam em
  `src/core/estado.js`; o status de cada pessoa sai do log, como o resto.
- **Persistência**: IndexedDB (Dexie) — `src/db/banco.js`.
- **Desempenho com histórico grande**: entradas novas são aplicadas sobre o estado atual (`avancarEstado` em
  `src/core/estado.js`); o log só é reprocessado quando chega entrada de membros ou fora de ordem. Grupos com 500+
  entradas guardam uma *fotografia* do estado (tabela `fotos`) e abrem aplicando só o que veio depois dela
  (`restoDaFotografia`; `VERSAO_ESTADO` invalida fotografias antigas quando as regras mudam). A lista de mensagens
  desenha só as últimas 80 e carrega mais ao rolar para cima.
- **Senha do aparelho** (Configurações → Perfil): a chave privada passa a ficar só cifrada no banco
  (PBKDF2 + AES-GCM, `src/core/cofre.js`) e o app pede a senha ao abrir. As conversas guardadas não são cifradas.
- **Revogar convite** (botão ↻ ao lado de "Copiar convite", admins): publica `grupo.convite` com um segredo novo.
  Só membros aceitos recebem essa entrada e trocam de sala sozinhos. O segredo antigo continua aberto por 30 dias,
  mas só para quem já era membro (`soMembros` em `src/net/sala.js`): quem estava offline na troca recebe o novo
  por ali. Depois de banir alguém, o app oferece revogar.
- **Interface** (`src/ui/`, Vue 3 + Tailwind): o `App` (`src/app/app.js`) não vira objeto reativo. Ele avisa
  `mudou`, e um contador reativo faz os componentes recalcularem o que leem dele (`src/ui/contexto.js`, `doApp`).
  Cores e peças comuns do tema ficam em `src/ui/estilo.css` (`@theme`). Pastas: `inicio/` (primeiro acesso),
  `principal/` (as 4 colunas, mensagens, voz), `config/` (configurações) e `comum/` (avatar, diálogo, emoji...).
  `test/ui.test.js` renderiza as telas sem navegador, para pegar erros de template.
  Responsiva: 4 colunas a partir de 1024px; abaixo disso os membros viram gaveta, e abaixo de 768px grupos e
  canais também (botões ☰/👥 no cabeçalho ou deslizar o dedo). Em tela de toque, tocar numa mensagem mostra
  as ações, Enter quebra a linha e há botão de enviar (variante `toque:` em `src/ui/estilo.css`).
- **Anexos**: a mensagem leva só `{ hash, nome, tamanho, mime }`; o conteúdo fica no IndexedDB e é pedido a
  qualquer peer online que o tenha (`sendFile`), conferido pelo SHA-256 enquanto chega. Até 10 arquivos de 1 GB por mensagem;
  imagens/áudio/vídeo até 25 MB baixam sozinhos. O download é gravado em disco (OPFS) e retoma com outro peer
  se a conexão cair; nada passa inteiro pela memória. Ver [docs/banco_dados.md](docs/banco_dados.md#anexos).
- **Voz**: canais `tipo: 'voz'`. Quem está em cada canal é presença efêmera da sala (fora do log); cada participante
  envia o microfone para os demais (`sendMedia`) — `src/app/voz.js`.
  - *Opus* (`src/net/opus.js`): cada lado ajusta o próprio SDP para receber com DTX (silêncio quase não gasta
    banda), FEC, mono e até 32 kbps; o microfone sai com prioridade alta (`setParameters`), então quando falta
    banda o vídeo cai antes da voz. Usa campos internos do peerlink (`peer.peer.sdpTransform`, `._pc`): se
    mudarem, a chamada segue com o padrão do navegador.
  - *Volume por pessoa* (0–200%) e *silenciar para mim*: clique no nome da pessoa no canal de voz (ou botão
    direito no quadro dela no palco). Fica só no aparelho, pela chave pública. Até 100% usa o volume do `<audio>`;
    acima disso o áudio passa por um `GainNode`.
  - *Apertar para falar* (tecla configurável; no celular, botão "Segure para falar" no painel de voz) e
    *sensibilidade* manual (limiar em dB com medidor ao vivo). As duas cortam só as cópias enviadas: o microfone
    local continua medindo — `src/ui/teclasVoz.js`, `src/ui/config/ModoMic.vue`, `SensibilidadeMic.vue`.
  - *Moderação*: admins silenciam alguém na voz (`voz.silenciar`, no log: vale até ser desfeito; o áudio dele
    deixa de tocar para todos e o app dele não transmite) e tiram alguém do canal (`{ t: 'voz-expulsar' }`, fora
    do log: o alvo sai e os outros apagam a presença dele, mas ele pode voltar).
- **Vídeo e tela**: dentro de um canal de voz, câmera (640×360, 24 fps) e tela (até 15 fps, com som da aba quando
  o navegador permite) viram sessões `sendMedia` separadas, com `meta.tipo` = `camera` | `tela`. A presença anuncia
  o que cada um tem ligado. Em malha, cada vídeo é enviado uma vez por participante: pense em ~4 pessoas com câmera.

- **Supressão de ruído**: botão **✨ Ruído** no painel de voz. Ligado (padrão no desktop), o microfone passa por um
  filtro de IA (WebAssembly num AudioWorklet) e a supressão nativa é desligada. Dois motores, escolhidos nas
  configurações de voz:
  - **RNNoise** (padrão, via `@sapphi-red/web-noise-suppressor`): leve, `.wasm` de ~115 KB gzip;
  - **DeepFilterNet3** (via `denoise-voice-clarity`): remove melhor ruídos variáveis, mas o `.wasm` (com o modelo)
    tem ~18 MB (~10 MB gzip) e usa bem mais CPU. Também aplica EQ e controle de ganho, então o do navegador é desligado.

  Se o DeepFilterNet não puder rodar, cai para o RNNoise; se nenhum puder, usa a supressão do navegador. Cada `.wasm`
  só é baixado na primeira vez que o motor é usado e fica no cache do PWA — `src/app/supressor.js`.

- **Efeitos de voz**: botão **Voz** no painel de voz — Robô, Grave, Esquilo, Rádio, Eco, Caverna e Demônio,
  aplicados depois da supressão de ruído e salvos entre chamadas; "Ouvir minha voz" nas configurações para testar
  (`src/app/efeitos.js`, tom em `src/app/tom.worklet.js`; detalhes em [docs/audio.md](docs/audio.md)).

- **Efeitos sonoros (soundboard)**: botão **Sons** no painel de voz. Qualquer membro cadastra sons de até 5 s
  (arquivo ou gravação); o arquivo vai como anexo e o log guarda `som.add`. Tocar manda só um aviso
  (`{ t: 'som' }`) a quem está no canal, e cada um toca a própria cópia — com os limites conferidos por quem
  ouve. O dono liga/desliga no grupo; cada um pode silenciar os efeitos de uma pessoa só para si.

- **Conversa**:
  - *Não lidas*: guardadas só no aparelho (`lidas` na config: o hlc da última mensagem lida por canal).
    Bolinha no grupo e no canal, número vermelho para menções, linha "NOVAS" ao abrir o canal, contador no título
    da aba e no ícone do app instalado. Mensagens de antes de entrar no grupo contam como lidas.
  - *Menções*: no texto vão como `<@chave pública>` (o apelido muda e não é único) e aparecem como `@apelido`;
    o compositor sugere membros ao digitar `@`. Menção ou resposta a uma mensagem sua destacam a mensagem —
    `src/core/mencoes.js`.
  - *Formatação*: `**negrito**`, `*itálico*`, `~~riscado~~`, `||spoiler||`, `` `código` ``, blocos ```` ``` ````
    e links. O texto vira uma árvore de nós desenhada pelo Vue, nunca HTML — `src/ui/formatacao.js`.
  - *Notificações* (`src/ui/notificacoes.js`): som e notificação do sistema para mensagens de canais que você não
    está vendo; todas, só menções ou nenhuma; grupos silenciados (🔔 ao lado do nome do grupo). Só com o app
    aberto (mesmo minimizado): sem servidor não há push.
  - *Status* (clique no seu nome no rodapé): disponível, ausente ou não perturbe (sem notificações). Vai na
    presença da sala, fora do log, como o "digitando…" (`{ t: 'status' }`, `{ t: 'digitando' }` em `src/net/sala.js`).
  - *Foto de perfil*: recortada e reduzida para 128×128 no aparelho; vai em `perfil.definir` só como hash e é
    baixada como um anexo. Só WebP/PNG/JPEG até 256 KB.
  - *Canais*: o dono renomeia, reordena (`canal.ordenar`) e apaga canais pelos botões ao passar o mouse.
  - *Fixar* (admins, `msg.fixar`/`msg.desfixar`) com o painel 📌 do canal, e *busca* 🔍 em todos os canais do
    grupo, feita no aparelho (o histórico inteiro já está aqui).

- **Configurações** (⚙ no rodapé) — `src/ui/config/`, salvas por perfil no IndexedDB (`src/app/config.js`):
  - *Perfil e identidade*: foto, apelido, chave pública, proteção dos dados (`navigator.storage.persist()`).
  - *Notificações*: quando avisar, som, notificações do sistema e grupos silenciados.
  - *Backup*: **backup completo** em arquivo `.faladai` (identidade, log inteiro dos grupos escolhidos e,
    opcionalmente, os anexos; formato binário cifrado por partes com PBKDF2 + AES-GCM, `src/core/backupCompleto.js`),
    **código da identidade** (texto curto só com a chave e os convites) e **restauração** dos dois. Importar só
    acrescenta: entradas passam pela mesma validação da sincronização e anexos são conferidos pelo hash.
    Ao trocar de identidade, cada grupo só aceita novas mensagens depois que um membro aceito mandar o resumo
    (para não repetir `seq`); sem ninguém online, há um "Liberar mesmo assim".
  - *Voz e vídeo*: RNNoise, microfone/alto-falante/câmera, modo de entrada (detecção de voz ou apertar para
    falar) e sensibilidade do microfone com medidor.
  - *Conexão*: trackers extras (somados aos padrão), servidores STUN/TURN com teste, "esconder meu IP"
    (só TURN) e diagnóstico por peer (latência, conexão direta ou via TURN).
  - *Armazenamento*: espaço usado, limpar anexos baixados (nunca os enviados), download automático.

### Nó sempre ligado (opcional)

Um peer sem interface que o próprio grupo roda num PC velho, Raspberry Pi (64 bits) ou VPS, só para guardar e
repassar o histórico e os anexos quando mais ninguém está online. Não é um servidor central: é um membro como
outro qualquer (com identidade própria, marcado com 🖥 NÓ na lista), que precisa ser aceito por um admin e só vê o
que um membro vê. Precisa de Node 20+ e do `@roamhq/wrtc` (WebRTC para Node, instalado pelo `npm install`; há
binários para Linux x64/arm64, macOS e Windows x64, mas não Windows ARM64).

```bash
npm install
npm run no -- entrar "<link ou código do convite>"   # depois aceite o nó em PEDIDOS, no app
npm run no                                            # nas próximas vezes (ex.: num serviço do systemd)
npm run no -- --dados /var/lib/faladai --limite-anexo-mb 50
```

O banco do App roda sobre o `fake-indexeddb` e cada gravação é espelhada num diário em disco
(`<dados>/banco.jsonl` + `<dados>/arquivos/`) — `src/no/persistencia.js`. O nó baixa anexos (até o limite) e
fotos de perfil — `src/no/no.js`; a linha de comando fica em `src/no/cli.js`.

### Voz em outros aparelhos

O navegador só libera o microfone em contexto seguro: `localhost` funciona, mas para testar de outro aparelho
da rede é preciso HTTPS (ex.: `npm run build` + hospedar em HTTPS, ou um túnel). No mesmo computador, use fone para evitar eco.

## Limitações conhecidas

- Só sincroniza com quem está online; sem ninguém do grupo online (nem um nó sempre ligado), quem entra fica aguardando.
- Malha completa: pensado para grupos pequenos/médios.
- Com aprovação ligada, o pedido só é aceito quando um admin está online (o pedido fica guardado no log até lá).
- Quem foi banido continua com o que já tinha baixado. Até alguém revogar o convite, ele ainda tem o segredo: não
  conversa com ninguém, mas vê no tracker os IPs de quem está na sala.
- Depois de revogar o convite, um membro que ainda não atualizou (offline na troca) pode receber o pedido de quem
  só tem o link antigo e repassá-lo; o pedido continua precisando ser aceito por um admin.
- Mesma identidade em dois aparelhos ao mesmo tempo pode repetir a numeração das entradas (use um aparelho por vez).
- A prova de identidade lê as fingerprints DTLS de um campo interno do peerlink (`_pc`); se ele mudar, a prova
  continua valendo, mas deixa de ser amarrada à conexão.
- "Apertar para falar" pelo teclado só funciona com a aba do faladai em foco (o navegador não entrega teclas de
  outras janelas).
- Volume acima de 100% passa pelo WebAudio; em alguns navegadores o cancelamento de eco pode não cobrir esse
  áudio (use fone). No iPhone, o volume abaixo de 100% pode ser ignorado (o Safari não deixa mudar `audio.volume`).
- Silenciar e tirar da voz são respeitados por apps honestos: um app modificado pode continuar enviando áudio,
  mas os outros não o tocam (silenciado) ou o tiram da lista (tirado da voz, até ele se anunciar de novo).
- O nó sempre ligado guarda o banco inteiro na memória (o `fake-indexeddb` não grava em disco); só os anexos ficam
  no disco. Para grupos muito grandes, isso pesa num Raspberry.
