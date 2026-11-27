# Experimento 05 — Montar a lista do deck reconhecendo as cartas pela arte

> 2026-11-26 · Fotos: `tests/datasets/2026-11-26-deck-shark/` (4 fotos do deck espalhado, cartas sobrepostas, em português, com sleeve)
> Resultado: `data/decks/shark_responsavel.json`

## Método
Busca de cada arte candidata na foto inteira (SIFT ref→foto + RANSAC, limiar 15 pontos).
Candidatas: **902 artes** — todas as magias/armadilhas que citam Xyz/Shark/WATER/Fish/Number/Rank-Up, todos os monstros WATER Peixe/Aqua/Serpente Marinha/Zumbi, e staples.

## Resultados (testados)
- **21 cartas reconhecidas pela arte**, todas coerentes com nomes visíveis nas fotos (nenhum resultado incompatível com o que aparece nas cartas — conferência visual feita pelo Claude, não pelo responsável).
- Traduziu nomes em português que a base não tinha: Jato d'Água Emergente = **Aqua Jet Surface**; Malha Reveladora da Reencarnação = **Reincarnation Unveiling Mail**; Força Xyz = **Xyz Force**; Coroa Proibida = **Forbidden Crown**; "Genera…" = **Generation Force**.
- Total do deck registrado: **31 cartas distintas** (21 pela arte + 6 por nome legível + 4 das fotos individuais).
- Não reconhecidas pela arte (cartas muito cobertas): Torpedo Takedown, Full-Armored Xyz, Silent Sea Nettle, Drake Shark, Gazer Shark, Foolish Burial Goods — registradas pelo nome legível.
- **Pendentes:** armadilha rosa "B…", magia "Ran…", monstro 2 estrelas "…ss Shark". Quantidades de cópias não confirmadas.

## Observação
Pontuações baixas (15–21) em cartas muito cobertas: o limiar de 15 está no limite. Para o jogo, a carta estará inteira e sozinha na zona, e a busca restrita ao deck — condições muito mais favoráveis.
