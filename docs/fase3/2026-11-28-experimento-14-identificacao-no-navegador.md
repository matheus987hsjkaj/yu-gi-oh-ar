# Experimento 14 — Identificação da carta no navegador (v0.8)

> 2026-11-28 · Código: `web-ar-teste/mat.js` (`loadCardIndex`, `identifyCard`), índice `web-ar-teste/cartas-indice.json`, gerador `tools/card-data/build_art_index.js`

## Abordagem
- **Índice**: pontos ORB (posição + descritor binário de 32 bytes) das 46 artes do deck do responsável, gerados com o mesmo OpenCV.js do celular. Só a "impressão digital", sem as imagens (1,2 MB).
- **No celular**: quando uma carta entra numa zona de monstro, a zona é recortada do quadro **em resolução cheia** da câmera, ORB (800 pontos), **uma única busca** contra todas as artes (distância de Hamming < 55), agrupamento por carta, RANSAC nas 6 melhores e **filtro de arte plausível** (quadrilátero convexo, 8–70% da casa, lados proporcionais).
- Decisão: ≥ 12 pontos e 2º lugar ≤ metade → reconhecida; senão tenta até 4 vezes (0,5 s) e mostra "?".
- Reconhecida com modelo → monstro 3D (passcode → modelo em `modelos-config.js`); sem modelo → painel com o nome; arquivos do aparelho aceitam apelidos (`serra.glb`, `Abyss_Shark.glb`).

## Evolução (fotos reais do Poco, Surfacing Big Jaws em M3; outras zonas vazias)
| Versão | Carta | Zonas vazias | Tempo (PC) |
|---|---|---|---|
| ORB por carta, sem filtro | 11–14 (1º lugar certo) | até 10 | 0,4–0,8 s |
| Retângulo da carta + correlação de cor | falhou (zonas impressas têm formato de carta) | — | — |
| + filtro de arte plausível, índice 500 pts | 25–31 | 0 (1 caso 8) | 1,2–1,8 s |
| busca única com teste de razão | caiu para 0–10 | 0 | 0,34 s |
| **busca única com distância absoluta (final)** | **22–27** | **0** | **0,36–0,52 s** |

Navegador (cena sintética com artes oficiais): Surfacing Big Jaws (65 pts) em M5, N.As.H. Knight (49) em M1, carta movida M5→M4 reconhecida de novo (78). Modelos certos para cada carta.

## Limitações
- Testado com 1 carta real (Surfacing Big Jaws); N.As.H. e outras só em cena sintética.
- Carta virada para baixo → "?" (esperado). Réplicas com arte diferente da oficial não são reconhecidas (precisa do cadastro de cartas físicas, ADR 0018).
- No celular o reconhecimento deve levar ~1–2 s (estimado a partir do PC).
- Direitos: o índice guarda descritores derivados das artes oficiais (não as imagens); projeto pessoal.

## Adendo — v0.9: monstro ao lado da carta (2026-11-28)
Relato: o Big Jaws aparecia **à direita** da carta.
Investigação (medida, não suposta):
1. Modelos: centro da malha animada a ≤ 3 mm do ponto de apoio → não é o modelo.
2. Lente estimada errada: simulação (lente real 60–85° × suposta 68°) → desvio lateral do topo de um monstro de 8 cm ≤ 6 px → não explica.
3. **Câmera 3D × homografia**: o centro da zona projetado pelo 3D se afastava do centro real **3 px no meio e 10–15 px nas pontas** (a rotação ortonormal não reproduz exatamente a homografia) → monstros das zonas laterais deslocados para fora. **Causa encontrada.**
Correção: após posicionar a câmera, cada zona é recolocada no ponto da mesa (interseção raio–plano) que a câmera vê exatamente onde a homografia diz → diferença medida **0,0 px** em todas as zonas. Regressões ok.
