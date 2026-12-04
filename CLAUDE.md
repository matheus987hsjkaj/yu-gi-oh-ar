# Yu-Gi-Oh! AR

## Regras
- Português, curtíssimo: só resultado, sem explicação salvo se pedir.
- Economizar tokens: `grep`/trechos, testes curtos, sem resumos.
- **Nunca pedir para compactar ou abrir conversa nova.** Se não der para reduzir mais, seguir trabalhando assim.
- Neste arquivo: só estado atual, erros a não repetir e próximos passos (sem histórico de versões).
- Nunca inventar resultado de teste. Só ferramentas gratuitas. Não expor chaves.
- Sem modelos extraídos de jogos oficiais. E-mail e fotos pessoais fora do repo. `.glb` do usuário: só em `web-ar-teste/modelos/` (públicos no Pages; autorizado em 2026-12-04), via `tools/models/add_models.py`.
- Commit/push só testado; não testado vai em `wip-*`, nunca no `main`.

## Projeto
- AR web com cartas físicas e monstros 3D, sem regras de jogo. Final: Unity 6 + Quest 3.
- Celular: Poco X6 Pro (sem ARCore, só camera 0, Brave). PC: RX 5700, sem CUDA.
- `main` = Pages: https://matheus987hsjkaj.github.io/yu-gi-oh-ar/web-ar-teste/ (repo matheus987hsjkaj/yu-gi-oh-ar).
- Calculadora de PV: `apps/calculadora-pv/`. Docs: `docs/fase3/`, `docs/decisoes/`.

## Código (`web-ar-teste/`)
- `mat.js` (OpenCV.js 4.10, scripts globais): `findCandidates`, `registerNearHalf` (Analisar tapete), `registerFromH` (campo virtual), `snapGrid` (Fixar campo; nota ≥ 35), `trackFrame`/`acceptKey` (ORB), `readZone`, `identifyCard` (LSH; ≥ 12 pontos, 2º ≤ 1º/2), `findCardNear`/`cardQuad`/`trackCard` (carta como âncora).
- `app.js`: câmera, menu, `vf`/`vfH`, `processFrame` → `onZoneChange`, `identifyZone`, `proposeTracking` (mantém grade se rastreio falha; corrige deriva com `gOff`).
- `ar3d.js` (three.js 0.160): `setGrid`/`updatePose` (FOV 68°), `summon`, `setAnchor`.
- `modelos-config.js`: escalas. `cartas-indice.json`: artes (`tools/card-data/build_art_index.js`).
- Modelos em `content/modelos-teste/` (fora do git).

## Testar
- `python -m http.server 8766` na raiz. Visão em Node: `require('lib/opencv-4.10.0.js')` + `require('mat.js')`.
- Câmera falsa no Chromium: `--use-file-for-fake-video-capture=x.mjpeg` (yuvj420p, 30 fps) ou canvas.

## Estado (2026-12-04)
- Diagnóstico com os .json reais do Poco (v1.15.3, lente 0,6x 95,9°, app 0.3; reprodução em Node/Python, `/tmp/t17`):
  - Pose medida pelo rastreio atual (homografia) vs SIFT offline nos mesmos quadros: erro mediano ~3–4 px (≈3–4 mm), p90 4,7%. A medida NÃO é o que faz o campo "nadar".
  - Campo nadando = desenho assíncrono: vídeo ao vivo, pose a ~8,5 leituras/s (117 ms entre leituras) e giroscópio desligado (calibração 105%). Movimento entre leituras: p90 ~10 mm, máx 23–31 mm.
  - 15h10: 58 quadros (6,5 s) "parados" = botão "Câmera parada" ligado (tempo de rastreio 0 ms), não falha do rastreio.
  - TODOS os quadros `rejected` (casas mudando > 6): casa vazia lida como ocupada (fração 0,2–0,3 ≥ 0,2) porque o desenho impresso desalinhado 3–4 px vira "diferença" (normalizar contraste não ajuda; desfoque σ 2,5: vazias falsas 98% → 22%, insuficiente). Com tudo rejeitado, nenhuma carta nova é lida/identificada → só o monstro reconhecido antes da gravação aparece ("só Big Jaws").
  - Modelos: os 18 .glb válidos (mesmas extensões, 6 animações); headless: 18/18 carregam e animam, 10 ao mesmo tempo. Defeito real: `cxyz_nash_knight` sem passcode na lista → corrigido (61374414, CXyz N.As.Ch. Knight).
  - Identificação não reproduzível pelo .json (quadros de 800 px; o app identifica no quadro alto).
