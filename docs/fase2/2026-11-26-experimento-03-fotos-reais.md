# Experimento 03 — Primeiras fotos reais (vídeos do irmão do responsável)

> 2026-11-26 · Vídeos: `tests/datasets/2026-11-26-irmao/` (3 vídeos, enviados pelo WhatsApp)

## Material
- **Outro tapete** (textos em português, marca "HERO"), mesmo padrão oficial de zonas. Nunca visto pelo algoritmo.
- Vídeos comprimidos pelo WhatsApp: **848×474 / 474×850 px**, 8–13 s, com tremor, rotação e perspectiva. Zonas com ~35–60 px.

## Mudanças feitas a partir das falhas
1. **Escala local por fileira** (perspectiva deixa as zonas distantes menores).
2. **Orientação pelo próprio tapete**: a "frente" de cada jogador aponta para a outra metade; a esquerda dele = coluna 0. Funciona com o tapete girado na foto.
3. **Fileiras parciais** (≥ 3 zonas) aceitas quando pareadas com uma fileira forte (≥ 5); a homografia completa as zonas faltantes.

## Resultados (testados)

| Vídeo | Conteúdo | Quadros analisados | Cadastro OK | Tapete inteiro (2 metades) |
|---|---|---|---|---|
| WA0062 | tapete inteiro, de cima/inclinado | 17 | 15 | 4 |
| WA0063 | tapete inteiro, girado 90°, tremido | 17 | 8 | 2 |
| WA0060 | close das zonas (tapete nunca inteiro) | 26 | 4 | 1 |

- No melhor quadro (`2026-11-26-tapete-real-2-foto-com-perspectiva.jpg`): **30/30 zonas com o papel correto**, inclusive a metade do adversário espelhada (conferido visualmente; não há gabarito numérico para fotos reais).
- Quando só parte do tapete aparece, o algoritmo cadastra a metade visível corretamente (`...-foto-parcial.jpg`).
- Sintéticos após as mudanças: 37/80 (46%) — sem regressão.

## Conclusões
- O cadastro precisa de **um** quadro bom com o tapete inteiro visível; num vídeo, basta escolher o melhor quadro. Exigência razoável para a etapa de cadastro.
- A baixa resolução do WhatsApp é o maior limitador; **para reconhecer cartas, será obrigatório ter vídeo/foto original** (enviado como documento ou cortado em trechos curtos).
