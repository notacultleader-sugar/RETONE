#!/bin/bash
# make.sh <out.appex> <flags...>   flags: openaccess ipad min26
set -e
OUT="$1"; shift
FLAGS=" $* "
mkdir -p "$OUT"
SDK=$(xcrun --sdk iphonesimulator --show-sdk-path)
MIN=16.4; [[ "$FLAGS" == *" min26 "* ]] && MIN=26.0
xcrun -sdk iphonesimulator swiftc -target arm64-apple-ios$MIN-simulator -sdk "$SDK" -application-extension \
  -module-name SaytwiceKeyboard -Xlinker -e -Xlinker _NSExtensionMain \
  .github/kbd-template/KeyboardViewController.swift -o "$OUT/SaytwiceKeyboard"
OA=false; [[ "$FLAGS" == *" openaccess "* ]] && OA=true
FAM="<integer>1</integer>"; [[ "$FLAGS" == *" ipad "* ]] && FAM="<integer>1</integer><integer>2</integer>"
cat > "$OUT/Info.plist" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>ca.notacult.apps.saytwice.keyboard</string>
<key>CFBundleExecutable</key><string>SaytwiceKeyboard</string>
<key>CFBundleName</key><string>SaytwiceKeyboard</string>
<key>CFBundleDisplayName</key><string>Saytwice</string>
<key>CFBundlePackageType</key><string>XPC!</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array>
<key>MinimumOSVersion</key><string>$MIN</string>
<key>UIDeviceFamily</key><array>$FAM</array>
<key>NSExtension</key><dict>
  <key>NSExtensionAttributes</key><dict>
    <key>IsASCIICapable</key><false/>
    <key>PrefersRightToLeft</key><false/>
    <key>PrimaryLanguage</key><string>en-US</string>
    <key>RequestsOpenAccess</key><$OA/>
  </dict>
  <key>NSExtensionPointIdentifier</key><string>com.apple.keyboard-service</string>
  <key>NSExtensionPrincipalClass</key><string>SaytwiceKeyboard.KeyboardViewController</string>
</dict>
</dict></plist>
PL