- Prova de conceito de marcadores (`marcadores.html`, link no Menu): ArUco DICT_4X4_50 de 60 mm (`marcadores-imprimir.pdf`, ids 0–11; lido pela OpenCV.js; lado 60,0 mm) espalhados em volta do tapete; aprende o layout (pose 6DoF IPPE + ajuste conjunto LM/Schur em `marcadores-core.js`) e desenha SÍNCRONO (a tela mostra o quadro medido com a pose dele). Simulação (`tools/markers/sim_render.py` + `sim_markers.js`, 96°, 960 px): erro mediano 0,7–2,4 mm, p95 3,1–12,6 mm, oclusão 40/40 com pose; pior caso com 1 só marcador visível (24–90 mm, desenhado tracejado). Headless (câmera falsa): 12–20 quadros/s, visão 35–56 ms, atraso da tela 51–78 ms. NÃO testado no Poco.
- Comparação feita: SLAM web (AlvaAR: GPLv3, sem atualização desde 2023, não sabe onde está o tapete, deriva/escala), MindAR (alvo de imagem; tapete repetitivo), AprilTag WASM (dependência nova), ArUco da OpenCV.js 4.10 já incluída (escolhida).
- `main` = v1.6. `wip-v1.7` = v1.15.3 (Pages aponta para `wip-v1.7`; publicação autorizada 2026-12-04). Git do PC: identidade configurada só no repo; antes de editar no PC, `git pull`.
- v1.15.3 / app 0.3: Poco: lentes Camera2 = id0 69° (única que CameraX/navegador veem), id2 96° (0,6x, FORA da lista), id3 70°, id4/5 lógicas [0,2]; giroscópio nativo 418 Hz. App abre a lente escolhida (padrão: a de maior FOV) pelo Camera2 (`NativeCamera.kt`) e manda JPEG ~1280×960 ≤ 20/s por WebMessagePort; página (`native-cam.js`) desenha num canvas → `captureStream` → `<video>` (resto igual); FOV real vai ao `applyFov` e ao worker (`hfov` no register). Headless com app falso: cadastro + Bahamut/C101 ok. Emulador: botões, troca de lente e abrir câmera sem falha. NÃO testado: abrir o id 2 no Poco (o sistema pode recusar; cai no id 0), distorção da 0,6x. Carta só identifica/invoca na casa mais próxima (`f.own`; mesma carta virava 2 monstros). Cadastro: sem borda → arte no centro da casa.
- v1.15.1: Poco no app (WebView) = giroscópio CHEGA mas calibração errava 163–189%: faltavam tela girada (rz 0/±90/180) e atraso até −240 ms (teste sintético: antigo 90–96% não liga, novo 0–5%). Remoção exige casa lida vazia + carta não achada. 2ª arte da Drake Shark (foto do usuário, entrada extra com o mesmo passcode): print independente 2 → 10 pontos; com reflexo continua 0. Diagnóstico salvo pelo app (`YgoApp.saveText`).
- App Android: branch `wip-android` (`android/`), APK pelo GitHub Actions → release `android-teste` (yugioh-ar-teste.apk + build.log + smoke.txt + prints do emulador). Sem SDK local (dl.google.com bloqueado): build e teste só no Actions; `gh` sem token, push por git funciona, leitura pela API pública. 0.2: abre na WebView da página (tela cheia, câmera, seletor de arquivos, Downloads); botão "Câmeras" = diagnóstico CameraX/Camera2 (lentes, zoom mínimo, giroscópio Hz). Emulador: todos os botões ok. Poco: 0.1 abria (falha HIGH_SAMPLING_RATE_SENSORS corrigida); dados de lentes/0,6x ainda não recebidos.
- v1.15 (local, não publicada; só simulação/headless): (a) cartas já na mesa no "Analisar tapete" (causa provável da Shark Drake sem monstro: carta entrava na referência de casa vazia e a borda dela virava "verso impresso"; reproduzido: cadastro com Bahamut+C101 = 0 monstros): `scanInit` (worker) após o cadastro, quadro em alta: borda + arte (mesmo critério) nas Zonas de Monstro; casa ocupada ganha referência de vazio de outra Zona de Monstro vazia; app `scanInitialCards`/`onInitialCards`. Headless 3/3: Bahamut 25/4 e C101 60/1 → Idle; vazias ≤ 6. Câmera falsa mjpeg comprimida demais derruba a nota (7 pontos): usar `-q:v 2`. (b) cadastro: 2ª passada do ajuste com resíduo ≤ 2,5× mediana, só com ≥ 12 casas à vista (de perto piorava até 49 px); banco: 7,5 → 5,1 mm, com Deck/Deck Extra (`--deck`, pilhas 30 mm) 9,5 → 5,2 mm; 9 vistas simuladas iguais. (c) custo perdido (Poco v1.14.2: ORB 650 ms, 0,9 leituras/s): só 2 chaves + 1 sintética por quadro; remoção: 2 leituras vazias + 1 pedido por vez. (d) ajuste = ZNCC por pedaços 4×3 (percentil 67) e só valida RELOCALIZAÇÃO (≥ 0,3); usado no fluxo piorava oclusão. Poco v1.14.2: ajuste 85–91% pose certa, 3% errada; "Sensor API: NotAllowedError" = permissão de sensores negada no navegador (Brave).
- v1.14.2 (só simulação/headless; NÃO testado no Poco): (a) rastreio perdido: ORB em todo quadro + vistas sintéticas do cadastro (`makeSynthKeys`, 9 giros yaw/pitch/zoom, chaves permanentes) + relocalização absoluta sem a guarda de deformação vs pose velha (`RELOC_INLIERS` 40, `poseOk`). Causa do "campo escorrega" após levantar/girar rápido: ORB falhava com a vista nova, 1 tentativa a cada 4 quadros e `deformOk` ainda exigia 5 confirmações = 16 quadros (4 s) com a grade no lugar errado. Banco `--salto 10:30:-15:80:1.5` quadros parados 23 → 5; `--fps 2 --vel 3` erro máx 79,9 → 8,8 mm; custo no cadastro +200 ms no PC. Salto extremo (az+40°, el−20°) ainda leva ~10 quadros. (b) perdido ≥ 3 leituras: monstros e grade esmaecem (`AR3D.setDim`) + aviso. (c) remoção: casa lida como vazia → `findCard` na hora (2 confirmações, 120 ms); antes rodízio 250 ms entre 5 monstros × 3 confirmações ≈ 3,75 s; e `AR3D.remove(k, true)` (sem animação Destroy, que prolongava o monstro na tela). Headless: monstro some ~250 ms após o 1º pedido. (d) defesa: monstro sempre de lado (`rotY` 3π/2) mesmo com clipe Defense (headless: Drake deitada → Defense_Idle, rotY 4,712). (e) giroscópio plano B: Generic Sensor API (`RelativeOrientationSensor`) se os eventos vierem vazios; quaternion↔Euler conferido no Chrome com sensor emulado (dot 1,0000). "sensor manda vazio" também aparece no Chrome headless sem sensor: NÃO é prova de bloqueio do Brave. Status mostra "Sensor API: <estado>" e "ajuste NN%" (correlação cadastro×quadro; só diagnóstico, não separa bem pose certa/errada na simulação).
- v1.14.1: arte da C101 trocada pela da foto do usuário (oficial dava 5–8 pontos, mínimo 10; limite 6 daria falso positivo: zonas vazias chegam a 7–11 pontos; tolerância do grupo de deslocamento menor não ajuda os fracos).
- v1.14: biblioteca `web-ar-teste/modelos/` (18 .glb de "animados cd", 69 MB) + `lista.json` (id, arquivo, passcode, hash) gerada por `tools/models/add_models.py PASTA [--carta arq=PASSCODE]`; `ar3d.js` baixa só quando a carta aparece e guarda no Cache Storage (chave com hash; headless: 2ª abertura sem rede); não pré-carrega mais nada. Link do XR só aparece se `immersive-ar` suportado (headless com XR simulado: aparece; sem/iPhone: não). iPhone = rastreio próprio (Safari sem WebXR AR).
- v1.13 (estabilidade): causa raiz = guarda de deformação comparava com o quadro anterior (área/proporção ≤ 15%) e travava a grade quando o celular aproximava/girava rápido ("parado" + quadro de partida velho → fluxo falha → só ORB salvava); quadro com muitas casas mudando (borrão) jogava fora a pose. Agora: `poseOk` (K⁻¹·H em mm: colunas mesmo tamanho e perpendiculares, comparado ao cadastro) + salto ≤ 60%; quadro borrado mantém a pose e só ignora as casas. Banco `tools/ar-bench/bench.js FOTO [pasta] --fps --vel --seg [--salto T:daz:del:dd[:dur]] [--oclusao T:dur]` (câmera virtual 6 DoF, borrão, ruído; mede mm nas casas de monstro). 3 fps vel 2: erro médio 29 → 6,7 mm, p95 97 → 7, máx 121 → 7,6; 2 fps vel 3: 52 → 9,4 mm. Erro restante ≈ cadastro (6,6 mm).
- v1.12: Xyz Remora no índice pela foto do usuário (`add_cards.py --img/--name/--type`; passcode agora número): reconhecida em print do app (26 × 1); Shark Drake (print) 76 × 2. Carta achada: bordas sem o verso impresso (≤ 12 mm do cadastro) → senão diferença. Conferência de posição a cada 0,25 s sem exigir imagem parada; 3 conferências sem carta → monstro sai (headless 1,8 s). Headless: Drake deitada fica em Defense_Idle (30 s).
- v1.11.2: `bahamut_shark` (440556) na config; modelo carregado com o nome da carta ("Bahamut_Shark.glb") liga sozinho (`AR3D.hasModel`); `ar3d.js` importava `modelos-config.js?v=1.9` (cache) e o worker baixava `cartas-indice.json` sem versão: agora com a versão. Headless: arquivo Bahamut_Shark.glb + Bahamut reconhecida → Idle.
- v1.11.1: Menu → "Gravar diagnóstico (20 s)" baixa .json com quadros de 800 px (JPEG), respostas do worker, cadastro, ids e eventos do sensor (headless: 192 quadros, ok); rastreio perdido não troca o quadro de partida do fluxo e tenta `refAlign` a cada quadro; ORB a cada 4 quadros perdidos. v1.11 no Poco: 1,7 leituras/s, 256 ms, "parado", grade deslocada, giroscópio 102% (não liga).
- v1.11 (após teste da v1.10.4 no Poco/Chrome: DEF nunca, grade derivando com o tempo, giroscópio desligado 6×7):
  - Carta achada 1º pela DIFERENÇA com a vista de cima da casa vazia do cadastro (`findCardByDiff`, `refTop`); bordas (`findCardNear`) só como plano B e rejeitando o que já existia no cadastro (`refFrame`): o verso impresso em cada casa do tapete passava por carta em pé. Teste com fotos reais (carta colada): em pé → ATK, deitada → DEF, vazia → nada; foto real 695ffa12 → 4aec2a9f: Big Jaws deitada → DEF.
  - Anti-deriva: a cada 3 leituras, quadro do cadastro entortado para a pose atual + fluxo (`refAlign`). Simulação 400 quadros: erro médio 1,67 → 0,11 px.
  - Giroscópio: começa desligado e se calibra no aparelho (atraso −60…120 ms × sinais dos eixos × inverso; liga se erro < 75% do "parado"). Teste com sensor atrasado 60 ms e eixo trocado: acha 60 ms, erro 9%.
  - Worker carrega `mat.js` com a mesma `?v=` (antes ficava preso no `mat.js?v=1.9` do cache).
  - Carta não reconhecida: nada por padrão. Confirmação de casa por tempo (0,4 s).
