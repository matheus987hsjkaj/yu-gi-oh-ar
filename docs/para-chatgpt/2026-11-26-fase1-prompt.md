# Prompt para colar no ChatGPT — Fase 1 (2026-11-26)

> Copie **tudo** abaixo da linha para o ChatGPT. O texto já contém o contexto inteiro, porque o ChatGPT não acessa os arquivos do projeto.

---

Você é colaborador técnico de um projeto pessoal e não comercial: **Yu-Gi-Oh! em realidade aumentada com cartas físicas**. Dois jogadores duelam com cartas reais sobre uma mesa, e monstros 3D aparecem sobre as zonas, vistos pelo celular Android (num suporte) ou por um Meta Quest 3/3S. Os dois jogadores devem ver o mesmo duelo, sincronizado.

O Claude (outro assistente) é responsável pela arquitetura, pela programação e pela documentação. O seu papel: **revisar decisões, apontar falhas, pesquisar de forma complementar e planejar a experiência e o conteúdo visual.** Seja crítico. Se discordar de algo, diga por quê e proponha uma alternativa concreta. Não invente dados de cartas: quando não tiver certeza, diga "não sei" ou "verificar na Yugipedia".

## Decisões propostas pelo Claude na Fase 1 (ainda não aprovadas)

1. **Unity 6 LTS** como motor. Godot eliminado porque, no Quest, ele exibe o passthrough sem dar acesso aos pixels da câmera. Unreal descartado por ser mais pesado em celular intermediário e ter menos suporte oficial da Meta para a câmera. No Quest 3/3S, a câmera é acessada pela Passthrough Camera API da Meta (MRUK `PassthroughCameraAccess`, Horizon OS v81+; resolução de 1280×960 ou 1280×1280).
2. **Tapete impresso com marcadores ArUco/AprilTag** (~8 marcadores) como referência espacial. Todos os aparelhos veem os mesmos marcadores e, por isso, compartilham o mesmo sistema de coordenadas, sem internet e sem âncoras na nuvem. As zonas têm posição fixa em milímetros no tapete.
3. **Visão computacional:** homografia → imagem do tapete "vista de cima" → análise por zona (ocupada? retrato = ataque / paisagem = defesa; verso da carta = face para baixo) → somente quando a zona muda, recorta a ilustração e calcula um **embedding (DINOv2-small)** comparado com as cartas do **deck registrado** do jogador (~60 cartas; o índice global de ~14.900 artes fica como alternativa). OCR do nome só para desempate. Sem YOLO (desnecessário, porque o tapete já diz onde estão as cartas; além disso, o Ultralytics é AGPL). Núcleo em **C++/OpenCV** compartilhado entre celular e Quest (ambos Android arm64), com protótipo em Python antes.
4. **Rastreamento com histerese:** a carta só é confirmada depois de N quadros, para que uma mão passando não gere eventos falsos.
5. **Multiplayer:** rede local (Wi-Fi ou hotspot), um aparelho é o host autoritativo. Cada aparelho envia **observações** com confiança; o host funde (quem vê a carta maior tem mais peso). Conflitos marcam a zona como "incerta" e pedem confirmação ao dono. Eventos com timestamp sincronizado para as animações começarem juntas.
6. **O sistema não arbitra as regras.** Invocação, mudança de posição e cartas saindo do campo são detectadas pela câmera. **Ataques e efeitos de monstro não são visíveis na mesa** e precisam ser declarados pelo jogador (toque na tela, gesto no Quest, voz ou um "empurrão" físico da carta, a testar).
7. **Biblioteca 3D:** glTF (.glb) + texturas KTX2 + compressão meshopt, carregados sob demanda, com cache LRU e LOD. Pacotes por deck/arquétipo, instalados uma vez e usados offline. Estimativa: 1,5 a 3 MB por monstro; 9.453 monstros existem no total (14–28 GB), por isso ninguém instala tudo; um jogador típico usaria 0,3 a 0,8 GB.
8. **Animação em duas camadas:** (a) procedural para QUALQUER modelo: invocação = materialização com dissolve + partículas por atributo; ataque = avanço + projétil; dano = tremor e flash; destruição = dissolve/estilhaçar. (b) Clips com esqueleto por **família**: humanoid, dragon_winged, quadruped, serpent_fish, floating_rigid, insectoid e custom; os clips são compartilhados porque os ossos têm nomes padronizados.
9. **Magias e armadilhas:** sem modelo 3D; a imagem da carta vira um painel holográfico com perfil de VFX por subtipo (Normal, Rápida, Contínua, Campo = muda o ambiente, Equipamento, Armadilha Normal/Contador).
10. **Jurídico:** nenhum modelo extraído de Master Duel, Cross Duel ou outros jogos oficiais. Os designs dos monstros são da Konami mesmo quando gerados por IA, então o projeto fica pessoal e não comercial. Cada asset tem origem e licença registradas.
11. **Geração 3D por IA:** os planos gratuitos em nuvem (Meshy: 100 créditos/mês e só modelos Lite sem textura para download; Tripo: ~200 créditos/mês, modelos públicos, uso não comercial) servem para **avaliar a qualidade**, não para produzir em escala. Para escala: modelos abertos locais (TRELLIS.2 = MIT; Hunyuan3D 2.1 = licença própria que exclui UE/Reino Unido/Coreia do Sul; Stable Fast 3D), dependendo da GPU disponível. Pipeline: arte da carta → folha de referência limpa (personagem inteiro, fundo neutro, pose neutra, frente/lado/costas) → image-to-3D → limpeza e LOD automatizados no Blender → rig na família → revisão humana.

