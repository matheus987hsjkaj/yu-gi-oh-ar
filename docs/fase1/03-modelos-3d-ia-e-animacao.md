# 03 — Modelos 3D, ferramentas de IA e animação

> Fase 1 · Status: **PROPOSTA** · 2026-11-26

## 1. Situação jurídica (leia primeiro)

Este é o **maior risco não técnico** do projeto e afeta todas as decisões de conteúdo.

1. **Modelos de jogos oficiais** (Master Duel, Cross Duel, Duel Links, Legacy of the Duelist etc.) pertencem à Konami. Extraí-los ("ripar") viola os termos de uso desses jogos e os direitos autorais. **Não vamos construir o pipeline sobre modelos extraídos**, nem para uso interno. Se o projeto depender deles, nunca poderá ser mostrado, compartilhado ou mantido com segurança.
2. **Os designs dos monstros também são da Konami**, independentemente de quem modela. Um Blue-Eyes feito por IA ou à mão continua sendo uma obra derivada. Gerar o modelo por IA **não** muda isso.
3. **Consequência prática:** o projeto deve ser tratado como **fan project pessoal e não comercial**, sem publicação em loja e sem distribuir pacotes de modelos. Há precedente: um projeto 3D de fã semelhante ("SuperZouloux") foi noticiado como em risco por causa da Konami. Não encontrei uma política oficial da Konami para fan projects. **Recomendação:** consultar um advogado antes de qualquer distribuição pública.
4. **Imagens e textos das cartas:** baixados da YGOPRODeck para cache local, **não** versionados no repositório (ver `.gitignore`). A YGOPRODeck pede que as imagens não sejam usadas por hotlink. Verificar os termos atuais na página da API antes da Fase 2.
5. **Licenças das ferramentas de IA** se somam a isso (tabela abaixo). Algumas restringem o uso das saídas.

## 2. Modelos 3D existentes (pesquisa)

| Fonte | Disponibilidade | Pode usar? |
|---|---|---|
| Master Duel / Cross Duel / Duel Links | Só por extração dos arquivos do jogo | ❌ Não (termos de uso + direitos autorais) |
| Fan art 3D (Sketchfab, DeviantArt etc.) | Varia muito; muitos são ripados (ex.: postagens no DeviantArt que dizem "ripped from Master Duel") | ⚠️ Só com licença explícita **e** origem não ripada; avaliar caso a caso |
| Modelos para impressão 3D (Thingiverse, Printables) | Existem alguns monstros famosos | ⚠️ Geralmente sem textura e sem rig; licença por arquivo (muitos CC BY-NC) |
| Conclusão | — | **A biblioteca será majoritariamente produzida por nós** (IA + Blender), com registro de origem e licença de cada arquivo |

## 3. Geração de modelos 3D por IA

### 3.1 Comparação

| Ferramenta | Tipo | Custo real | Licença das saídas | Qualidade esperada | Automação |
|---|---|---|---|---|---|
| **TRELLIS.2** (Microsoft) | Open source local | Grátis, mas exige GPU NVIDIA potente (VRAM exata a confirmar) | MIT (há dependências da NVIDIA com licença própria) | Alta entre os abertos | Script Python local ✅ |
| **Hunyuan3D 2.1** (Tencent) | Open source local | Grátis, exige GPU forte | Licença própria: **não vale na UE, Reino Unido e Coreia do Sul**; proíbe usar as saídas para treinar outras IAs; acima de 1 milhão de usuários ativos por mês exige outra licença | Alta, com texturas PBR | Script Python local ✅ |
| **Stable Fast 3D** (Stability) | Open source local | Grátis, roda até em GPU média | Stability Community License (grátis abaixo de US$ 1 milhão de receita; confirmar o texto atual) | Média; muito rápido | Script local ✅ |
| **TripoSR** | Open source local | Grátis, leve | MIT | Baixa a média (geração mais antiga) | Script local ✅ |
| **Meshy** | Nuvem | Grátis: 100 créditos/mês, 1 tarefa por vez, **só 10 downloads de modelos "Meshy 6 Lite" sem textura**; Meshy 6/7 exigem plano pago para baixar | Gratuito: CC BY 4.0 (exige atribuição) | Alta | API **paga** |
| **Tripo** | Nuvem | Grátis: ~200 créditos/mês (≈ 13 modelos sem textura, ≈ 4 em alta precisão), modelos **públicos**, 15 exportações | Gratuito: indicado como **não comercial** com atribuição (há fontes conflitantes) | Alta; tem auto-rig | API **sem cota gratuita recorrente** |

