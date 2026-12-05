# Rastreio AR: causas, arquitetura e plano (2026-12-05, diagnósticos 11h33/11h34 e anteriores)

## Comprovado
1. Campo arrastado pelas cartas (`gOff`): 11h33 erro 0,4 px (800 px) até pegar a carta em 51,7 s; salto de ~0,16 casa; 11h34 inteiro com -0,18/-0,16 casa (~14 px). Replay antes: até 35 px; depois: 1,7 px. Corrigido na v1.37.
2. Medida da pose sem o arrasto: mediana 0,3-0,4 px, p90 0,9 px contra SIFT offline (11h19: 3 quadros fora, máx 212 px, igual antes e depois: em aberto).
3. Latência pose p50 ~260 ms (inclui até 60 ms presumidos por `LAT_MS`, sem captureTime confirmado): worker 87 ms, fora do worker 145 ms; antes da página o app já tem quadro com 112 ms. Atraso do desenho D: rápido 265 ms, estável 641 ms.
4. Travadas na tela: tarefas longas de 160/134/110 ms coincidem com "modelo pronto" (carga do GLB na thread principal); tela máx 282 ms.
5. Aparição lenta: Xyz Remora 10,2 s (7 identificações com 0 pontos); Drake 1,2 s + 1,66 s de carga do modelo.
6. ATK/DEF: no replay a carta é lida ATK logo após a mão sair; o app exige 4 leituras iguais em rodízio (>= 1 s com 1 monstro) e a âncora só muda em identificação ou troca de posição.
7. Giroscópio: explica 66-92% do giro visual com atraso de -100 ms (4 gravações). Mas prever a grade só com giro não ganha do método atual (a translação da mão compensa o giro): mediana a ~1 quadro, 11h34: segurar 8,8 / atual 7,1 / giro puro 10,7 / giro+translação 7,2 px. A calibração do app (só rotação) não serve para decidir isso.

## Descartado
- Distorção da lente 0,6x: ajuste radial melhora o resíduo só de 0,77 para 0,75 px.

## Não comprovado
- "Monstro na zona antiga": as gravações não contêm troca de casa nem registram posição/âncora do monstro.

## Alternativas
| Opção | Precisão | Latência/custo | Poco X6 Pro / integração | Decisão |
|---|---|---|---|---|
| ORB + LK + homografia + blocos (atual) | 0,4 px medido | worker 87 ms | pronto | manter |
| ArUco + solvePnP | simulado 0,7-2,4 mm | 35-56 ms headless | exige marcadores impressos | reserva |
| AprilTag | sem medida própria | dependência WASM nova | exige marcadores | não |
| ARCore (VIO nativo) | - | - | não achado na lista oficial | não neste aparelho |
| SLAM web (8th Wall binário; AlvaAR GPLv3) | sem medida própria | alto | binário fechado/GPL, não conhece o tapete | não |

Referências: developers.google.com/ar/devices; 8thwall.org/blog/8th-wall-open-source (SLAM fora do código aberto); arXiv 1808.00692 (calibração temporal câmera-IMU); link.springer.com/10.1007/s10846-020-01307-9 (marcadores); developer.mozilla.org/docs/Web/API/KHR_parallel_shader_compile; github.com/mrdoob/three.js/pull/19752 (compileAsync).

## Plano
1. (v1.37, feito) cartas nunca movem a grade.
2. (v1.38 feito, falta no Poco) Estado da carta: conferir casas com monstro continuamente, confirmar por tempo (~0,3 s), âncora segue a carta, descartar resultados de identificação velhos, registrar posição/âncora no diagnóstico.
3. Aparição: pré-carregar e compilar modelos (compileAsync + texturas) após o cadastro; miniatura das cartas fracas (Remora).
4. Latência: app envia o horário real de captura e o quadro vai direto à visão (muda o APK); medir antes/depois.
5. Predição com giroscópio (-100 ms) + translação: só se, depois do passo 4, ganhar offline.

## v1.40 — latência da pose (medido nas gravações 12h35 / 12h35_1, v1.39)
- Pose medida x SIFT no mesmo quadro: mediana 0,6–0,8 px, p90 0,9–1,1, máx 2,2 (800 px). Rastreio perdido: 0.
- Latência captura→pose p50 254–264 ms, p90 429–479; intervalo p50 183–199; D 470–536 ms.
- Identificação em andamento: latência +150–230 ms (mediana do tempo fora de imagem/rastreio/casas).
- Mudança: pose enviada antes da leitura das casas; preparo de identificação depois da pose; menos tentativas na Zona do Pêndulo.
- Replay headless (container 2 núcleos, não é o Poco): pose chega 29–30 ms (p50) e 108–116 ms (p90) antes do fim do ciclo; latência p50 total, 4 pares, 245 → 220 ms (oscila ±40 ms entre execuções).
- VIO (câmera+IMU com timestamps) é o caminho que daria pose na hora do desenho; exige câmera e IMU no mesmo relógio no app (APK) e o giroscópio aqui ainda calibra pior que o limite. Referência: https://www.ncbi.nlm.nih.gov/pmc/articles/PMC5469642/
- captureTime do requestVideoFrameCallback: previsto para getUserMedia/WebRTC, ausente nos demais (https://wicg.github.io/video-rvfc/): na câmera nativa (canvas) o horário do quadro é estimado.

## v1.42 — câmera e pose
- Medido (14h37/14h38/14h40): imagem atrasada por D = 317/461/496 ms; APK 15 fps (freio de 50 ms), JPEG 23–24 ms, desenho 18–21 ms, idade na saída do sensor 112–119 ms.
- Mudança: rastreador rápido por quadro + pose completa só reancora; app envia por confirmação.
- Giroscópio (offline nas mesmas gravações): razão contra "parado" instável entre variantes (0,67 / 1,36 / 1,05): fusão visual-inercial não ligada; exige câmera e IMU no mesmo relógio e calibração estável.
- VIO/SLAM: ARCore indisponível no Poco; SLAM web sem ganho comprovado. Marcadores: só simulação (0,7–2,4 mm), exigem imprimir; a pose do tapete medida já dá 0,4–0,8 px no mesmo quadro, o problema é tempo.
