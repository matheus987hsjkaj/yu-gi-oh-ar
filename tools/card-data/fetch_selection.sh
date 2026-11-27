#!/usr/bin/env bash
# Baixa os metadados de cada carta listada em selection.tsv (grupo<TAB>nome exato em inglês)
# a partir da API pública YGOPRODeck v7. Saída: data/raw/cards/NNN.json (ignorado pelo git).
# Uso: tools/card-data/fetch_selection.sh   (executar na raiz do repositório)
set -euo pipefail
SEL="tools/card-data/selection.tsv"
OUT="data/raw/cards"
mkdir -p "$OUT"
i=0; fail=0
while IFS=$'\t' read -r group name; do
  i=$((i+1))
  code=$(curl -s -G --data-urlencode "name=$name" -o "$OUT/$(printf %03d $i).json" -w "%{http_code}" \
         "https://db.ygoprodeck.com/api/v7/cardinfo.php")
  if [ "$code" != "200" ]; then echo "FALHOU ($code): $group / $name" >&2; fail=$((fail+1)); fi
  sleep 0.15   # respeitar o limite de requisições da API
done < "$SEL"
echo "Baixadas: $i  Falhas: $fail"
[ "$fail" -eq 0 ]
