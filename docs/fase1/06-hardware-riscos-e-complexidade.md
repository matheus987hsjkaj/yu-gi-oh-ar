# 06 — Requisitos de hardware, riscos e complexidade

> Fase 1 · Status: **PROPOSTA** · 2026-11-26 · Os requisitos são **metas iniciais**; ainda não foram medidos.

## 1. Requisitos mínimos de hardware

### 1.1 Celular (Modo A)

| Item | Mínimo proposto | Recomendado | Motivo |
|---|---|---|---|
| Sistema | Android 10+ (64 bits, arm64) | Android 13+ | Toolchain atual da Unity e do ARCore |
| ARCore | Desejável (lista oficial do Google) | Sim | Câmera + intrínsecos. **Sem ARCore** = modo "somente marcadores" com calibração manual |
| SoC | Classe Snapdragon 7 Gen 1 / Dimensity 7000 | Snapdragon 7+ Gen 2 ou superior | Câmera + CV + 3D ao mesmo tempo |
| RAM | 6 GB | 8 GB | Cache de modelos + câmera |
| GPU / API | Vulkan ou OpenGL ES 3.2, suporte a ASTC | Vulkan | Texturas compactadas |
| Câmera | 1080p com autofoco | 4K disponível para ROI | Resolução por carta (doc 02, seção 4) |
| Acessórios | **Suporte articulado ou tripé** com braço, câmera a ~45–70° | — | Visão estável do campo inteiro |
| Térmico | — | — | **Risco:** 30+ minutos de câmera + CV + render. Medir throttling |

### 1.2 Óculos (Modo B)

| Item | Requisito |
|---|---|
| Aparelho | **Meta Quest 3 ou 3S** (os modelos anteriores não expõem a câmera) |
| Sistema | Horizon OS **v76+** (API pública); **v81+** para MRUK `PassthroughCameraAccess` (caminho recomendado) |
| Permissão | `horizonos.permission.HEADSET_CAMERA` (o usuário autoriza) |
| Desenvolvimento | Testar **no aparelho**; o suporte do simulador à câmera é limitado ou recente |

### 1.3 Computador de desenvolvimento

| Uso | Mínimo | Recomendado |
|---|---|---|
| Unity 6 + build Android + Quest | 16 GB RAM, CPU de 6 núcleos, SSD 100 GB livres | 32 GB RAM |
| Geração 3D local (TRELLIS.2 / Hunyuan3D) | GPU NVIDIA com bastante VRAM (**confirmar o requisito exato de cada modelo antes de comprar qualquer coisa**) | GPU de 16–24 GB de VRAM |
| Sem GPU adequada | Usar nuvem (planos pagos) ou alugar GPU por hora | — |
| Sistema | Windows 10/11 facilita o Quest Link e as ferramentas da Meta; Linux funciona para CV e Blender | — |

### 1.4 Rede e materiais

- Roteador Wi-Fi 5+ **ou** hotspot de um dos celulares (sem internet).
- Tapete impresso com marcadores (gráfica: A1 em papel fosco ou lona; **o acabamento fosco é importante** para evitar reflexo).
- Cartas de teste: o conjunto inicial (doc 08), com e sem sleeves.

## 2. Principais riscos técnicos

| # | Risco | Prob. | Impacto | Mitigação | Quando validar |
|---|---|---|---|---|---|
| R1 | **Propriedade intelectual Konami** (modelos, designs, imagens) | Alta | Crítico | Projeto pessoal e não comercial; sem modelos ripados; registro de origem e licença por asset; consulta jurídica antes de distribuir | Contínuo |
| R2 | Identificação errada com reflexo, sleeves ou luz ruim | Média | Alto | Restrição ao deck; histerese; tapete fosco; confirmação manual no app | Fase 2 |
| R3 | Resolução insuficiente da câmera do Quest para identificar cartas | Média | Alto | Identidade compartilhada pelo celular; o jogador aproxima o olhar; confirmação manual | Fase 6 (teste rápido antecipado na Fase 2, se houver Quest) |
| R4 | Ações invisíveis (ataque, efeitos) | Certa | Médio | Interface de intenção (toque/gesto/voz) | Fase 4/5 |
| R5 | **Produção de conteúdo** (milhares de modelos) é o gargalo real | Alta | Alto | Holograma da carta como alternativa universal; animação procedural; famílias; pipeline automatizado; crescer por pacotes | Fases 3 e 7 |
| R6 | Qualidade e topologia de modelos gerados por IA | Alta | Médio | Pipeline Blender de limpeza; testar 3–4 geradores no mesmo conjunto; revisão humana | Fase 3 |
| R7 | Desempenho e aquecimento em celular intermediário | Média | Alto | CV só sob mudança; LOD; orçamento de polígonos; testes longos | Fase 4 |
| R8 | Clips Generic em `.glb` carregados em tempo de execução | Média | Médio | Protótipo cedo; alternativa: assets empacotados pela Unity (Addressables) | Início da Fase 3 |
| R9 | Celulares sem ARCore | Média | Baixo | Modo "somente marcadores" | Fase 4 |
| R10 | Mudanças nas APIs da Meta (as versões mudam rápido) | Média | Médio | Isolar atrás de `ICameraFrameSource`; fixar versões | Fase 6 |
| R11 | Dependência da YGOPRODeck | Baixa | Baixo | Copiar os dados localmente; o app não depende da API | Feito |
| R12 | Desenvolvimento por uma pessoa + IAs (escopo) | Alta | Alto | Fases com critério de aceite; não pular etapas | Contínuo |

## 3. Complexidade estimada por fase

Escala de 1 (simples) a 5 (muito difícil). As durações são **ordens de grandeza** para uma pessoa em meio período com assistência de IA. Não são promessas; vamos recalibrar ao final de cada fase.

| Fase | Complexidade | Duração estimada | Maior incerteza |
|---|---|---|---|
| 1 — Pesquisa e planejamento | 2 | Esta entrega + revisões | Aprovação das decisões |
| 2 — Protótipo de reconhecimento | **4** | 6–10 semanas | Precisão real com cartas físicas |
| 3 — Primeiros modelos 3D | 3 | 4–8 semanas | Qualidade da IA; animação em tempo de execução |
| 4 — Modo celular | 3 | 4–6 semanas | Integração C++/Unity/ARCore; desempenho |
| 5 — Multiplayer | **4** | 6–10 semanas | Fusão de observações; experiência de declarar ações |
| 6 — Modo óculos | **4** | 4–8 semanas | Resolução da câmera do Quest; APIs da Meta |
| 7 — Expansão | 2–3 (contínua) | Indefinida | Volume de conteúdo |
