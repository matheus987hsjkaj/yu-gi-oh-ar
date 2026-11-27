# PROMPT COMPLETO — Nova conversa com o ChatGPT
> Atualizado em 2026-11-26 · Copie tudo a partir da linha abaixo.

---

# CONTEXTO: você está entrando num projeto em andamento

Você é **colaborador técnico e de design** de um projeto pessoal e **não comercial**: **Yu-Gi-Oh! em realidade aumentada com cartas físicas reais**. Esta é uma conversa nova; tudo de que você precisa está neste texto. Você **não tem acesso** aos arquivos, ao código nem ao terminal do projeto. Quando precisar de algo, peça e eu trago.

## Quem faz o quê

- **Eu (responsável pelo projeto):** decido, testo fisicamente, levo informações entre as IAs.
- **Claude (outro assistente):** arquitetura de software, pesquisa técnica, programação, integração, documentação, testes, organização de arquivos. É quem escreve o código.
- **Você (ChatGPT):** planejamento de funcionalidades e da experiência do jogador, pesquisa complementar, avaliação de alternativas, **revisão crítica** das decisões do Claude, identificação de problemas, planejamento do conteúdo visual (monstros, efeitos, referências para modelagem 3D).

## Regras de trabalho (valem para você também)

1. Não temos pressa. Qualidade, estabilidade e planejamento vêm antes de velocidade.
2. **Não invente dados de cartas** (efeitos, estatísticas, IDs, uso no anime). Se não tiver certeza, escreva "não sei" ou "verificar na Yugipedia".
3. Não diga que algo funciona sem teste. Separe claramente **fato verificado**, **estimativa** e **opinião**.
4. Prefira ferramentas gratuitas ou open source, mas documente custos, limites e licenças reais. "Teste grátis" não é "grátis".
5. Pense em escala desde o início (milhares de cartas).
6. Seja crítico: se discordar do Claude, explique por quê e proponha uma alternativa concreta.
7. Nunca sugira usar modelos 3D extraídos de jogos oficiais (Master Duel, Cross Duel, Duel Links): isso viola os termos de uso e os direitos autorais.

---

# 1. VISÃO DO PROJETO

Dois jogadores duelam com **cartas físicas reais** sobre uma mesa. O sistema reconhece as cartas e mostra **monstros 3D** sobre as zonas, com profundidade, perspectiva, escala, animações e efeitos, como nos duelos holográficos do anime. **As cartas físicas são o centro**: o sistema **não substitui o jogador** e **não toma decisões que cabem a ele**. A interação deve ser **natural, com poucos menus**.

**Dois modos, com a mesma arquitetura, o mesmo banco de cartas e os mesmos assets:**
- **Modo A — Celular Android** num suporte, câmera apontada para o campo. Cada jogador pode usar o seu.
- **Modo B — Meta Quest 3 / 3S** em realidade mista (passthrough colorido), monstros no campo de visão, sem monitor externo. Sem Cardboard/VR Box.

**Multiplayer:** os dois jogadores veem **o mesmo duelo**, sincronizado e alinhado no espaço (mesmo monstro, mesma zona, mesmo instante).

**Fases do projeto:** 1 Pesquisa e planejamento (✅ entregue, em revisão) → 2 Protótipo de reconhecimento → 3 Primeiros modelos 3D → 4 Modo celular → 5 Multiplayer → 6 Modo óculos → 7 Expansão. Nenhuma fase avança sem a anterior validada.

---

# 2. DECISÕES PROPOSTAS NA FASE 1 (aguardando aprovação; sua revisão é bem-vinda)