**Avaliação honesta:** nenhum plano gratuito em nuvem sustenta uma biblioteca de centenas de monstros. Eles servem para **testar a qualidade** em 5 a 10 monstros. O caminho sustentável para escala é **gerar localmente** (TRELLIS.2 ou Hunyuan3D 2.1) numa GPU própria, ou alugar GPU por hora quando necessário.

> **Pergunta em aberto para você:** qual é o seu computador (GPU, VRAM, RAM)? Isso decide entre geração local e nuvem.

### 3.2 O problema da imagem de entrada

A ilustração da carta é um desenho 2D, muitas vezes recortado, em pose dinâmica, com fundo e efeitos. Geradores image-to-3D funcionam melhor com **o personagem inteiro, fundo neutro e pose próxima de T/A**. Pipeline proposto:

```
Arte da carta ──► (1) Folha de referência limpa: personagem inteiro, fundo neutro,
                      pose neutra, frente/lado/costas
                      (gerador de imagens + revisão humana; essa é uma tarefa
                       boa para o ChatGPT ajudar a descrever)
             ──► (2) Image-to-3D (TRELLIS.2 / Hunyuan3D / nuvem)
             ──► (3) Blender automatizado (bpy):
                      limpeza, decimação para o orçamento de polígonos, normalizar escala,
                      pivô nos pés, bake de texturas, LODs, exportar .glb
             ──► (4) Rigging para o esqueleto da família (seção 4)
             ──► (5) Validação automática: contagem de triângulos, tamanho, bones, nomes
             ──► (6) Revisão visual humana
```

### 3.3 Orçamento técnico por monstro (proposta inicial)

| Item | LOD0 | LOD1 | LOD2 |
|---|---|---|---|
| Triângulos | 15–25 mil (chefes até 40 mil) | ~40% | ~10% |
| Texturas | 1024² base color + normal + ORM (KTX2/ASTC) | mesmas texturas, mip menor | 512² |
| Bones | ≤ 60 (limite prático em mobile com skinning na GPU) | — | — |

## 4. Animação: famílias de esqueleto e animação procedural

### 4.1 Estratégia em duas camadas

**Camada 1 — Procedural (funciona para QUALQUER modelo, mesmo sem rig).** Resolve as 4 categorias obrigatórias desde o primeiro dia:

| Categoria | Implementação procedural |
|---|---|
| Entrada (invocação) | Shader de "materialização" (dissolve com brilho) + escala de 0 → 1 + partículas por atributo (FIRE, WATER...) + coluna de luz por tipo de invocação (Pêndulo, Xyz, Fusão, Sincro, Link) |
| Ataque | Avanço em curva em direção ao alvo + projétil ou VFX por atributo + retorno |
| Dano | Tremor, flash branco, recuo (spring) |
| Saída (destruição) | Dissolve/estilhaçamento + partículas |

**Camada 2 — Clips com esqueleto, por família.** Adicionada depois, onde valer a pena. A camada procedural continua por cima (VFX, dissolve).

### 4.2 Famílias de esqueleto propostas

| Família | Exemplos do conjunto inicial | Retargeting |
|---|---|---|
| `humanoid` | Magicians, Abyss Splash, Masquerena | Unity Humanoid (Mecanim): retargeting nativo; clips Mixamo/AccuRIG reaproveitáveis |
| `dragon_winged` | Odd-Eyes, Shark Drake | Esqueleto modelo próprio (Generic); clips feitos uma vez no Blender |
| `quadruped` | Hip Hippo, Silver Claw, Gumgumouton | Esqueleto modelo próprio |
| `serpent_fish` | Big Jaws, Shark Stickers, Spear Shark | Cadeia de coluna + nadadeiras; nado/ondulação parcialmente procedural |
| `floating_rigid` | Silent Honor ARK, Crystalzero, Shark Fortress | **Sem esqueleto**: flutuação, rotação e partes rígidas |
| `insectoid` | Kaleidoscorp | Esqueleto modelo multi-pernas |
| `custom` | Casos únicos | Clips exclusivos por carta |

**Regra para compartilhar clips entre monstros da mesma família:** a Unity aplica clips "Generic" pelos **nomes e hierarquia dos ossos**. Por isso, cada família tem um **esqueleto-modelo com nomes fixos** (`spine_01`, `wing_L_01`...), e o pipeline do Blender encaixa o modelo nesse esqueleto. As proporções podem variar; os nomes não. Se um monstro precisar de um ajuste, o registro da carta aponta um clip específico (override).

