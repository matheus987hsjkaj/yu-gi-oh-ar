# Yu-Gi-Oh! AR — contexto para o Claude (lido automaticamente em toda conversa nova)

## Regras de trabalho (do usuário)
- Responder em **português**, curto e direto. O usuário escreve informal e abreviado.
- **Economizar tokens ao máximo**:
  - não reler arquivos inteiros; usar `grep -n` e `sed -n 'X,Yp'`;
  - não repetir o contexto nem fazer resumos longos;
  - testar com scripts pequenos.
- **Quando a conversa ficar longa:**
  - atualize a seção "Estado atual" deste arquivo e faça commit e push;
  - avise o usuário: **"abra uma conversa nova"**. O Claude não troca de conversa sozinho.
- Nunca inventar resultado de teste. Ferramentas gratuitas (orçamento zero).
- Não expor chaves de API.
- Não usar modelos extraídos de jogos oficiais.
- E-mail e fotos pessoais fora do repositório.
- Commit e push só com o projeto testado. Trabalho não testado vai num branch `wip-*`, nunca no `main`.

## O projeto
AR de Yu-Gi-Oh! com cartas físicas na mesa e monstros 3D em cima delas.
- Hoje: página web, **sem regras de jogo**. O estado vem da câmera, os pontos de vida da calculadora; comandos de voz depois.
- Final planejado: Unity 6 e Meta Quest 3.
- Celular do usuário: **Poco X6 Pro**. Sem ARCore, só a "camera 0" no navegador (Brave).
- PC do usuário: Xeon, RX 5700, 32 GB, sem CUDA.
- Repositório: github.com/matheus987hsjkaj/yu-gi-oh-ar (o `main` é publicado no Pages).
- Site: https://matheus987hsjkaj.github.io/yu-gi-oh-ar/web-ar-teste/
- Calculadora de pontos de vida: `apps/calculadora-pv/` (também é artifact no claude.ai).

## Arquivos principais (`web-ar-teste/`)
- `mat.js`: visão computacional com OpenCV.js 4.10. Scripts globais, sem módulo ES. Contém:
  - `findCandidates`: retângulos de carta;
  - `registerNearHalf`: "Analisar tapete";
  - `registerFromH`: campo virtual;
  - rastreamento ORB com quadros-chave (`trackFrame`/`acceptKey`);
  - `readZone`: leitura da zona por patch comparado com a zona vazia;
  - `identifyCard`: índice ORB das artes, RANSAC, aceita com ≥ 12 pontos e 2º ≤ 1º/2.
- `app.js`:
  - câmera, menu, modo campo virtual (`vf`, `vfH`);
  - `processFrame`: rastreia → lê as zonas → confirma por quadros parados → `onZoneChange`;
  - `identifyZone`.
- `ar3d.js`: three.js 0.160.
  - `setGrid` / `updatePose(Hg)`: câmera a partir da homografia, FOV fixo de 68°, zonas reancoradas por raio-plano;
  - `summon` / `summonLabel`.
- `modelos-config.js`: escala e código de cada modelo (big_jaws ×0.55, nash_knight ×1.8, buzzsaw ×0.7, abyss ×1.0).
- `cartas-indice.json`: artes das 46 cartas do deck Shark. Gerado por `tools/card-data/build_art_index.js`.
- Os modelos `.glb` ficam fora do git (`content/modelos-teste/`, no `.gitignore`). O usuário carrega pelo celular.
- Relatórios de experimentos em `docs/fase3/`. Decisões (ADR 0001–0021) em `docs/decisoes/`.

## Como testar (no contêiner da nuvem)
- Servidor: `python3 -m http.server 8766`, rodando na raiz do repositório.
- Playwright Chromium com câmera falsa: `--use-file-for-fake-video-capture=x.mjpeg`.
  - O vídeo precisa ser yuvj420p e roda a 30 fps.
  - Os scripts de teste ficam no scratchpad (`pw_vf.js`, `t_ancora.js` = teste sintético da carta-âncora) e podem ter sumido. Recriar curtos.
- Testes da visão em Node: `require('lib/opencv-4.10.0.js')` + `require('mat.js')`.

