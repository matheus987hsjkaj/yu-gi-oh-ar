# Experimento 12 — Lente, desempenho e ângulos laterais (v0.5)

> 2026-11-27 · A partir do teste da v0.4 no Poco X6 Pro (Brave)

## Observado no celular (v0.4)
- O navegador expõe **só a câmera principal** ("camera 0, facing back"); zoom de 1x a 2x → **não há 0.6x pelo navegador** neste aparelho.
- A opção "Lente: grande-angular (0.6x)" ficou marcada → perspectiva calculada com lente errada → **monstro fora da carta**.
- Botões cobrindo metade da tela; leitura de ~250 ms/quadro (~3,6/s); ao olhar de lado o rastreamento se perdia.

## Mudanças
| Item | Antes | Depois | Teste |
|---|---|---|---|
| Lente | escolha manual (podia ficar errada) | lente principal fixa (68°); opção 0.6x só aparece se o aparelho oferece zoom < 1x ou outra câmera | — |
| Medição automática da lente (Zhang, 1 imagem) | — | **descartada**: 75°, 96° e 105° em 3 fotos da mesma câmera (2 fileiras de zonas dão base pequena demais) | 3 fotos reais |
| Rastreamento | ORB 1200 pontos a 640 px | ORB 700 pontos a 480 px | fotos reais: 29–47 ms (antes 65), mesma precisão (mediana 1,4–6 px) |
| Ângulos laterais | só o quadro do cadastro | + até 6 **quadros-chave** memorizados quando o ângulo muda | volta ao redor da mesa: sem chaves perde aos 51°; com chaves **até 60° com ~2 px** |
| Tela | 3–4 linhas de botões | 1 linha + menu recolhível (fecha sozinho após o cadastro) | — |
| Aviso "perdi o tapete" | era sobrescrito pela linha de status | permanece visível | — |

Regressão (vídeo balançando): eventos corretos, 0 falsos; leitura 42–47 ms/quadro no Chromium do servidor.

## Limitações
- A comparação de ocupação usa o quadro do cadastro: de ângulos muito diferentes, reflexo/brilho mudam e podem gerar leituras erradas (o filtro de "mudança geral" ajuda, não resolve).
- 0.6x indisponível pelo navegador neste aparelho → fica para o app Android (Fase 4).
