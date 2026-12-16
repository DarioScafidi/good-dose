#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
#  Good Dose · esecuzione di una singola richiesta remota sul Mac
#
#      scripts/remote-build/run-one.sh <id> <file-richiesta.json>
#
#  Richiesta (JSON):
#    { "repo": "~/Documents/GitHub/good-dose",
#      "lane": "prepara|registra|check|beta|upload|sblocca",
#      "changelog": "note per TestFlight", "build_number": 0 }
#
#    prepara → bundle install, xcodegen generate, registra il bundle id
#    le altre → lane fastlane omonime (vedi fastlane/Fastfile)
#
#  Viene inoltrato dal demone di NextSportHub (campo "repo").
#  Stato in .remote-build/state/<id>.json; il log va dove lo manda il demone.
#
#  Segreti: fastlane/.env di Good Dose se esiste, altrimenti quelli di Create
#  (~/Documents/GitHub/create/fastlane/.env). Non vengono mai stampati.
#  Non usa git, npm o node.
# ─────────────────────────────────────────────────────────────────────────────
set -uo pipefail

ID="${1:?id mancante}"
REQ="${2:?file richiesta mancante}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BASE="$ROOT/.remote-build"
mkdir -p "$BASE/state" "$BASE/logs"
STATE="$BASE/state/$ID.json"
CREATE_ROOT="${GOODDOSE_CREATE_ROOT:-$HOME/Documents/GitHub/create}"

export PATH="/opt/homebrew/bin:/opt/homebrew/sbin:/opt/homebrew/opt/ruby/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"
export LANG="${LANG:-en_US.UTF-8}" LC_ALL="${LC_ALL:-en_US.UTF-8}"
export FASTLANE_SKIP_UPDATE_CHECK=1 FASTLANE_OPT_OUT_USAGE=1 FASTLANE_DISABLE_COLORS=1
export FASTLANE_HIDE_CHANGELOG=1 SKIP_SLOW_FASTLANE_WARNING=1
export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1
unset BUNDLE_GEMFILE BUNDLE_PATH RUBYOPT

T0=$(date +%s); INIZIATO="$(date '+%Y-%m-%d %H:%M:%S')"
STATO="in_corso"; FASE="avvio"; VERSIONE=""; NOTA=""

json_escape() { printf '%s' "$1" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read())[1:-1])'; }
scrivi_stato() {
  cat > "$STATE.tmp" <<J
{ "id": "$ID", "progetto": "good-dose", "stato": "$STATO", "fase": "$FASE",
  "versione": "$VERSIONE", "nota": "$(json_escape "$NOTA")",
  "iniziato": "$INIZIATO", "aggiornato": "$(date '+%Y-%m-%d %H:%M:%S')",
  "durata_min": $(( ($(date +%s) - T0) / 60 )) }
J
  mv "$STATE.tmp" "$STATE"
}
fase() { FASE="$1"; scrivi_stato; echo; echo "▶▶▶ FASE: $1  ($(date '+%H:%M:%S'))"; echo; }
fallito() { STATO="errore"; NOTA="$1"; scrivi_stato; echo "✗ $1"; exit 1; }
campo() { python3 -c "import json,sys;print(json.load(open(sys.argv[1])).get(sys.argv[2],sys.argv[3]))" "$REQ" "$1" "$2" 2>/dev/null; }

# ── Segreti ─────────────────────────────────────────────────────────────────
# Legge solo righe NOME=valore delle variabili ammesse (niente `source`: il file
# non viene eseguito). Non sovrascrive variabili già impostate. Non stampa valori.
carica_env() {
  local file="$1" riga nome valore
  while IFS= read -r riga || [ -n "$riga" ]; do
    riga="${riga%$'\r'}"
    riga="${riga#"${riga%%[![:space:]]*}"}"
    riga="${riga#export }"
    case "$riga" in
      ASC_KEY_ID=*|ASC_ISSUER_ID=*|ASC_KEY_PATH=*|APPLE_TEAM_ID=*) ;;
      *) continue ;;
    esac
    nome="${riga%%=*}"; valore="${riga#*=}"
    valore="${valore%"${valore##*[![:space:]]}"}"
    case "$valore" in
      \"*\") valore="${valore#\"}"; valore="${valore%\"}" ;;
      \'*\') valore="${valore#\'}"; valore="${valore%\'}" ;;
    esac
    [ -n "$valore" ] || continue
    [ -n "${!nome:-}" ] && continue
    export "$nome=$valore"
  done < "$file"
}

prepara_segreti() {
  fase "segreti"
  if [ -f "$ROOT/fastlane/.env" ]; then
    echo "segreti: fastlane/.env di Good Dose"
    carica_env "$ROOT/fastlane/.env"
    # fastlane carica da sé fastlane/.env; ASC_KEY_PATH relativo vale rispetto a questa root.
  else
    [ -f "$CREATE_ROOT/fastlane/.env" ] || fallito "segreti mancanti: né fastlane/.env qui né $CREATE_ROOT/fastlane/.env"
    echo "segreti: fastlane/.env di Create"
    carica_env "$CREATE_ROOT/fastlane/.env"
    case "${ASC_KEY_PATH:-}" in
      "") ;;
      /*) ;;
      "~/"*) export ASC_KEY_PATH="$HOME/${ASC_KEY_PATH#\~/}" ;;
      *) export ASC_KEY_PATH="$CREATE_ROOT/$ASC_KEY_PATH" ;;
    esac
  fi
  if [ -z "${APPLE_TEAM_ID:-}" ] && [ -f "$CREATE_ROOT/fastlane/Appfile" ]; then
    local t
    t="$(sed -nE 's/^[[:space:]]*team_id\(.*\|\|[[:space:]]*"([^"]+)".*/\1/p' "$CREATE_ROOT/fastlane/Appfile" | head -1)"
    [ -n "$t" ] && export APPLE_TEAM_ID="$t" && echo "team: dall'Appfile di Create"
  fi
  local mancano=""
  for v in ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_PATH APPLE_TEAM_ID; do
    if [ -n "${!v:-}" ]; then echo "$v: presente"; else mancano="$mancano $v"; fi
  done
  [ -z "$mancano" ] || fallito "segreti mancanti:$mancano (fastlane/.env di Good Dose o di Create, Appfile di Create)"
  if [ "${ASC_KEY_PATH#/}" != "$ASC_KEY_PATH" ] && [ ! -f "$ASC_KEY_PATH" ]; then
    fallito "il file della chiave API indicato da ASC_KEY_PATH non esiste"
  fi
}

