#!/bin/bash
# Boots an iPhone simulator, enables the Saytwice keyboard, focuses the app's text box,
# then leaves and returns several times, saving a screenshot and the keyboard's logs each time.
set -x
OUT="$PWD/sim-out"; mkdir -p "$OUT"
APP="$PWD/host/KbdHost.app"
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
xcrun simctl spawn "$UDID" pluginkit -m -v -p com.apple.keyboard-service > "$OUT/pluginkit.txt" 2>&1
# restart so SpringBoard picks up the keyboard list
xcrun simctl shutdown "$UDID"; xcrun simctl boot "$UDID"; xcrun simctl bootstatus "$UDID" -b
open -a Simulator --args -CurrentDeviceUDID "$UDID"; sleep 15
shot() { xcrun simctl io "$UDID" screenshot "$OUT/$1.png"; }
xcrun simctl launch "$UDID" "$BID"; sleep 10; shot 01-first
idb connect "$UDID" >/dev/null 2>&1 || true
idb ui describe-all --udid "$UDID" > "$OUT/ui-before.txt" 2>&1
# tap the globe key to switch to the Saytwice keyboard
for t in 1 2 3 4 5 6; do
  idb ui tap --udid "$UDID" 197 808; sleep 2   # dismiss the one-time "slide to type" card if shown
  if xcrun simctl spawn "$UDID" log show --last 3m --style compact --predicate 'process == "SaytwiceKeyboard" AND eventMessage CONTAINS "KBDDIAG"' | grep -q bounds; then echo "keyboard up after $t"; break; fi
  idb ui tap --udid "$UDID" 43 813; sleep 6   # globe: next keyboard
done
shot 01c-ready
idb ui describe-all --udid "$UDID" > "$OUT/ui-after.txt" 2>&1
for i in 1 2 3 4 5; do
  xcrun simctl launch "$UDID" com.apple.Preferences; sleep 5
  xcrun simctl launch "$UDID" "$BID"; sleep 8; shot "02-return-$i"
done
xcrun simctl spawn "$UDID" log show --last 20m --style compact --info --debug --predicate 'eventMessage CONTAINS "KBDDIAG"' > "$OUT/kbd-log.txt" 2>&1
xcrun simctl spawn "$UDID" log show --last 20m --style compact --predicate 'process CONTAINS[c] "Keyboard" OR eventMessage CONTAINS[c] "simultaneously satisfy"' > "$OUT/kbd-all.txt" 2>&1
grep -o "KBDDIAG \(viewDidAppear\|didAppear+2s\) bounds=([^)]*)" "$OUT/kbd-log.txt" | tee "$OUT/summary.txt"
exit 0