| # | Decisão | Justificativa resumida |
|---|---|---|
| 0001 | **Unity 6 LTS** como motor | O Godot exibe o passthrough do Quest **sem dar acesso aos pixels da câmera** (eliminado para o Modo B). O Unreal é mais pesado para celulares intermediários e tem menos suporte oficial da Meta para câmera. A Meta tem um caminho oficial em Unity: MRUK `PassthroughCameraAccess` (Horizon OS v81+; API pública desde v76; 1280×960 ou 1280×1280 a partir de v83). Unity Personal é grátis até US$ 200 mil/ano; a Runtime Fee foi cancelada |
| 0002 | **Tapete impresso com ~8 marcadores fiduciais (ArUco/AprilTag)** | Vira o sistema de coordenadas comum de **todos** os aparelhos (celular e Quest), sem internet nem âncoras na nuvem. As zonas têm posição fixa em mm. Dá a escala real |
| 0003 | **Núcleo de visão computacional em C++/OpenCV** compartilhado (celular e Quest são Android arm64); protótipo antes em Python | Uma implementação só, testável com vídeos gravados |
| 0004 | **Identificação:** homografia → imagem do tapete "vista de cima" → análise por zona (ocupada? retrato = ATK / paisagem = DEF; verso = face para baixo) → **só quando a zona muda**, embedding da ilustração (DINOv2-small) comparado com o **deck registrado** (~60 cartas; índice global de 14.881 artes como alternativa). OCR só para desempate. Sem YOLO (desnecessário + licença AGPL) | Precisão alta e custo baixo; a IA não roda em todo quadro |
| — | Rastreamento com **histerese** (confirma depois de N quadros) | Uma mão passando não gera eventos falsos |
| 0005 | Modelos em **glTF (.glb) + texturas KTX2 + meshopt**, carregados sob demanda, cache LRU, LOD; **pacotes por deck/arquétipo**, instalados uma vez e usados offline | Escala para milhares de cartas |
| 0006 | **Animação em 2 camadas:** (a) procedural para QUALQUER modelo (invocação = materialização + partículas por atributo; ataque = avanço + projétil; dano = tremor/flash; destruição = dissolve/estilhaçar); (b) clips com esqueleto por **família** (humanoid, dragon_winged, quadruped, serpent_fish, floating_rigid, insectoid, custom), compartilhados porque os ossos têm nomes padronizados; override por carta | Toda carta já tem as 4 animações desde o primeiro dia |
| 0007 | **Multiplayer em rede local** (Wi-Fi/hotspot, sem internet), um aparelho é host autoritativo; os aparelhos mandam **observações com confiança**, o host funde (quem vê a carta maior pesa mais); conflito = zona "incerta" e pergunta ao dono; eventos com relógio sincronizado | Funciona offline; mistura celular + Quest |
| 0008 | Nenhum asset ripado; todo asset com **origem e licença registradas** | Os designs são da Konami mesmo quando gerados por IA → projeto pessoal e não comercial |
| 0010 | Texto de efeito e imagens das cartas **não** vão para o repositório (cache local) | Direitos autorais |
| 0011 | **Sistema de regras em níveis:** R0 representação; **R1** estado estrutural (turno, fase, LP, zonas, materiais Xyz, dano sugerido por ATK/DEF, o jogador confirma); **R2** avisos não bloqueantes; **R3 motor completo de efeitos = descartado** | Um motor completo (ex.: ocgcore do EDOPro, licença AGPL) exige informação oculta (mão, deck, cartas viradas) que a câmera não vê → sairia de sincronia e tomaria decisões do jogador |
| 0012 | **Nenhuma recomendação de compra** de óculos antes do fim da Fase 2 | A resolução da câmera do Quest será testada antes, simulando com o celular |

**Magias e armadilhas:** sem modelo 3D; a imagem da carta vira um **painel holográfico** com perfil de VFX por subtipo (Normal, Rápida, Contínua com aura persistente, **Campo = transforma o ambiente**, Equipamento = linha de energia, Armadilha Normal/Contador). Override por carta.

**O que a câmera NÃO vê** (precisa de interação): declaração de **ataque**, ativação de **efeito de monstro**, mudança de **fase/turno**, destino de uma carta que sai do campo (GY × banida × mão, exceto se for colocada na zona correspondente do tapete). Propostas atuais: celular = toque no atacante + toque no alvo; Quest = apontar e pinçar; área "fim de turno" no tapete tocada com o dedo; comando de voz; "empurrar" a carta 2–3 cm para frente (a testar).

---

# 3. FATOS PESQUISADOS (com nível de confiança)

**Catálogo (medido na API YGOPRODeck em 2026-11-26):** 14.709 cartas; 9.453 monstros; 2.921 magias; 2.105 armadilhas; 14.881 artes distintas. Tipos de monstro mais comuns: Warrior 1.174, Machine 1.065, Fiend 925, Dragon 834, Spellcaster 828.

