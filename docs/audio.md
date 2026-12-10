# Áudio

Canais de voz (`tipo: 'voz'`) dentro de cada grupo. Cada participante envia o microfone direto para os demais
(malha P2P, `sendMedia` do peerlink). Código principal: `src/app/voz.js`.

## Presença na voz

- Quem está em cada canal é **presença efêmera** da sala (não vai para o log do grupo).
- A presença também anuncia se a pessoa está com câmera ou tela ligada (ver [video.md](video.md)).

## Codec (Opus)

`src/net/opus.js` ajusta o SDP de cada conexão para receber áudio com:

- **DTX**: silêncio quase não gasta banda;
- **FEC**: correção de perda de pacotes;
- **mono** e até **32 kbps**.

O microfone sai com prioridade alta (`setParameters`): quando falta banda, o vídeo cai antes da voz.

## Supressão de ruído

Botão **Ruído** no painel de voz (ligado por padrão no desktop). O microfone passa por um filtro de IA
(WebAssembly num AudioWorklet) e a supressão nativa do navegador é desligada — `src/app/supressor.js`.

| Motor | Biblioteca | Observação |
| --- | --- | --- |
| RNNoise (padrão) | `@sapphi-red/web-noise-suppressor` | Leve, ~115 KB gzip |
| DeepFilterNet3 | `denoise-voice-clarity` | Melhor em ruídos variáveis; ~10 MB gzip e mais CPU |

Se o motor escolhido não roda, cai para o RNNoise; se nenhum roda, usa a supressão do navegador.
Cada `.wasm` só é baixado na primeira vez e fica no cache do PWA.

## Efeitos de voz

Botão **Voz** no painel de voz (menu com os efeitos) e bloco **Efeito de voz** em Configurações → Voz e vídeo.
A escolha fica salva entre chamadas (`efeitoVoz` na config) — `src/app/efeitos.js`.

```
microfone (eco/ganho do navegador) → supressor de ruído → medidor de volume → VOLUME → EFEITO → LIMITADOR → envio (Opus) → peers
```

- O efeito vem **depois** do supressor (a IA trataria a voz alterada como ruído) e o medidor lê o áudio
  **antes** dele (eco e reverberação não seguram a detecção de voz aberta).
- **Volume do microfone** (Configurações → Voz e vídeo → Dispositivos; `ganhoMic`, 50–400%): ganho de software
  na entrada da cadeia, com um limitador (compressor rápido, −3 dBFS) na saída para o reforço não distorcer.
  O medidor (detecção de voz e sensibilidade) lê o áudio antes do volume.
- Sem efeito e com volume em 100%, a cadeia nem é montada. Depois de montada, trocar de efeito não muda o stream enviado: a troca é
  instantânea e não reabre o microfone.
- Quem ouve recebe só o áudio modificado: nada vai para o log ou para a presença.

| Efeito | Como é feito |
| --- | --- |
| Robô | Modulação em anel (40 Hz) + pente metálico curto |
| Grave / Esquilo | Tom −6 / +7 semitons (AudioWorklet `src/app/tom.worklet.js`) |
| Rádio | Só a faixa 600–2800 Hz, com saturação |
| Eco | Repetição a cada 300 ms, cada vez mais baixa e abafada |
| Caverna | Reverberação de 2,5 s (resposta ao impulso gerada em código) |
| Demônio | Tom −9 semitons + distorção + reverberação |

Os efeitos de tom precisam de AudioWorklet e acrescentam ~20 ms de atraso; os demais usam só nós nativos.
Se um efeito não puder rodar ao entrar na chamada, a voz sai normal e o botão mostra um alerta.

**Ouvir minha voz** (nas configurações) toca nos alto-falantes o que os outros ouvem. Na chamada usa o microfone
dela; fora, abre um microfone só para a prévia (sem a supressão por IA). Use fone.

## Efeitos sonoros (soundboard)