- v1.10 (após teste da v1.9 no Poco: 2–6 leituras/s, grade entortando ao levantar, monstro grande, "?" em casas vazias, giroscópio inativo):
  - Fluxo só com cantos/meios das molduras (cantos fortes só se falhar); aceita com ≥ 20 pontos e ≥ 60% concordando; ORB a cada 15. Worker no PC: 26 → 14 ms/quadro; erro na simulação 1,5 px (antes 0,5).
  - Tamanho: metros por casa = `PITCH_MM` medido; caixa do monstro animado (6 momentos do Idle); pé = 1,0 carta, altura ≤ 9 cm. Drake Shark: 5,5 × 5,8 × 8,6 cm (headless).
  - Casa mudou sem carta achada → não invoca (sem "?").
  - Status: tempo da visão e "SEM giroscópio".
- v1.9 (campo mais fixo e sem travar, sem ARCore):
  - `vision-worker.js`: toda a visão (rastreio, casas, identificação, ATK/DEF) num Web Worker (OpenCV próprio); `app.js` manda `ImageBitmap` (800 px; alta resolução só para identificar) e recebe resultados. Medido (headless, 40 s): visão na linha da tela 14,8 s → 0,4 s; maior parada 125 → 18 ms.
  - Rastreio: `flowTrack` (Lucas-Kanade, cantos/meios das casas + `goodCorners`, ida e volta ≤ 1 px, RANSAC) desde o último quadro aceito, com a previsão do giroscópio; ORB a cada 10 quadros (ou se o fluxo falhar) corrige a deriva; guarda de deformação e cartas como antes. Simulação com a foto real girando até 8°: erro médio 0,5 px, pior 0,7 px, 27 ms/quadro.
  - `gyro.js`: orientação (convenção DeviceOrientationControls) → `rotH` (K·R·K⁻¹); a pose mostrada a cada quadro da tela = última leitura + giro desde ela, no horário do quadro mostrado (`requestVideoFrameCallback`); horário das amostras = `performance.now()` (o `timeStamp` do evento não batia). Desliga sozinho se prever pior que a câmera (`Gyro.check`). Teste na página com eventos simulados: deslocamento igual à conta.