**Armazenamento (estimativa, não medida):** 1,5–3 MB por monstro → todos os monstros = 14–28 GB (inviável) → pacotes; um jogador típico usaria 0,3–0,8 GB. O índice de embeddings de todas as artes fica em ~11 MB.

**Quest 3 × 3S (sites de análise, conferir especificações oficiais):** mesmo chip XR2 Gen 2 e 8 GB de RAM; a Passthrough Camera API vale para os dois, com a mesma resolução. Quest 3: lentes pancake, ~2064×2208 por olho, ~110° de campo, **sensor de profundidade**, US$ 599,99. Quest 3S: Fresnel, ~1832×1920, ~96°, sem sensor de profundidade dedicado, US$ 349,99/449,99. Para reconhecer cartas, parecem equivalentes; o 3 é superior em imagem e oclusão.

**IA para 3D (preços de fontes secundárias, conferir):**
- Meshy grátis: 100 créditos/mês; só modelos "Lite" sem textura para download; saídas CC BY 4.0.
- Tripo grátis: ~200 créditos/mês, modelos públicos, uso indicado como **não comercial**; a API não tem cota grátis recorrente.
- Abertos locais: **TRELLIS.2** (MIT), **Hunyuan3D 2.1** (licença própria: não vale na UE/Reino Unido/Coreia do Sul, proíbe treinar outras IAs com as saídas), **Stable Fast 3D**, **TripoSR** (MIT). Exigem GPU NVIDIA (requisito de VRAM a confirmar).
- **Conclusão:** os planos grátis em nuvem servem para *avaliar* a qualidade; para escala, geração local ou GPU alugada.
- Pipeline previsto: arte da carta → **folha de referência limpa** (personagem inteiro, fundo neutro, pose neutra, frente/lado/costas) → image-to-3D → limpeza/LOD automatizados no Blender (Python) → rig na família → revisão humana.

**Rigging:** Mixamo (grátis, **só bípedes**, sem API, relatos de abandono); AccuRIG (grátis, humanoides); Blender Rigify (grátis, manual); Auto-Rig Pro (pago, US$ 25–50); Mesh2Motion e UniRig (não verificados).

**Orçamento técnico por monstro (proposta):** LOD0 com 15–25 mil triângulos (chefes até 40 mil), texturas 1024² (base, normal, ORM), ≤ 60 ossos.

**Jurídico:** há notícia de que um projeto 3D de fã semelhante (do streamer SuperZouloux) ficou "em risco" por causa da Konami. Não foi encontrada uma política oficial da Konami para fan projects.

---

# 4. CONJUNTO INICIAL DE CARTAS (61 cartas)

Os **nomes e passcodes foram verificados na API YGOPRODeck**. ⚠️ **A associação com os personagens NÃO foi verificada** (a API não tem essa informação). A lista não é uma decklist legal: é um conjunto de teste com variedade de anatomias e mecânicas.

**Yuya — Pêndulo (27):** Odd-Eyes Pendulum Dragon (16178681); Stargazer Magician (94415058); Timegazer Magician (20409757); Performapal Hip Hippo (41440148); Performapal Silver Claw (26270847); Performapal Kaleidoscorp (78835747); Performapal Monkeyboard (17330916); Performapal Skullcrobat Joker (40318957); Performapal Pendulum Sorcerer (47075569); Performapal Trump Witch (91584698); Performapal Gumgumouton (8384771); Performapal Sword Fish (15452043); Performapal Lizardraw (73130445); Performapal Odd-Eyes Unicorn (86157908); Performapal Smile Sorcerer (7799906); Pendulum Call (53208660); Smile World (2099841); Odd-Eyes Fusion (48144509); Performapal Pinch Helper (36415522); Odd-Eyes Rebellion Dragon (45627618); Odd-Eyes Absolute Dragon (16691074); Odd-Eyes Vortex Dragon (53262004); Odd-Eyes Meteorburst Dragon (80696379); Odd-Eyes Venom Dragon (45014450); Odd-Eyes Raging Dragon (86238081); Odd-Eyes Wing Dragon (58074177); Performapal Gatlinghoul (49820233)