xcodegen_pronto() {
  if ! command -v xcodegen >/dev/null 2>&1; then
    fase "installazione XcodeGen"
    command -v brew >/dev/null 2>&1 || fallito "xcodegen non c'è e Homebrew non è disponibile: installa xcodegen (brew install xcodegen)"
    brew install xcodegen || fallito "brew install xcodegen fallito"
  fi
  command -v xcodegen >/dev/null 2>&1 || fallito "xcodegen non trovato nemmeno dopo l'installazione"
  echo "xcodegen   $(xcodegen --version 2>/dev/null | head -1)"
}

bundle_install() {
  bundle config set --local path vendor/bundle >/dev/null
  if ! bundle check >/dev/null 2>&1; then
    fase "bundle install"
    bundle install || fallito "bundle install fallito"
  fi
}

fastlane_lane() {
  local OUT="$BASE/logs/$ID.fastlane.txt"
  bundle exec fastlane "$@" 2>&1 | tee "$OUT"
  local esito=${PIPESTATUS[0]}
  VERSIONE="$(grep -Eo 'VERSIONE: [^ ]+ \([0-9]+\)' "$OUT" | tail -1 | sed 's/VERSIONE: //')"
  if [ "$esito" -eq 0 ]; then
    NOTA="$NOTA $(grep -Eo '(BUNDLE_OK|APP_OK|APP_ASSENTE|ULTIMO_BUILD_TESTFLIGHT|PROGETTO|CARICATA|STATO_BUILD|FIX|GRUPPI_INTERNI|NESSUN_GRUPPO_INTERNO): .*' "$OUT" | tr '\n' ' ')"
    return 0
  fi
  NOTA="$NOTA $(grep -Eo '(APP_ASSENTE|error|Error|ERROR)[^\n]{0,200}' "$OUT" | tail -3 | tr '\n' ' ')"
  return 1
}

LANE="$(campo lane beta)"; CHANGELOG="$(campo changelog '')"; BUILDN="$(campo build_number 0)"
cd "$ROOT" || fallito "cartella $ROOT non raggiungibile"
scrivi_stato
echo "════════════════════════════════════════════════════════════════"
echo " Good Dose · richiesta remota · id $ID · $INIZIATO"
echo " root: $ROOT · lane: $LANE"
echo "════════════════════════════════════════════════════════════════"

fase "ambiente"
for c in python3 ruby bundle xcodebuild xcodegen brew; do printf '%-11s %s\n' "$c" "$(command -v $c || echo MANCANTE)"; done
xcodebuild -version 2>/dev/null | head -1

case "$LANE" in
  prepara)
    prepara_segreti
    bundle_install
    xcodegen_pronto
    fase "progetto Xcode (XcodeGen)"
    (cd ios && xcodegen generate) || fallito "xcodegen generate fallito"
    fase "registrazione bundle id"
    fastlane_lane ios registra || fallito "registrazione bundle id fallita:$NOTA"
    ;;
  beta)
    prepara_segreti
    bundle_install
    xcodegen_pronto
    fase "XcodeGen + Xcode → TestFlight"
    args=(ios beta)
    [ -n "$CHANGELOG" ] && args+=("changelog:$CHANGELOG")
    [ "$BUILDN" != "0" ] && args+=("build_number:$BUILDN")
    fastlane_lane "${args[@]}" || fallito "build/upload fallito:$NOTA"
    ;;
  registra|check|upload|sblocca)
    prepara_segreti
    bundle_install
    fase "fastlane ios $LANE"
    args=(ios "$LANE")
    [ "$LANE" = "upload" ] && [ -n "$CHANGELOG" ] && args+=("changelog:$CHANGELOG")
    [ "$LANE" = "sblocca" ] && [ "$BUILDN" != "0" ] && args+=("build_number:$BUILDN")
    fastlane_lane "${args[@]}" || fallito "fastlane $LANE fallito:$NOTA"
    ;;
  *)
    fallito "lane sconosciuta: $LANE"
    ;;
esac

STATO="ok"; FASE="finito"; scrivi_stato
echo
echo "════════════════════════════════════════════════════════════════"
echo " ESITO: ok · $LANE · $(( ($(date +%s) - T0) / 60 )) min"
echo " $NOTA"
echo "════════════════════════════════════════════════════════════════"