- v1.8: Modo óculos na página normal (`drawHeadset`: metade central do recorte da tela em cada olho, `?olhos=N`; toque sai). `xr.html`/`xr.js`: modo AR WebXR (hit-test + camera-access + âncora; cadastro numa vista de cima em escala real 1,25 mm/px; grade projetada pela pose a cada 150 ms; modo óculos próprio). **Poco X6 Pro não tem ARCore: `xr.html` não abre nele.** `ar3d.js`: `initXR`, `setGridXR`, `setBoardMatrix`, `setAnchorLocal` (monstros num grupo `board`).
- Testes v1.8: matemática do XR com câmera simulada (projeção 0,00 px; fixando a 42–60 cm, casas a ≤ 1,9 mm; a 27 cm, 21 mm); `xr.html` carrega sem erros (sem XR no headless); modo óculos com foto real (Chrome headless). XR nunca rodou num aparelho.
- v1.7 no disco, sem commit:
  - "Analisar tapete" com celular baixo/perto: `registerAuto` endireita o quadro pela inclinação (`tiltRectifier`, K·R·K⁻¹; sensor + 90/62/52/44/37°) antes de `registerNearHalf`; casas fora da imagem só desempatam a coluna; empate → `monsterSpread` (as 5 Zonas de Monstro têm a mesma cor).
  - Zonas do Pêndulo (ST_1/ST_5): só carta de Pêndulo invoca (sempre ATK); magia/armadilha ou carta não reconhecida ali não invoca nada. Tipo vem de `cartas-tipos.json` (gerado por `tools/card-data/build_card_types.py` a partir de `data/decks` + `data/cards/initial_set.json`). Deck Shark atual não tem Pêndulo.
  - Escala real das casas: `fieldPitchMM` (moldura detectada ≈ 55 × 79 mm no tapete do responsável → passo ≈ 80 × 90 mm; virtual = 72 × 102) → `setPitchMM`. Antes era fixo 72 × 102 e a carta deitada era descartada por tamanho.
  - Identificação 1º pela arte recortada na posição fixa dentro da carta (`identifyCardArt`, `ART_BOX`, 0°/180°; nota = maior grupo de correspondências com o mesmo deslocamento ≤ 70 px; aceita ≥ 10 pontos e 3× o 2º; casa vazia dá até 7), testando a medida e o tamanho nominal encostado em cada lado (`cardVariants`); depois pela carta inteira; depois pela casa.
  - ATK/DEF ao girar a carta (casa continua ocupada, nada avisava): `checkPositions` a cada 0,5 s confere 1 casa com monstro (rodízio), 2 leituras iguais e casa parada → `AR3D.setPosition`; refaz o molde da carta. `track[k].pos` guarda a posição atual.
  - Câmera parada (`fixedCam`), guarda de deformação (`quadDeform` > 15%), `findCardNear` → `def`, posição pela carta (`cardPosition`).
  - AnimationMixer Summon → Defense → Defense_Idle; saída por crossfade para Idle; sem Defense → gira 90°.
  - `modelos-config.js`: 8 modelos animados novos com passcode (do `cartas-indice.json`, carta deduzida pelo nome do arquivo); `canonicalId` ignora `_vN`/` vN`. Scripts com `?v=1.7` (cache do celular).