Botão **Sons** no painel de voz: grade com os sons do grupo, "Adicionar som" (arquivo ou gravação do microfone)
e volume dos sons. Código: `src/app/sons.js` (preparo e gravação), `src/app/voz.js` (reprodução) e `src/app/app.js`.

- **Cadastro**: qualquer membro. O arquivo vai como anexo (pelo hash) e o log guarda `som.add` com nome, emoji,
  formato, tamanho e duração. Até 50 sons por grupo, 5 s e 300 KB cada. Ao cadastrar, a pessoa escolhe o trecho
  (até 5 s) arrastando alças sobre a forma de onda e ouve só o trecho antes de salvar. Se o trecho for o arquivo
  inteiro e couber nos limites, o original é guardado; senão, vira um WAV mono 22 kHz só com o trecho (com
  entrada e saída suaves de 5 ms para não estalar). Quem cadastrou ou um admin apaga (`som.remover`).
- **Tocar**: quem clica toca na hora e manda `{ t: 'som', canal, hash }` só para quem está no canal (fora do log).
  Cada um toca a própria cópia do arquivo: qualidade total, sem passar pelo Opus nem pelo apertar para falar.
  Os sons do grupo são baixados ao entrar no canal; um som que demorar mais de 1 s para ficar pronto não toca.
- **Regras conferidas por quem ouve**: corte em 5 s, no máximo 1 som a cada 1,5 s por pessoa e 3 ao mesmo tempo,
  volume normalizado na hora de tocar (ninguém impõe um som estourado). Não tocam sons de quem foi silenciado
  (por um admin ou por mim), nem com "ensurdecer".
- **Controles**: o dono liga/desliga no grupo (`grupo.sons`, coluna de membros); cada um ajusta o volume dos sons,
  desliga os sons dos outros (Configurações → Voz e vídeo) ou usa **Silenciar efeitos para mim** no menu de
  uma pessoa (clique no nome dela no canal de voz).

## Avisos de entrada e saída

Duas notas curtas geradas na hora (`tocarAviso` em `src/app/voz.js`): subindo quando alguém entra, descendo
quando sai. Tocam para quem já está no canal e também para quem entra ou sai, pela saída dos efeitos
sonoros (mesmo volume e alto-falante). Ao trocar de canal, toca só o aviso de entrada no novo.

- A comparação é pela chave pública, não pelo peerId: a mesma pessoa em dois aparelhos conta uma vez só.
- Quem some e volta em menos de 3 s (reconexão rápida) não gera aviso. Uma queda mais longa gera a saída
  e, na volta, a entrada.
- Várias entradas ou saídas juntas viram um aviso só. Ensurdecido, não toca.
- Liga e desliga em Configurações → Voz e vídeo → "Sons de entrada e saída" (`avisosVoz`).

## Controles do usuário

- **Modo de entrada**: detecção de voz ou **apertar para falar** (tecla configurável; no celular, botão
  "Segure para falar") — `src/ui/teclasVoz.js`, `src/ui/config/ModoMic.vue`.
- **Sensibilidade**: limiar em dB com medidor ao vivo — `src/ui/config/SensibilidadeMic.vue`.
- **Volume por pessoa** (0–200%) e **silenciar para mim**: salvos só no aparelho. Acima de 100% o áudio passa
  por um `GainNode`.
- **Dispositivos**: escolha de microfone e alto-falante nas configurações de voz.

## Moderação

- **Silenciar** (`voz.silenciar`, no log): vale até ser desfeito; ninguém toca o áudio da pessoa e o app dela
  para de transmitir.
- **Tirar do canal** (`voz-expulsar`, fora do log): a pessoa sai, mas pode voltar.

## Limitações

- O navegador só libera o microfone em contexto seguro (HTTPS ou `localhost`).
- Apertar para falar pelo teclado só funciona com a aba em foco.
- Volume acima de 100% pode escapar do cancelamento de eco em alguns navegadores (use fone).
