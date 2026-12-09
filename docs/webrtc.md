# WebRTC

Toda a comunicação é **P2P via WebRTC**, usando a biblioteca [peerlink](https://github.com/kalmonv/peerlink).
Não há servidor de aplicação: cada grupo é uma sala em **malha completa** (todos conectados a todos).

## Descoberta de peers

- **Trackers WebSocket** (protocolo WebTorrent) apresentam os peers da mesma sala. O app usa trackers públicos
  e aceita trackers extras nas configurações.
- A sala é identificada pelo convite; o segredo autentica quem pode entrar.

## Conectividade (ICE)

`src/net/ice.js` e `src/net/rede.js`:

- **STUN** descobre o IP público (suficiente na maioria das redes domésticas).
- **TURN** retransmite o tráfego quando a conexão direta é impossível (4G, CGNAT, redes corporativas).
- Servidores STUN/TURN próprios podem ser adicionados e testados em **Configurações → Conexão**.
- **Diagnóstico** por peer: latência e se a conexão é direta ou via TURN.

## O que trafega na sala

| Canal | Uso |
| --- | --- |
| Mensagens de dados | Sincronização do log, prova de identidade, presença, "digitando…", status, aviso de efeito sonoro |
| `sendFile` | Anexos e fotos de perfil, pedidos a qualquer peer que os tenha |
| `sendMedia` | Áudio, câmera e tela (ver [audio.md](audio.md) e [video.md](video.md)) |

## Sincronização

Ao conectar, cada peer manda um resumo ("de cada autor tenho até o `seq` N") e recebe o que falta —
`src/core/sync.js`, `src/net/sala.js`. Ver [banco_dados.md](banco_dados.md).

## Servidor opcional do grupo

`server/` (com `package.json` próprio) sobe um **tracker WebSocket + TURN** em Node para o grupo não depender
de serviços públicos. Configuração por variáveis de ambiente (`server/.env.example`). O navegador exige `wss://`,
então use TLS direto ou atrás de um proxy.

## Nó sempre ligado

Um peer sem interface (`npm run no`, usa `@roamhq/wrtc`) que guarda e repassa histórico e anexos quando
ninguém mais está online. É um membro comum, que precisa ser aceito por um admin — `src/no/`.

## Limitações

- Só sincroniza com quem está online.
- Malha completa: pensado para grupos pequenos/médios.
- Algumas otimizações usam campos internos do peerlink (`_pc`, `sdpTransform`); se mudarem, o app segue com o
  comportamento padrão.