- Testes da v1.7 (fora do celular): cadastro em 9 vistas simuladas (60–27 cm, de lado, girado) + 2 fotos reais do tapete do usuário (inclinadas, Campo/Cemitério cortados): todos certos. Chrome headless com a foto real como câmera: cadastro 2,5 s, carta deitada na M3 → DEF → Abyss_Shark em Defense_Idle; Zona do Pêndulo: carta desconhecida e magia não invocam, Pêndulo invoca (reconhecimento simulado).
- Foto real do usuário (carta deitada Drake Shark na M3, 1920×1080): v1.6 não achava a carta (escala) e a casa dizia ATK; v1.7 acha (59 × 86 mm, def), reconhece pela arte (17 pontos) e o drake_shark_v1 fica em Defense_Idle (Chrome headless, foto como câmera).
- v1.7.3 (Chrome headless, foto real e versões giradas no plano do tapete): deitada p/ esquerda → DEF; em pé → ATK; deitada p/ direita → DEF; em pé → ATK; entrar já deitada p/ direita → reconhecida e DEF. As imagens giradas são reamostradas (piores que uma foto real).
- Não testado no celular: v1.11 (v1.10.4 testada: ver v1.11) (o usuário testou a v1.8 no Poco: melhorou de perto; animações travavam às vezes; campo ainda mexia ao mover o celular).

