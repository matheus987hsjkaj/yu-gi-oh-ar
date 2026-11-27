# Experimento 11 — Primeiro teste no celular real e rastreamento do tapete

> 2026-11-27 · Poco X6 Pro, navegador Brave · Fotos: `tests/datasets/2026-11-27-teste-ar-celular/` (fora do repositório)

## O que o teste real mostrou (v0.2)
1. **Cadastro funcionou** nas 3 fotos de diagnóstico tiradas pelo próprio celular (inclinadas, 1920×1080); em 1 delas a grade ficou **deslocada uma coluna** (zona do Deck cortada na borda).
2. **Monstros e painéis apareceram nas 5 zonas** ao mesmo tempo: o celular estava na mão e se mexeu; a v0.2 comparava cada zona com o quadro do cadastro supondo câmera parada.
3. **Os monstros acompanhavam o celular** (ficavam presos à tela, não ao tapete).
4. Leitura de 100–270 ms por quadro no celular (com 5 monstros animados).

## Correções (v0.3)
| Problema | Correção | Teste |
|---|---|---|
| Coluna deslocada | testar a grade deslocada ±1 coluna e escolher a que explica mais zonas detectadas e fica dentro da imagem | 3/3 fotos reais com as 14 zonas certas |
| Câmera se mexe | **rastreamento do tapete**: pontos ORB do quadro do cadastro × quadro atual + RANSAC (cartas e mãos viram "outliers"); zonas e câmera 3D reposicionadas a cada leitura | fotos reais de posições diferentes: erro mediano **1,5–6 px** (zona = 64–80 px), 65 ms no PC |
| Leitura atrasada ao suavizar | zonas **lidas** com a posição exata do quadro; suavização só no **desenho** | sequência balançando: eventos certos, 0 falsos |
| Mão sobre a zona | mão = mudança que **atravessa a borda de cima/baixo** da casa → mantém o estado | quase todas as passagens de mão reconhecidas |
| Mudança geral (luz, esbarrão) | se > 6 zonas mudam no mesmo quadro, o quadro é ignorado | — |
| Tapete fora de vista | não muda nenhuma zona e avisa "Perdi o tapete de vista" | — |

## Resultado (testado — Chromium automatizado, câmera falsa balançando ±35 px, ±2,5°, ±4% de escala)
Eventos esperados: invocar M3 → carta baixada em M&A 2 → M3 em defesa → M3 sai. Obtido **exatamente isso, com 0 eventos falsos e no máximo 1 monstro**; o monstro permanece sobre a zona com a câmera em movimento.

## Limitações
- Pose da câmera ainda usa a lente **estimada** (68°).
- Movimento muito rápido ou tapete quase fora de quadro → "perdido" até reencontrar.
- Desempenho no celular a medir (ORB + leitura + 3D).
