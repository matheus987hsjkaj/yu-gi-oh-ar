# Experimento 06 — Deck completo e busca restrita ao deck

> 2026-11-26 · Fotos: `tests/datasets/2026-11-26-deck-shark-espalhado/` (4 fotos do Main Deck espalhado + 1 do Extra Deck) · Deck: `data/decks/shark_responsavel.json` (**44 cartas distintas**)

## Deck completado
Faltavam 3 cartas: "B…" = **Ice Barrier** ("Barreira de Gelo", encontrada pelo nome em português na API), "Ran…" = **Rank-Up-Magic - The Seventh One**, e **Seventh Ascension**. Extra Deck: 14 cartas, nomes conferidos na API.

## Resultados (testados)

| Método | Referências | Falsos positivos | Observação |
|---|---|---|---|
| Foto inteira | 902 artes (pool amplo) | **4** (Space Mambo, Performapal Turn Toad, Performapal Guitartle, Penguin Soldier — 15–22 pontos) | Pontuação de falsos igual à de verdadeiros → inutilizável sem restrição |
| Foto inteira | **46 artes do deck** | **0** em 5 fotos | Recall parcial: ex. foto a044cdb0 12 de ~18 cartas visíveis; Extra Deck 8 de 14 |
| Carta por carta (recorte + perspectiva) | 46 artes do deck | 0 nas cartas isoladas corretamente | Identificação com margens enormes (237×10, 167×7, 151×16, 116×6, 102×8, 95×13) — **mas só 0–4 cartas isoladas por foto** |

## Conclusões
1. **Identificar não é o gargalo** quando a carta está recortada: as margens são de 7× a 24×.
2. **Separar cartas encostadas é o gargalo** (blocos de cartas viram um único contorno — ver `2026-11-26-deteccao-cartas-encostadas.jpg`).
3. **No jogo, esse gargalo não existe da mesma forma:** o tapete registrado diz exatamente onde cada zona está → o recorte vem da zona, não da detecção livre. Por isso o próximo teste precisa ser **cartas sobre um tapete com zonas**.
4. **Restringir ao deck registrado elimina falsos positivos** (confirma a ADR 0018).
5. Para o **cadastro do deck**, a foto inteira restrita a um pool amplo serve como ferramenta de apoio, mas exige confirmação humana.