## Erros a não repetir
- Tapete com verso de carta impresso em cada casa (~60×80 mm): busca por bordas acha "carta" em casa vazia; usar diferença com o cadastro.
- Todo import/fetch precisa da mesma `?v=` (worker, `ar3d.js` → `modelos-config.js`, `cartas-indice.json`): cache do celular.
- Modelo novo sem `passcode` em `modelos-config.js` não liga à carta (Bahamut): nome do arquivo = nome da carta agora basta.
- Visão no laço de desenho trava as animações: manter no worker.
- `timeStamp` de `deviceorientation` pode não estar na base do `performance.now()`.
- Mesa lisa/escura: ORB falha (pouca textura); não depender dele.
- `cardQuad` já saiu espelhado (arte nunca batia).
- Recortar a CARTA, não só a casa (casa deslocada = nome errado).
- Celular baixo: carta parece quadrada; não filtrar 59:86 na imagem.
- Não buscar arte no quadro inteiro (só ruído).
- Moldura impressa do tapete (~69×100 mm) não é carta (aceitar 50–67 × 76–95).
- Foto perto com reflexo: "Analisar tapete" falha; saturação e ORB no tapete aprendido não resolveram.
- Cadastro do tapete com celular inclinado: casas achatadas na imagem (proporção e direção erradas); sempre endireitar pela inclinação antes de procurar casas.
- Penalizar casas fora da imagem desloca a grade 1 coluna quando o campo não cabe na tela.
- Medidas em mm fixas (72 × 102) erram em tapete maior: medir o passo pelo cadastro.
- Posição ATK/DEF pela forma da casa (`readZone`) erra com carta deitada em perspectiva; usar a carta achada.

## Próximos passos
- Usuário: imprimir `marcadores-imprimir.pdf` em 100%, 6–10 marcadores em volta do tapete (fixos), app 0.3 → Menu → "Teste de marcadores" → aprender → terminar → mover em ângulos/distâncias/rápido/mão na frente → "Gravar 15 s" → enviar o .json. Analisar: `node tools/markers/analisa_gravacao.js ARQ`.
- Se o campo ficar fixo no Poco: integrar (cadastro do tapete liga layout→grade; leitura de casas e identificação usam a pose dos marcadores; desenho síncrono no app; refazer a medida de casas vazias com a pose nova).
- Antigo (antes dos marcadores): v1.14.2 no Poco; .json de "Gravar diagnóstico".
- Reconhecimento fraco = arte oficial pouco parecida com a câmera: acrescentar a arte pela foto do usuário (`add_cards.py --img`), não baixar o mínimo (10).
- Estabilidade: reduzir erro do cadastro (6,6 mm no banco); conferir `poseOk` contra grade torta (não testado); atraso da tela sem giroscópio (pose chega 100–250 ms depois do vídeo).
0. Pedir ao usuário o .json de "Gravar diagnóstico" e reproduzir no Node (quadros + `reg`) para achar por que o rastreio se perde no Poco.
1. Usuário testa v1.8 no Poco: Analisar tapete de perto, carta deitada/girar, modelos via "Carregar meus modelos", Modo óculos. Se ok: merge no `main` e Pages de volta para `main`.
   - Campo fixo de verdade/andar em volta no Poco (sem ARCore): só com rastreio próprio (sem WebXR) ou outro aparelho; Quest 3 (Unity) é o alvo final.
2. Carta nova sem internet: foto nítida da carta → recortar a arte → `add_cards.py PASSCODE --img P=arte.jpg --name "P=Nome" --type "P=Effect Monster"`.
3. Depois: Zonas de Monstro Extra; PV na página; ataque com alvo; magias/armadilhas; sincronizar 2 celulares.
