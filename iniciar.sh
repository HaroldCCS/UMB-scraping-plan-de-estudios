#!/bin/bash
# Arranca el bot sin que el Mac se duerma. Las credenciales se guardan en el Llavero de macOS:
# las pide la primera vez y después las usa solas.
#   ./iniciar.sh            arrancar
#   ./iniciar.sh --cambiar  escribir otras credenciales
cd "$(dirname "$0")" || exit 1
SERVICIO="${UMB_SERVICIO:-aulanet-umb}"

usuario_guardado() { security find-generic-password -s "$SERVICIO" 2>/dev/null | sed -n 's/^ *"acct"<blob>="\(.*\)"$/\1/p'; }

if [ "$1" = "--cambiar" ] || [ -z "$(usuario_guardado)" ]; then
  read -r -p "Código estudiantil: " usuario
  [ -n "$usuario" ] || { echo "Falta el código."; exit 1; }
  while security delete-generic-password -s "$SERVICIO" >/dev/null 2>&1; do :; done
  echo "Escribe la contraseña de AulaNet dos veces (no se ve al escribir):"
  # -w al final y sin valor: el Llavero la pide directamente, no pasa por el historial.
  security add-generic-password -a "$usuario" -s "$SERVICIO" -w || { echo "No se guardó. Vuelve a intentarlo."; exit 1; }
  echo "✅ Guardada en el Llavero."
fi

UMB_USERNAME="$(usuario_guardado)"
UMB_PASSWORD="$(security find-generic-password -s "$SERVICIO" -w)" || { echo "El Llavero no entregó la contraseña."; exit 1; }
export UMB_USERNAME UMB_PASSWORD
exec caffeinate -is node index.js
