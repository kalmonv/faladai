# Vídeo

Câmera e compartilhamento de tela funcionam **dentro de um canal de voz**. Código principal: `src/app/voz.js`;
interface em `src/ui/principal/Palco.vue` e `src/ui/comum/VideoStream.vue`.

## Como funciona

- Câmera e tela são sessões `sendMedia` separadas do áudio, identificadas por `meta.tipo` (`camera` | `tela`).
- A presença da sala anuncia o que cada participante tem ligado, para a interface montar o **palco**.

| Fonte | Resolução / taxa | Observação |
| --- | --- | --- |
| Câmera | 640×360, 24 fps | Dispositivo escolhido nas configurações |
| Tela | até 15 fps | Inclui o som da aba quando o navegador permite |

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
