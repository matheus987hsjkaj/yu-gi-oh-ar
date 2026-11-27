# Experimento 02 — Cadastro automático de tapete SEM usar cor

> Fase 2 (antecipado) · 2026-11-26 · Código: `vision/prototype-py/` (`mat_layout.py`, `register_mat.py`, `synth_mats.py`, `eval_registration.py`)

## Pedido do responsável
Não depender das cores do tapete. Usar o padrão oficial da disposição (5 Monster, 5 S/T, Field, GY, Deck, Extra, 2 EMZ), para funcionar com tapetes diferentes.

## Método (o que o algoritmo usa — nenhuma cor)
1. Retângulos com proporção de carta, encontrados em ~60 "visões" da imagem (cinza, canais de luminosidade/cor, bordas, limiares adaptativos, fechamento direcional para traços incompletos).
2. **Fileiras:** zonas igualmente espaçadas e lado a lado pelo **lado curto** (propriedade física: cartas em pé numa fileira). Isso separa fileira de coluna sem ambiguidade.
3. **Metades:** pares de fileiras vizinhas; escolha do conjunto de pares que explica mais zonas (a linha do meio, de EMZ/banidas, é descartada naturalmente).
4. **Perspectiva:** homografia por metade (RANSAC) → corrige inclinação e **completa zonas não detectadas**.
5. **Papéis** pela posição na grade oficial: jogador de baixo = A; o de cima (espelhado) = B; EMZ nas colunas 2 e 4.

## Gerador sintético (porque não há rede para baixar fotos de tapetes, e o gabarito precisa ser exato)
Fundos com cor, gradiente, textura e "arte" aleatória; 6 estilos de zona (cheia, contorno, moldura dupla, arredondada, tracejada, só cantoneiras); cores por zona ou únicas; rótulos aleatórios; tapete duplo ou individual; EMZ e banidas opcionais; perspectiva leve, rotação até ±7°, luz desigual, desfoque, ruído e JPEG.

## Resultados (testados — 80 tapetes sintéticos, semente 7)

| Etapa | Resultado |
|---|---|
| Tapete real do responsável (arte digital) | **30/30 zonas principais com o papel correto**, tipo "duplo" correto (ver PNG) |
| Sintéticos — todos os estilos | 36/80 tapetes 100% corretos (45%) |
| Sintéticos — sem "tracejado" e "só cantoneiras" | **≈ 77–80%** dos tapetes 100% corretos |
| Precisão quando a zona é atribuída | mediana 1% e p95 ≈ 5% da largura da zona |
| Tempo | ~0,2 s por tapete (CPU do servidor; é um cadastro feito uma vez, não roda durante o jogo) |

Evolução nesta sessão: 5% → 27% → 33% → 46% (troca de abordagem a cada falha diagnosticada).

## Limitações honestas
- **Tracejado** (recall de detecção 56%) e **só cantoneiras** (26%) ainda falham, com ~30 falsos candidatos por tapete.
- Todos os números são **sintéticos**. A arte digital do tapete real não prova nada sobre fotos com luz, reflexo e ângulo reais.
- Os ajustes foram feitos olhando o mesmo conjunto de 80 tapetes. **Antes de afirmar qualquer precisão final, avaliar num conjunto novo** (outra semente) e em fotos reais.
- Hipótese assumida: na foto de cadastro, o tapete está "em pé" (fileiras na horizontal, ±45°) e, no individual, o jogador fica embaixo.

## Próximas abordagens (em ordem)
1. Fotos reais do responsável (o teste que importa).
2. Pontuar candidatos ("parece zona?") e usar a consistência de tamanho para cortar falsos positivos.
3. Detectar a **periodicidade** da grade (autocorrelação/FFT de bordas): ela continua existindo em tracejados e cantoneiras.
4. Detector aprendido (rede pequena treinada com os tapetes sintéticos, em GPU grátis do Kaggle; licença permissiva).
5. **Plano B universal:** cadastro assistido — o jogador toca 4 zonas de canto na foto (≈ 10 s, uma vez por tapete). Funciona até em tapete liso sem zonas desenhadas.
