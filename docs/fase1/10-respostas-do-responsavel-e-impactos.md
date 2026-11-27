# 10 — Respostas do responsável e impactos nas decisões

> Fase 1 · 2026-11-26 · Status: **PROPOSTA** (ajustes às decisões anteriores)

## 1. Respostas recebidas

| Pergunta | Resposta |
|---|---|
| Computador | Intel Xeon E5-2667 v4, **AMD Radeon RX 5700 (8 GB)**, 32 GB RAM, SSD NVMe 1 TB |
| Celular / Quest | **Poco X6 Pro** (MediaTek Dimensity 8300-Ultra). Sem Quest |
| Comercial? | Pessoal por enquanto; **possível venda como app no futuro** |
| Tapete | Quer usar **tapetes de duelo comuns** (tapete duplo com as zonas escritas e tapetes individuais), sem depender de tapete especial. Reconhecimento deve ser "o melhor possível", sem pressa |
| Orçamento | **Zero**; gastos pontuais só se combinados caso a caso |

## 2. Impacto 1 — Computador: sem GPU NVIDIA

- Os geradores 3D abertos (TRELLIS.2, Hunyuan3D 2.1) dependem de **CUDA/NVIDIA**. A RX 5700 (gfx1010/RDNA1) **não tem suporte oficial** ao ROCm/PyTorch no Windows; no Linux, só com compilação manual e sem garantia. **Conclusão: gerar 3D localmente não é viável.**
- O TRELLIS.2 recomenda oficialmente ≥ 24 GB de VRAM; há relatos de configurações com menos memória que ainda **não foram verificados**.
- **Alternativa de custo zero:** **Kaggle Notebooks**, com cerca de 30 h/semana de GPU grátis (P100 16 GB ou 2× T4). A cota varia e o tempo conta mesmo com a GPU ociosa. Também vale o Google Colab grátis, sem limites publicados. **A testar:** se o Hunyuan3D 2.1 e/ou o TRELLIS.2 (em 512³) rodam em 16 GB.
- **O que roda bem no seu PC:** Unity, Blender (CPU/Eevee), Python, OpenCV e o cálculo dos embeddings das ~14.900 artes (em CPU leva horas, mas é feito uma única vez; também pode ir para o Kaggle).
- Meshy e Tripo grátis continuam servindo para avaliação (ver a restrição comercial na seção 4).

## 3. Impacto 2 — Poco X6 Pro e ARCore

- **Situação incerta:** relatos de usuários dizem que o Poco X6 Pro **não** é certificado para ARCore. Não consegui confirmar na lista oficial do Google.
- **Como verificar (você):** na Play Store do celular, procure "Google Play Services for AR". Se aparecer como incompatível ou não aparecer, o aparelho não tem ARCore.
- **Por que não trava o projeto:** a arquitetura já previa o modo **"somente tapete"** (doc 01 §4). Com o celular parado num suporte, a pose da câmera vem do próprio tapete, sem ARCore. Ele passa a ser o **modo principal**, e o ARCore vira opcional.
- Exige calibrar a câmera do celular uma vez (fotografar um padrão de xadrez impresso; leva alguns minutos). Faz parte da Fase 2.
- O Dimensity 8300 é um chip forte para celular intermediário, o que é bom para o desempenho.

## 4. Impacto 3 — Possível venda futura (o mais sério)

**Fato jurídico:** monstros, ilustrações, nomes e a marca Yu-Gi-Oh! pertencem à Konami/Shueisha. **Vender um app que mostra esses monstros sem licença da Konami é infração**, mesmo que todos os modelos sejam feitos por nós ou por IA. Não existe "ferramenta gratuita" que resolva isso. Caminhos possíveis no futuro, todos com consulta jurídica:

1. Continuar pessoal e não comercial (situação atual).
2. Buscar **licenciamento oficial** com a Konami (difícil, mas é o único caminho limpo para um app de Yu-Gi-Oh!).
3. Vender o **motor** (reconhecimento de cartas + AR para jogos de cartas em geral) **sem conteúdo da Konami**, para jogos de cartas próprios ou licenciados. Mesmo assim, há riscos de marca e de "infração contributiva" se o app for divulgado como "para Yu-Gi-Oh!".

**O que muda AGORA para manter a porta aberta sem custo:**
- **Só usar ferramentas e bibliotecas com licença compatível com uso comercial**: OpenCV (Apache-2.0), DINOv2 (Apache-2.0), ONNX Runtime (MIT), Unity Personal (até US$ 200 mil/ano). **Evitar AGPL** (Ultralytics YOLO, ocgcore), que já estava descartada.
- **Saídas da Tripo grátis (não comercial) servem só para avaliação**, nunca para a biblioteca final. Saídas do Meshy grátis (CC BY 4.0) e de geradores abertos com licença permissiva podem entrar, sempre com registro de origem e licença.
- Manter **o motor separado do conteúdo**: os pacotes de conteúdo Konami ficam isolados e removíveis. Isso já estava previsto (pacotes .glb + banco separado).