## Conjunto inicial de cartas (nomes verificados na API YGOPRODeck; associação com personagem NÃO verificada)

**Yuya (27):** Odd-Eyes Pendulum Dragon, Stargazer Magician, Timegazer Magician, Performapal Hip Hippo, Performapal Silver Claw, Performapal Kaleidoscorp, Performapal Monkeyboard, Performapal Skullcrobat Joker, Performapal Pendulum Sorcerer, Performapal Trump Witch, Performapal Gumgumouton, Performapal Sword Fish, Performapal Lizardraw, Performapal Odd-Eyes Unicorn, Performapal Smile Sorcerer, Pendulum Call, Smile World, Odd-Eyes Fusion, Performapal Pinch Helper, Odd-Eyes Rebellion Dragon, Odd-Eyes Absolute Dragon, Odd-Eyes Vortex Dragon, Odd-Eyes Meteorburst Dragon, Odd-Eyes Venom Dragon, Odd-Eyes Raging Dragon, Odd-Eyes Wing Dragon, Performapal Gatlinghoul.

**Shark/Nash (22):** Big Jaws, Shark Stickers, Hammer Shark, Double Fin Shark, Gazer Shark, Saber Shark, Spear Shark, Cat Shark, Abyss Shark, Shark Fortress, Bahamut Shark, Number 32: Shark Drake, Number C32: Shark Drake Veiss, Number 73: Abyss Splash, Number C73: Abyss Supra Splash, Number 101: Silent Honor ARK, Number C101: Silent Honor DARK, Number 47: Nightmare Shark, Number 37: Hope Woven Dragon Spider Shark, Number 94: Crystalzero, Rank-Up-Magic Barian's Force, Rank-Up-Magic Doom Double Force.

**Genéricas (12):** Ash Blossom & Joyous Spring, Dominus Impulse, Ghost Belle & Haunted Mansion, I:P Masquerena, S:P Little Knight, Infinite Impermanence, Called by the Grave, Effect Veiler, Maxx "C", Triple Tactics Talent, Abyss Dweller, Accesscode Talker.

## O que preciso de você (responda nesta ordem, com títulos numerados)

1. **Revisão crítica da arquitetura:** os 3 maiores pontos fracos que você vê nas decisões 1 a 11, com alternativa concreta para cada um.
2. **Associação das cartas com os personagens:** para cada carta da lista Yuya e Shark/Nash, diga se ela foi usada pelo personagem no **anime** (ARC-V ou ZEXAL), em **outra mídia**, ou se é só do mesmo arquétipo/tema. Quando não tiver certeza, marque "verificar". Sugira até 8 trocas que deixem cada deck mais fiel ao personagem, **somente com nomes oficiais em inglês**.
3. **Experiência de declarar ataques e efeitos:** proponha 2 ou 3 desenhos de interação (celular no suporte e Quest), avaliando rapidez, naturalidade, risco de erro e acessibilidade. Recomende um.
4. **Famílias de esqueleto:** para os ~51 monstros da lista, sugira a família (humanoid, dragon_winged, quadruped, serpent_fish, floating_rigid, insectoid, custom) e o modo de movimento (ground, hover, flying, swimming), com base no visual oficial. Marque "verificar arte" quando não souber.
5. **Monstros-piloto:** escolha 5 monstros para a primeira rodada de testes de geração 3D (variedade de anatomia e dificuldade) e escreva, para cada um, uma **descrição de folha de referência**: silhueta, cores, materiais, proporções, pose neutra e partes difíceis (asas, joias, armas).
6. **Riscos que ficaram de fora:** o que você acrescentaria à lista de riscos?

Formato: markdown, tabelas quando possível, sem inventar efeitos ou estatísticas de cartas.
