# Experimento 04 — Primeira identificação de cartas reais

> 2026-11-26 · Código: `vision/prototype-py/identify_card.py` · Fotos: `tests/datasets/2026-11-26-fotos-cartas/` (4 fotos originais do responsável, 1500×2000)

## Condições reais das fotos
Cartas em **português**, com **sleeve** azul (reflexo de luz), algumas **réplicas**, uma foto com **4 cartas sobrepostas**, fundo de tapete preto, câmera inclinada.

## Método (clássico, sem IA pesada)
1. Achar o retângulo da carta/sleeve (aceita cantos arredondados) → corrigir perspectiva (600×870).
2. Recortar a ilustração → pontos SIFT → comparar com as artes de referência (RANSAC, conta correspondências geometricamente consistentes).
3. Plano B quando não dá para separar a carta: procurar cada arte na foto inteira.

**Referências:** 134 artes (as cartas do projeto + TODOS os monstros Xyz de ÁGUA + todo o arquétipo "Shark") — as cartas mais parecidas com as dele, para o teste ser exigente.

## Resultados (testados)

| Foto | Carta | Top-1 | Pontos (1º / 2º) |
|---|---|---|---|
| 0f95832d | N.As.H. Knight | ✅ correto | 190 / 17 |
| 5e0c05db | Number 101: Silent Honor ARK - Soul Asylum | ✅ correto | 100 / 45 |
| 9e4e8e1d | Full Armored Dark Knight Lancer | ✅ correto (plano B) | 103 / 34 |
| b30602e2 | 4 cartas sobrepostas | ✅ LeVeiss correto (plano B); ✅ **Surfacing Big Jaws** (após correção, 35 pontos); as 2 cartas cobertas não identificáveis | 37 / 35 / 28 |

Tempo: ~1–3 s por foto em CPU do servidor sem otimização (não representa o celular; no jogo a identificação só roda quando a zona muda e com busca restrita ao deck).

## Descobertas
1. **CORREÇÃO (mesmo dia):** a conclusão inicial "Big Jaws com arte diferente" estava **errada** — a carta é **Surfacing Big Jaws** (55697723), outra carta, que não estava nas referências. Erro do Claude: não verificou cartas de nome parecido antes de concluir. Depois de adicioná-la, foi identificada (35 pontos, mas com margem pequena sobre o Effect Veiler, 28).
   Lição: o sistema só reconhece o que está no índice → justifica restringir a busca ao **deck registrado** e cadastrar as cartas físicas.
   → **Decisão proposta (ADR 0018): "cadastro do deck físico"** — o jogador fotografa cada carta do seu deck uma vez; essa foto vira a referência principal (resolve réplicas, artes alternativas, idioma e o próprio desgaste/sleeve), com o banco oficial como apoio.
2. **Effect Veiler** aparece em 2º em todas as fotos (fundo de partículas azuis parecido com muitas artes de ÁGUA). Mostra que a margem com banco grande cai; a restrição ao deck registrado elimina esse tipo de confusão.
3. A detecção da carta falhou em 2 de 4 fotos (reflexo + sobreposição); o plano B resolveu uma delas.

## O que este experimento NÃO prova
Só 4 fotos e 5 cartas. Nenhuma métrica de precisão pode ser afirmada ainda. Próximo: dezenas de fotos por carta, com o deck completo cadastrado, sobre o tapete, na posição do suporte.