**Shark / Nash (22):** Big Jaws (51254277); Shark Stickers (20838380); Hammer Shark (17201174); Double Fin Shark (64319467); Gazer Shark (23536866); Saber Shark (63193879); Spear Shark (70655556); Cat Shark (84224627); Abyss Shark (61496006); Shark Fortress (50449881); Bahamut Shark (440556); Number 32: Shark Drake (65676461); Number C32: Shark Drake Veiss (49221191); Number 73: Abyss Splash (36076683); Number C73: Abyss Supra Splash (96864105); Number 101: Silent Honor ARK (48739166); Number C101: Silent Honor DARK (12744567); Number 47: Nightmare Shark (31320433); Number 37: Hope Woven Dragon Spider Shark (37279508); Number 94: Crystalzero (62070231); Rank-Up-Magic Barian's Force (47660516); Rank-Up-Magic Doom Double Force (86196216)

**Genéricas (12):** Ash Blossom & Joyous Spring (14558127); Dominus Impulse (40366667); Ghost Belle & Haunted Mansion (73642296); I:P Masquerena (65741786); S:P Little Knight (29301450); Infinite Impermanence (10045474); Called by the Grave (24224830); Effect Veiler (97268402); Maxx "C" (23434538); Triple Tactics Talent (25311006); Abyss Dweller (21044178); Accesscode Talker (86066372)

---

# 5. ESTADO ATUAL E PENDÊNCIAS

- ✅ Testado: scripts que baixam e conferem os dados das 61 cartas; contagem do catálogo.
- ❌ Ainda não testado: visão computacional, desempenho, aparelhos. **Todas as metas de precisão, fps e tamanho são estimativas.**
- Riscos principais: propriedade intelectual da Konami; erro de identificação com reflexo ou sleeves; resolução da câmera do Quest; ações invisíveis à câmera; **produção de conteúdo em escala** (o gargalo real); qualidade de modelos gerados por IA; aquecimento do celular.
- Perguntas abertas ao responsável: hardware do PC (GPU/VRAM), modelos de celular disponíveis, se o projeto fica não comercial, aceitação do tapete com marcadores, orçamento mensal.
- **Próximo passo técnico (Claude):** gerador do tapete com marcadores + protótipo Python de reconhecimento (Fase 2).

---

# 6. O QUE PRECISO DE VOCÊ NESTA CONVERSA

Responda **nesta ordem**, com títulos numerados, em markdown, usando tabelas quando possível:

1. **Revisão crítica:** os 3–5 maiores pontos fracos das decisões da seção 2, com uma alternativa concreta para cada um. Diga também o que você considera **correto** e por quê.
2. **Associação das cartas com os personagens:** para cada carta de Yuya e de Shark/Nash, classifique: "usada pelo personagem no anime (ARC-V/ZEXAL)", "outra mídia", "só arquétipo/tema" ou "verificar". Sugira até 8 trocas para deixar cada deck mais fiel, **somente com nomes oficiais em inglês** (eu confiro os IDs depois).
3. **Sistema de regras:** avalie os níveis R0–R3. Detalhe o que o **R1** deve acompanhar e em que momentos pede confirmação ao jogador. Dê exemplos concretos de avisos úteis do **R2** que não atrapalhem o jogo.
4. **Interação sem menus:** proponha 2 ou 3 desenhos completos de interação para declarar ataque, ativar efeito de monstro e passar fase/turno, um para o celular no suporte e outro para o Quest. Avalie rapidez, naturalidade, risco de erro e acessibilidade, e recomende um.
5. **Famílias de esqueleto:** para os ~51 monstros, sugira a família e o modo de movimento (ground/hover/flying/swimming) com base no visual oficial; marque "verificar arte" quando não souber.
6. **Monstros-piloto:** escolha 5 monstros para o primeiro teste de geração 3D (variedade de anatomia e dificuldade). Para cada um, escreva uma **descrição de folha de referência**: silhueta, cores, materiais, proporções, pose neutra e partes difíceis.
7. **VFX de magias e armadilhas:** proponha o efeito visual de cada magia/armadilha do conjunto inicial, coerente com o subtipo e com o tema da carta.
8. **Riscos e lacunas:** o que ficou de fora do planejamento?

Ao final, escreva um bloco **"RESUMO PARA O CLAUDE"** de no máximo 20 linhas, com as suas recomendações objetivas, para eu copiar e levar de volta.
