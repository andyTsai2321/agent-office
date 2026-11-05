#!/bin/bash
# si-seen.sh <self-improving 資料夾>：印出目前最大的 Rules 號和 corrections 號，例如 R2/C7（沒有就是 0）。
# memory.md、corrections.md 和 archive/ 一起算：搬到 archive 的號碼不會被重用，派工時記的值也不會因為搬走而變小。
# 用在三個地方，算法都一樣：部門每接一件任務時（交件寫「讀到 R<n>／C<n>」）、新增條目時（+1 當新 id）、總經理派工時（ledger 的 si_seen）。
d="${1:-self-improving}"
max() { grep -rhoE "$1" "$d/memory.md" "$d/corrections.md" "$d/archive" 2>/dev/null | grep -oE '[0-9]+$' | sort -n | tail -1; }
r="$(max '^- R[0-9]+')"; c="$(max '^### C[0-9]+')"
echo "R${r:-0}/C${c:-0}"
