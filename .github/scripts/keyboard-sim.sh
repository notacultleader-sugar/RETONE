#!/bin/bash
# Boots an iPhone simulator, enables the Saytwice keyboard, focuses the app's text box,
# then leaves and returns several times, saving a screenshot and the keyboard's logs each time.
set -x
OUT="$PWD/sim-out"; mkdir -p "$OUT"
APP="$PWD/app/ios/build/Build/Products/Release-iphonesimulator/Saytwice.app"
BID=ca.notacult.apps.saytwice
KB=ca.notacult.apps.saytwice.keyboard
RT=$(xcrun simctl list runtimes -j | python3 -c "import json,sys;r=[x for x in json.load(sys.stdin)['runtimes'] if x['platform']=='iOS' and x['isAvailable']];print(sorted(r,key=lambda x:[int(p) for p in x['version'].split('.')])[-1]['identifier'])")
DT=$(xcrun simctl list devicetypes -j | python3 -c "import json,sys;d=[x['identifier'] for x in json.load(sys.stdin)['devicetypes'] if x['name'] in ('iPhone 16','iPhone 17','iPhone 16 Pro','iPhone 17 Pro')];print(d[-1])")
echo "runtime $RT device $DT"
defaults write com.apple.iphonesimulator ConnectHardwareKeyboard -bool false
UDID=$(xcrun simctl create kbtest "$DT" "$RT")
xcrun simctl boot "$UDID"; xcrun simctl bootstatus "$UDID" -b
xcrun simctl spawn "$UDID" defaults write .GlobalPreferences AppleKeyboards -array "$KB" "en_US@sw=QWERTY;hw=Automatic"
xcrun simctl spawn "$UDID" defaults write .GlobalPreferences AppleKeyboardsExpanded -int 1
xcrun simctl spawn "$UDID" defaults read .GlobalPreferences AppleKeyboards
xcrun simctl install "$UDID" "$APP"
# restart so SpringBoard picks up the keyboard list
xcrun simctl shutdown "$UDID"; xcrun simctl boot "$UDID"; xcrun simctl bootstatus "$UDID" -b
open -a Simulator --args -CurrentDeviceUDID "$UDID"; sleep 15
idb connect "$UDID" || true
shot() { xcrun simctl io "$UDID" screenshot "$OUT/$1.png"; }
xcrun simctl launch "$UDID" "$BID"; sleep 12; shot 01-app
idb ui describe-all --udid "$UDID" > "$OUT/01-ui.json" 2>&1
# find the text box and tap it
XY=$(python3 - "$OUT/01-ui.json" <<'PY'
import json,sys
try: els=json.load(open(sys.argv[1]))
except Exception: print("200 750"); sys.exit()
for e in els:
  t=(e.get('type') or '')+' '+str(e.get('AXLabel') or '')+' '+str(e.get('AXValue') or '')+' '+str(e.get('placeholder') or '')
  if 'TextArea' in t or 'TextField' in t or 'Type it' in t:
    f=e['frame']; print(int(f['x']+f['width']/2), int(f['y']+f['height']/2)); break
else: print("200 750")
PY
)
echo "tap $XY"; idb ui tap --udid "$UDID" $XY; sleep 6; shot 02-focused
for i in 1 2 3 4; do
  xcrun simctl launch "$UDID" com.apple.Preferences; sleep 5
  xcrun simctl launch "$UDID" "$BID"; sleep 7; shot "03-return-$i"
  idb ui tap --udid "$UDID" $XY; sleep 4; shot "04-return-$i-tapped"
done
idb ui describe-all --udid "$UDID" > "$OUT/05-ui.json" 2>&1
xcrun simctl spawn "$UDID" log show --last 20m --style compact --predicate 'eventMessage CONTAINS "KBDDIAG"' > "$OUT/kbd-log.txt" 2>&1
xcrun simctl spawn "$UDID" log show --last 20m --style compact --predicate 'process CONTAINS "Keyboard" OR eventMessage CONTAINS[c] "Unable to simultaneously"' > "$OUT/kbd-all.txt" 2>&1
grep -c KBDDIAG "$OUT/kbd-log.txt"
exit 0
