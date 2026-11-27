# Experimento 08 — Rastreamento no tempo e eventos (com mão passando)

> 2026-11-26 · Código: `vision/prototype-py/tracker.py`, `synth_sequence.py`, `eval_sequence.py`

## Regras do rastreador
- Mudança só é confirmada após **3 leituras iguais seguidas** (saída do campo: 4).
- Zona "ocupada mas não identificável" (mão, carta sendo ajeitada, reflexo) **mantém** o estado anterior → sem eventos falsos.
- **Reaproveitamento:** se a imagem da zona quase não mudou, usa a leitura anterior (não roda identificação).
- Carta virada para baixo **lembra** quem era se já foi vista; ao ser revelada → FLIPPED_UP com o nome.
- Eventos: SUMMONED, LEFT_FIELD, POSITION_CHANGED, FLIPPED_UP, FLIPPED_DOWN, REPLACED.

## Sequência simulada (câmera fixa, vibração ±1 px, luz ±4%, mão estilizada com sombra)
90 quadros: invocar Surfacing Big Jaws → baixar carta virada → mudar para defesa → **mão passa por cima de 3 zonas sem mudar nada** → oponente invoca LeVeiss → revelar Torpedo Takedown → retirar Surfacing Big Jaws.

## Resultados (testados — 2 sequências, sementes 3 e 17)
| Métrica | Seq. 1 | Seq. 2 |
|---|---|---|
| Eventos esperados encontrados | **6/6** | **6/6** |
| Eventos falsos | **0** | **0** |
| Leituras de zona reaproveitadas | 69% | 68% |
| Tempo médio por quadro | 0,32 s | 0,33 s (CPU do servidor, Python) |

Latência de confirmação: ~3–4 quadros após a mão sair (a 10 fps ≈ 0,3–0,4 s).

## Limitações
Mão estilizada (formas simples, cor uniforme) — uma mão real tem textura, unhas, mangas; cartas sendo arrastadas devagar, materiais Xyz, mais de uma mão ao mesmo tempo e câmera esbarrada não foram testados. Tudo sintético → validar com vídeo real.