> **A validar na Fase 3:** tocar clips Generic feitos no editor sobre modelos `.glb` carregados em tempo de execução, com hierarquia compatível. Em teoria funciona (o vínculo é por caminho dos ossos), mas ainda **não testei**.

### 4.3 Locomoção espacial (voar, rastejar, flutuar)

Isso fica no registro da carta, não no clip: `movement_mode: ground | hover | flying | swimming`, `hover_height_m`, `idle_bob`. Um monstro que nada pode "nadar" no ar com um shader de água ao redor.

### 4.4 Ferramentas de rigging e animação

| Ferramenta | Custo | Serve para | Limitações |
|---|---|---|---|
| **Blender + Rigify** | Grátis | Todas as famílias; criação dos esqueletos-modelo e dos clips | Manual; o nosso pipeline automatiza o encaixe |
| **Mixamo** (Adobe) | Grátis com Adobe ID | Humanoides; ~2.400 animações | **Só bípedes**; sem API oficial; relatos de não ser mais mantido e de indisponibilidades. Não depender dele |
| **AccuRIG** (Reallusion) | Grátis | Auto-rig de humanoides | Biblioteca de movimentos ligada ao ecossistema Reallusion |
| **Mesh2Motion** | Open source (a confirmar) | Rig de animais e criaturas | Verificar maturidade |
| **UniRig** | Pesquisa / open source (a confirmar) | Auto-rig genérico por IA | Não verificado |
| **Auto-Rig Pro** | US$ 25–50 (pago) | Add-on do Blender, muito usado | Só se o rig manual virar gargalo |
| **Tripo / Meshy auto-rig** | Planos pagos | Rig rápido, principalmente humanoides | Custo; o esqueleto não segue os nossos nomes padronizados |

## 5. Magias e armadilhas

Sem modelo 3D. Usamos a **própria imagem da carta** como "painel" holográfico e efeitos por **perfil de VFX**:

| Subtipo (vem da API: `race` de Spell/Trap) | Perfil padrão |
|---|---|
| Normal Spell | Painel surge, brilho, partículas e some |
| Quick-Play Spell | Disparo rápido de energia |
| Continuous Spell/Trap | Painel permanece + aura em loop enquanto a carta estiver na zona |
| Field Spell | **Troca do ambiente**: skybox ou overlay no tapete, luz, partículas |
| Equip Spell | Linha de energia até o monstro equipado |
| Normal / Counter Trap | Painel "salta" do chão, choque de energia |

Cada carta pode sobrescrever o perfil padrão (`vfx_profile_override`).

## Fontes

- [Hunyuan3D 2.1 LICENSE (Hugging Face)](https://huggingface.co/tencent/Hunyuan3D-2.1/blob/main/LICENSE) · [Análise da restrição na UE](https://www.contrast3d.com/blog/hunyuan3d-licencia-union-europea/) · [Hunyuan3D-2.1 vs TRELLIS.2](https://image3d.io/compare/hunyuan3d-2-1-vs-trellis-2-2026/)
- [Tripo AI Review 2026](https://voyager.so/blog/tripo-ai-review) · [Tripo pricing tracker](https://martinolszanecki-dot.github.io/ai3dtracker/tools/tripo/) · [Meshy vs Tripo for 3D printing (planos grátis)](https://skipthecad.com/guides/meshy-vs-tripo-for-3d-printing/) · [Best AI 3D generators 2026](https://hokai.io/guides/best-ai-3d-model-generators-2026)
- [Mixamo alternatives for animals](https://bake3d.ai/guides/mixamo-alternatives) · [Mixamo alternatives 2026 (Meshy blog — fonte interessada)](https://www.meshy.ai/blog/mixamo-alternative) · [Best Mixamo alternatives](https://niraanimates.com/blog/mixamo-alternatives)
- [Projeto 3D de fã em risco (LevelUp)](https://www.levelup.com/noticias/proyecto-de-realidad-aumentada-de-yu-gi-oh-esta-en-riesgo-por-culpa-de-konami/) · [GamingBible](https://www.gamingbible.com/news/yugioh-player-makes-3d-battles-real-childhood-dream-20221101)
- Observação: as informações de preço vêm em parte de blogs de terceiros; **confirmar nas páginas oficiais de preço antes de assinar qualquer plano.**