## 5. Impacto 4 — Tapetes comuns, sem marcadores especiais (revisa a ADR 0002)

Excelente requisito de usabilidade, mas ele torna o reconhecimento do tapete **mais difícil**. Nova abordagem em três níveis, todos avaliados na Fase 2:

| Nível | Como funciona | Quando usar |
|---|---|---|
| **T1 — Tapete registrado** (principal) | Cada modelo de tapete é **cadastrado uma vez**: foto de cima do tapete vazio → o sistema detecta as linhas e retângulos das zonas → você confirma os rótulos (Monster 1–5, GY etc.). Durante o jogo, o tapete é encontrado por **características visuais** (pontos e linhas da arte e das bordas) + **a grade de zonas**, mesmo com cartas cobrindo partes | Tapetes com arte, texto e linhas de zona (o seu tapete duplo) |
| **T2 — Tapete genérico** | Sem cadastro: detectar a grade retangular de zonas pelo padrão de linhas e pelas proporções padrão | Tapetes simples, liso com linhas |
| **T3 — "Cartas-marcador"** (reforço opcional) | 4 cartas impressas com um marcador ArUco, colocadas nos cantos do tapete dentro de sleeves | Tapetes lisos ou sem linhas, iluminação ruim, ou quando T1/T2 falharem |

**Alinhamento entre aparelhos continua garantido:** os dois celulares (ou futuramente o Quest) reconhecem **o mesmo tapete registrado**, então compartilham as mesmas coordenadas.

**Dois tapetes individuais** (um por jogador): cada um é registrado e reconhecido separadamente. Para saber a posição de um em relação ao outro, há uma **calibração no início do duelo** (os dois tapetes visíveis ao mesmo tempo por alguns segundos). Se alguém mexer num tapete durante o jogo, o sistema detecta e recalibra.

**Risco:** tapetes muito escuros, brilhantes ou sem padrão reduzem a precisão. Mitigação: T3. **Prazo da Fase 2 aumenta** (6–10 → **8–14 semanas**), alinhado ao seu pedido de priorizar a qualidade.

## 6. Decisões novas ou revisadas

| # | Decisão | Status |
|---|---|---|
| 0014 | Referência espacial = **tapete comum registrado** (T1), com detecção genérica (T2) e cartas-marcador opcionais (T3). **Revisa a 0002** | PROPOSTA |
| 0015 | Modo principal no celular **sem depender do ARCore** (pose a partir do tapete + calibração da câmera); ARCore opcional | PROPOSTA |
| 0016 | Geração 3D por GPU grátis na nuvem (Kaggle/Colab), já que a GPU local é AMD RDNA1; nuvens grátis (Meshy/Tripo) só para avaliação | PROPOSTA |
| 0017 | Licenças: só dependências compatíveis com uso comercial; conteúdo Konami isolado em pacotes removíveis; consulta jurídica obrigatória antes de qualquer venda | PROPOSTA |

## Fontes
- [Lista de dispositivos ARCore (Google)](https://developers.google.com/ar/devices) · [Comentários de usuários sobre o Poco X6 Pro (GSMArena)](https://www.gsmarena.com/xiaomi_poco_x6_pro-reviews-12717p26.php)
- [TRELLIS.2-4B README](https://huggingface.co/microsoft/TRELLIS.2-4B/blob/main/README.md) · [Guia de VRAM do TRELLIS.2](https://book.st-hakky.com/en/data-science/trellis2-native-vs-legacy-vram-guide) · [TRELLIS.2 low VRAM (não verificado)](https://trellis2.app/blog/trellis-2-low-vram)
- [AMD — PyTorch no Windows (release notes)](https://www.amd.com/en/resources/support-articles/release-notes/RN-AMDGPU-WINDOWS-PYTORCH-7-2.html) · [ROCm-RDNA1 (comunidade)](https://github.com/TheTrustedComputer/ROCm-RDNA1) · [Matriz de compatibilidade ROCm Windows](https://rocm.docs.amd.com/projects/radeon-ryzen/en/latest/docs/compatibility/compatibilityrad/windows/windows_compatibility.html)
- [GPUs grátis na nuvem em 2026](https://gpuperhour.com/blog/free-cloud-gpus-and-credits) · [Kaggle e GPUs (NVIDIA blog)](https://developer.nvidia.com/blog/how-kaggle-makes-gpus-accessible-to-5-million-data-scientists/)
