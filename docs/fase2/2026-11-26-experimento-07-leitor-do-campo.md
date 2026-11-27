# Experimento 07 — Leitor do campo integrado (tapete → zonas → carta)

> 2026-11-26 · Código: `vision/prototype-py/field_reader.py`, `synth_field.py`, `eval_field.py`

## O que foi construído
Fluxo completo por zona: célula retificada → comparação com o tapete vazio → ocupada? → **posição** (forma ocupada: em pé ≈ 73%×72% da casa; deitada ≈ 51%×97%) → janela larga para carta deitada → **virada para baixo** (semelhança com o verso + pontuação baixa) → **identificação restrita ao deck** (SIFT + RANSAC, 46 artes).

## Cenas de teste (sintéticas, com gabarito)
Tapete egípcio real + **cartas reais do deck do responsável** (imagens oficiais), sleeve azul, reflexo, rotação ±4°, deslocamento ±4%, cartas do jogador B de cabeça para baixo, 30% em defesa, versos, perspectiva da câmera do jogador A (8–25%), rotação da câmera ±4°, luz diferente entre cadastro e jogo (±15%), desfoque, ruído, JPEG, saída 1920 px.

## Evolução (cada mudança motivada por um erro medido)
| Versão | Problema observado | Correção |
|---|---|---|
| 1 | 2 defesas lidas como ataque; 1 carta "sumida" | — |
| 2 | Correção de luz pela média da casa fazia 99% da casa "mudar" | ganho estimado só na borda (cima/baixo) |
| 3 | Limite de altura errado (tudo virou defesa) | critério pela **forma** ocupada (medida) |
| 4 | Cadastro direto na visão inclinada deslocava a metade de baixo em 6/20 cenas | tamanho local por fileira; depois **cadastro em 2 etapas** |
| 5 | — | **cadastro em 2 etapas**: zonas achadas numa foto de cima e levadas para a visão inclinada por pontos da arte do tapete (SIFT + homografia) |

## Resultado final (testado — 20 cenas, 600 zonas)
| Métrica | Resultado |
|---|---|
| Ocupação (vazia/ocupada) | **600/600** |
| Posição ATQ/DEF | **131/131** |
| Face para baixo | **29/29** |
| Identificação (face para cima) | **102/102** — 73 com "certeza alta", **0 erradas** |
| Tempo | cadastro ~1,3 s; leitura do campo inteiro ~1,2 s (CPU do servidor, Python, sem otimização) |

Nas versões intermediárias, as 3 identificações erradas vieram todas com pontuação mínima (1×1): o sistema sinaliza quando não sabe (nunca houve erro "com certeza").

## Limitações (importantes)
- **Sintético e otimista:** a foto "de cima" usada no cadastro tem a mesma arte do tapete das cenas; o verso é sintético e o próprio modelo do verso foi dado ao leitor; sleeve/reflexo simulados; só o tapete egípcio.
- Cartas físicas reais (texto em português, réplicas) já foram identificadas no Exp. 04/06, mas **não sobre o tapete**. O teste decisivo é com fotos reais.
- 27% das identificações sem "certeza alta" em 1920 px → testar 4K/recorte em alta resolução.
- Não testado: mão sobre as cartas, cartas desalinhadas fora da zona, materiais Xyz embaixo, tapetes sem arte (cadastro em 2 etapas depende de pontos na arte do tapete).

## Decisão proposta (ADR 0020)
**Cadastro do tapete em 2 etapas**: (1) foto de cima → zonas; (2) foto do tapete vazio na posição do suporte → mapeamento por pontos da arte. Para tapete liso, plano B (tocar nos cantos).
