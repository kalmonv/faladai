# Vídeo

Câmera e compartilhamento de tela funcionam **dentro de um canal de voz**. Código principal: `src/app/voz.js`;
interface em `src/ui/principal/Palco.vue` e `src/ui/comum/VideoStream.vue`.

## Como funciona

- Câmera e tela são sessões `sendMedia` separadas do áudio, identificadas por `meta.tipo` (`camera` | `tela`).
- A presença da sala anuncia o que cada participante tem ligado, para a interface montar o **palco**.

| Fonte | Resolução / taxa | Observação |
| --- | --- | --- |
| Câmera | 640×360, 24 fps | Dispositivo escolhido nas configurações |
| Tela | até 1920×1080, 15 a 60 fps conforme o modo | Inclui o som da aba ou do sistema quando o navegador permite (ver abaixo) |

### Som da tela sem as vozes da chamada

O som compartilhado não deve levar as vozes da chamada: cada um ouviria a própria voz de volta, atrasada.
`opcoesCapturaTela()` pede ao `getDisplayMedia`:

- `selfBrowserSurface: 'exclude'`: a aba do faladai não aparece no seletor;
- `audio.restrictOwnAudio: true`: tira da captura o que a própria página toca. Vale também para o som do
  sistema (tela inteira), nos navegadores que suportam;
- `echoCancellation`, `noiseSuppression` e `autoGainControl` desligados: é som de aba ou sistema, não voz;
- `systemAudio: 'include'`: oferece o som do sistema ao compartilhar a tela inteira.

O navegador ignora as opções que não conhece. Num navegador sem `restrictOwnAudio`, a tela inteira com som
ainda leva a chamada; compartilhar uma aba nunca leva.

## Modos da tela

Ao clicar em **Tela**, a pessoa escolhe o modo. Compartilhando, o mesmo menu troca o modo ou para.
A escolha fica salva (`modoTela`). Código: `src/net/video.js`.

| Modo | Para | contentHint | FPS | Teto de bitrate | Sob pressão |
| --- | --- | --- | --- | --- | --- |
| Nitidez | texto e código | `detail` | 15 | 2,5 Mbps | baixa o FPS, mantém a resolução |
| Fluidez (padrão) | jogos e vídeo | `motion` | 30 | 4 Mbps | baixa a resolução, mantém o FPS |
| Fluidez 60 fps | jogos rápidos | `motion` | 60 | 6 Mbps | baixa a resolução, mantém o FPS |

- **Captura**: até 1920×1080 em todos os modos, então uma tela 4K não gasta CPU à toa.
- **Envio**: H.264 vai primeiro na lista de codecs (`setCodecPreferences`), porque costuma ter codificação
  por hardware. Os demais continuam como alternativa. No sender, `maxBitrate`, `maxFramerate` e
  `degradationPreference` (sem este último se o navegador o recusar).
- **Trocar de modo compartilhando**: ajusta a captura (`applyConstraints`) e reenvia a tela a quem assiste, para
  as cópias novas saírem com o perfil novo. A imagem pisca por um instante.
- **Custo**: cada espectador recebe uma codificação própria. Com 3 pessoas assistindo em Fluidez, o upload passa
  de ~12 Mbps; em 60 fps, ~18 Mbps.

## Prioridade de banda

O áudio sai com prioridade alta: quando a banda aperta, o vídeo perde qualidade antes da voz
(ver [audio.md](audio.md)).

## Palco

- Mostra os quadros de câmera e tela dos participantes.
- Botão direito no quadro de alguém abre volume e silenciar para mim.

## Limitações

- Malha completa: cada vídeo é enviado uma vez para cada participante. Na prática, pense em **~4 pessoas com
  câmera** ao mesmo tempo.
- Compartilhamento de tela depende do suporte do navegador (no celular costuma não estar disponível).
