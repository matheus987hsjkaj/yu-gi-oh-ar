# Experimento 13 — Grade deslocada uma coluna e regra da mão (v0.6)

> 2026-11-27 · A partir do teste da v0.5 no Poco X6 Pro

## Observado
- Com 2 cartas, nenhuma reconhecida; monstro aparecendo na zona **vizinha** à da carta; zona de magia marcada sem carta.

## Reprodução
Cena nova (`scene2.py`): carta em M5 **fora do centro**, 2ª carta em M1 fora do centro, depois a carta de M5 **movida para M4**, com mão. Resultado na v0.5: lidos **M4, Campo, M3** — tudo **uma coluna à esquerda**, igual ao celular.

## Causas
1. **Escolha da coluna empatava**: as zonas são iguais lado a lado, então "quantas zonas a grade acerta" dava 13 × 13 entre a posição certa e a deslocada. Num quadro, o detector não viu Campo/Cemitério e viu uma "zona" falsa colada na borda da imagem.
2. **Regra da mão (v0.3)** podia descartar carta real que encosta na borda da casa (carta fora do centro).

## Correções
- Escolha da coluna: nota = acertos − 2 × **zonas além das pontas** (antes do Campo/Deck Extra e depois do Cemitério/Deck não existe zona) − 2 × casas fora da imagem; detecções coladas na borda da imagem não contam como prova.
- Regra da mão trocada por **estabilidade**: a mudança só é confirmada se a casa estiver **parada** (variação média entre leituras < 14/255) por N leituras seguidas. Mão em movimento não confirma nada; carta fora do centro é aceita.

## Resultado (testado)
- 5/5 quadros de teste (3 fotos reais do celular + 2 sintéticos) com a coluna certa.
- Cena de 2 cartas: **M5 → M1 (2 monstros) → M5 sai e M4 entra**, exatamente o esperado.
- Câmera balançando: eventos certos, 0 falsos (regressão ok).

## Ainda não lido
- **Zonas de Monstro Extra (EMZ)**: o sistema lê só as 14 zonas da sua metade; EMZ ficam para a próxima etapa.

## Adendo — v0.7: conferência da posição do tapete (2026-11-28)
Observado no celular (v0.6): ao mexer o celular, a grade **pulou uma fileira** (monstros sobre as EMZ) e todas as zonas foram "invocadas".
Correção: a posição proposta pelo rastreador só é aceita se **no máximo 6 zonas** parecerem diferentes do estado conhecido; senão é descartada (e o quadro-chave candidato também). Quadros-chave só são guardados depois de conferidos.
Teste (3 fotos reais): grade certa → 0/14 zonas "mudadas"; deslocada 1 fileira → 14/14; 1 coluna → 12–13/14; meia fileira → 14/14. Separação total. Regressões (2 cartas + troca; câmera balançando) ok.