## Estado atual (2026-11-28)
- **`main` = v1.6** (no ar): "Fixar campo" ENCAIXA a grade nas molduras do tapete (`snapGrid` em `mat.js`: vista de cima, busca deslocamento/giro/escala pelas bordas orientadas das 14 molduras, depois cada casa ±12 mm e homografia nova; ~1,3 s no PC). Só aceita com nota ≥ 35 (tapete 50–93; mesa lisa 10–18). Corrige até ~meia casa: a coluna certa depende do posicionamento à mão. Testado em Node nas 3 fotos e no navegador com a foto 3 como câmera. Foto 3 (perto, reflexo): "Analisar tapete" FALHA (retângulos não aparecem; saturação adicionada em `findCandidates` não resolveu); ORB contra tapete aprendido também falhou (8 pontos). Teste de "coluna deslocada" no encaixe não discrimina (<9%), removido.
- v1.5: inclinação do campo virtual pelo sensor (`deviceorientation`, `cameraTiltDeg` = asen(cos β·cos γ), vale em retrato e paisagem; mexer no controle à mão desliga o sensor). Testado no navegador do PC com câmera falsa (canvas) e eventos simulados: 46° esperado = 46°; fixar campo e leitura das 14 zonas na mesa lisa sem "Perdi o tapete". Não testado no celular. Giro da câmera em torno do próprio eixo (roll) não é usado.
- v1.4: campo fixo/suporte. Teste sintético em Node: na mesa lisa o rastreador ORB falhava em 50 de 50 quadros → a página parava de ler zonas ("Perdi o tapete"). Agora `proposeTracking` mantém a grade (`lastHtrack`) se o rastreio falha, ou se é fraco (< 40 pontos) e mexeria < 4 px; as cartas seguem corrigindo via `gOff`. Com tapete e câmera parada o tremor já era 0,2 px. Não testado na página/celular.
- v1.3: identificação ~590 → ~80 ms (Node). A busca das artes deixou de ser BFMatcher (540 ms) e virou LSH em JS (`buildLSH`/`lshMatch` em `mat.js`: 16 pedaços de 16 bits + 1 bit trocado; acha 96% dos mesmos pares; Big Jaws 39 pontos, casas vazias 0). Nova tentativa de identificar a cada 250 ms (era 500).
- v1.2 testada em Node com 2 fotos reais do usuário (tapete HERO, Big Jaws na M3):
  - `fitHalf` testa delta ±1 e ajuste com/sem cantos das zonas; fica com o que concorda com a direção das zonas (foto perto/girada saía torta).
  - `cardQuad` saía ESPELHADO (arte nunca batia). Corrigido: Big Jaws 41 pontos pelo recorte da carta (30 pela casa).
  - `findCardNear` aceita só 50–67 × 76–95 mm (a moldura impressa do tapete dava ~69 × 100). `identifyZone`: se o recorte da carta falha, tenta pela casa; só ancora se a carta deu a identificação.
  - Fotos do usuário: fora do repo (uploads da conversa). Teste: `t_real.js` no scratchpad.
- v1.1: a carta vira âncora (branch `wip-carta-ancora` mesclado).
  - v1.0: menu → "Campo virtual (sem tapete)" (arrastar, Distância/Girar/Inclinação, "Fixar campo"); botão "Analisar tapete".
- **Teste do usuário na v1.0** (prints do celular): ruim.
  1. Campo virtual na mesa lisa e escura: a grade escorrega, porque há pouca textura para o ORB.
  2. O tapete analisado também fica desalinhado e escorrega.
  3. Big Jaws não foi reconhecido. Outras cartas viraram "Number 32" / "C101" (nomes errados).
- **Diagnóstico** (testado nos prints):
  - Com o recorte certo em volta da carta, a identificação funciona: Abyss Shark 18 pontos; Big Jaws 8 pontos, com a sobreposição verde por cima.
  - A falha vem do recorte pela *casa* deslocada.
  - Com o celular baixo, a carta aparece quase quadrada, então o filtro de proporção 59:86 na imagem falha.
  - Busca da arte no quadro inteiro: só ruído. Não usar.
- **v1.1 — carta como âncora.** Testado só em Node com cena sintética (cartas desenhadas, mesa escura): carta achada com erro < 1 mm e 0,5°, cantos ≤ 1,4 px, celular baixo e alto, grade deslocada até 0,45 casa; correção `gOff` com deriva de 0,02 casa/quadro: erro máx. 1,2 mm (sem correção, 70 mm). A página carrega sem erro de JS. NÃO testados: fluxo com câmera na página e identificação com artes reais. Limite: carta a mais de 55 mm do centro da zona é ignorada (~0,5 casa de deriva).
  - `mat.js`: `rectify` (vista de cima em mm pela homografia), `findCardNear`, `cardQuad`, `cardTemplate`, `trackCard` (matchTemplate na vista de cima).
  - `app.js`:
    - `identifyZone` acha a carta perto da zona, recorta a CARTA e identifica;
    - guarda o modelo da carta em `cards[k]`;
    - `proposeTracking` segue as cartas e corrige a deriva da grade com `gOff` (passo limitado a 0,25 casa, ganho 0,7, só com score ≥ 0,6).
  - `ar3d.js`: `setAnchor(k,[gk,gr])`, para o monstro ficar no centro real da carta.
- **Em andamento v1.7 (não implementado):** fixedCam + guarda de deformação (área/proporção >15% → mantém H) + botão "Câmera parada"; defesa: `findCardNear` aceita carta deitada (def:true), AnimationMixer Summon/Idle/Defense/Defense_Idle; modelos em Downloads\Modelos 3D\animados (nunca no repo).
- **Próximo passo:**
  1. Usuário testar a v1.6 no celular (campo virtual → ajustar mais ou menos → Fixar campo). Ele reclamou (v1.2): reconhecer demora (v1.3 ataca isso); campo demora a sincronizar; "Fixar campo" ruim. Quer suporte MAIS PERTO da mesa (talvez não caibam as 14 casas na imagem → "Analisar tapete" precisa delas).
  2. Pedir ao usuário fotos pelo botão "Salvar foto p/ diagnóstico" (quadro cru da câmera, sem sobreposição) ou um vídeo curto, para testar com dados reais.
- **Depois:**
  - ler as Zonas de Monstro Extra;
  - pontos de vida dentro da página de AR;
  - ataque com alvo;
  - efeitos de magias e armadilhas;
  - sincronizar dois celulares (cada um cuida da sua metade);
  - mais modelos 3D (o usuário faz).
