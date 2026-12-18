#!/bin/bash
# Calla la sirena y evita que vuelva a sonar durante 1 hora. El bot sigue trabajando.
cd "$(dirname "$0")/files" || exit 1
echo $(( ($(date +%s) + 3600) * 1000 )) > sirena_silenciada_hasta
[ -f sirena.pid ] && kill "$(cat sirena.pid)" 2>/dev/null
echo "🔕 Sirena en silencio hasta las $(date -v+1H +%H:%M)."
