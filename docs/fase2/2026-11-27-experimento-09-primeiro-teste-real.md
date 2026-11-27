# Experimento 09 — Primeiro teste com fotos reais do tapete (HERO), vazio e com cartas

> 2026-11-27 · Fotos: `tests/datasets/2026-11-27-tapete-hero-real/` (12 fotos, 4624×2600, tiradas à mão)

## Resultado (testado) — muito abaixo do sintético
| Etapa | Resultado real | Sintético (Exp. 07) |
|---|---|---|
| Cadastro automático do tapete (tapete inteiro) | **1/12** fotos (só metade em outras 4) | 100% |
| Cadastro com "achar o tapete primeiro" (contorno escuro + retificação) | **pior** — o contorno não é achado | — |
| Identificação por foto inteira, 2 decks (79 artes) — foto de cima | 9 corretas, **1 falsa** (Performapal Lizardraw, 20 pts), várias visíveis não achadas | 0 falsas |
| Idem — fotos inclinadas | 0–2 cartas por foto | — |

## Causas observadas (não existiam na simulação)
1. **Reflexo da lâmpada** no tapete brilhante: o centro fica quase branco e as zonas desaparecem (ver fotos "vazio_inclinado*", "vazio_quase_de_cima").
2. **Tapete nem sempre inteiro na foto** (bordas cortadas) e **perspectiva forte** (foto à mão, sentado).
3. **Fundo com retângulos** (papelão com quadrados desenhados em vermelho) → candidatos falsos.
4. Brilho **não separa** tapete e mesa: com o reflexo, o meio do tapete fica mais claro que o papelão.
5. A busca pela foto inteira não serve em perspectiva forte — confirma que o caminho é recortar **zona por zona** (que depende do cadastro).

## Lições
- A simulação foi otimista demais em luz e enquadramento. **Os próximos testes sintéticos precisam incluir reflexo especular e tapete parcialmente fora do quadro.**
- O caminho automático puro não é confiável o suficiente para o primeiro protótipo.

## Próximos passos propostos
1. **Calibração assistida (plano B, ADR 0014-T3 ampliada):** o jogador toca nos **4 cantos do tapete** na tela, uma vez, com o celular já no suporte → retificação exata → zonas detectadas na vista de cima. Testar já, simulando os toques nestas fotos.
2. **Tratamento de reflexo:** máscara de áreas saturadas (ignorar na comparação); orientar o jogador (luz não bater direto, tapete fosco, ângulo de câmera que evite o reflexo).
3. **Posição de câmera recomendada** para o suporte: tapete inteiro no quadro, 45–60° de inclinação; medir isso com fotos tiradas de um suporte (não à mão).

## Adendo — só a metade de perto (ADR 0021, ideia do responsável)
Procurando apenas as 2 fileiras do lado do jogador (parte de baixo da imagem): **4/12** fotos OK (de cima e closes); **todas as 4 inclinadas falharam** — o reflexo cai justamente sobre a fileira de monstros. Conclusão: a ideia reduz o problema (metade maior e mais nítida), mas **o reflexo é o bloqueio principal** nas fotos inclinadas.

## Adendo 2 — página de teste de AR no navegador (`web-ar-teste/`)
- Porte para OpenCV.js do cadastro da metade do jogador + leitura de ocupação/posição + hologramas provisórios. Testado em Chromium automatizado com câmera falsa: **carrega, abre a câmera, cadastra em ~0,5 s, lê as 14 zonas em ~15 ms/quadro (~9 leituras/s), sem erros**.
- Mesmo resultado do Python nas fotos reais (5/12 OK; inclinadas falham) + **checagem de sanidade** que recusa resultados absurdos.
- Bug achado e corrigido: janela de instruções continuava cobrindo a tela (CSS `[hidden]`).
- **Limitação conhecida:** se a fileira de magias/armadilhas estiver cortada na imagem, o cadastro pode parear a fileira do meio (EMZ/banidas) com a de monstros — grade deslocada uma fileira. A grade fica visível para o jogador conferir e recadastrar.
- Tentativas que **pioraram** e foram desfeitas: (a) exigir ≥5 zonas nas duas fileiras; (b) filtro de "semelhança interna" da fileira — no tapete HERO as zonas de uma fileira não são iguais (Pêndulo nas pontas).
- Também a corrigir: com a câmera falsa, a mão passando sobre a zona é lida como carta (falta a rejeição de mão que o Python faz via identificação).
