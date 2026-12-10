#!/usr/bin/env bash
# Manual signing for the iOS build on a macOS runner. Never prints secrets.
# Usage: scripts/ios-sign.sh export|upload
#   export = write a signed App Store .ipa to $RUNNER_TEMP/export (no upload anywhere)
#   upload = same, then send it to App Store Connect (TestFlight only; used by the disabled testflight job)
# Env: IOS_DIST_P12_BASE64, IOS_DIST_P12_PASSWORD, IOS_APPSTORE_PROFILE_BASE64, APPLE_TEAM_ID,
#      ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8_BASE64 (the last three only for upload), BUILD_NUMBER (optional)
set -euo pipefail
MODE="${1:-export}"
BUNDLE_ID="com.betspapa.scores"
T="${RUNNER_TEMP:?}"
for name in IOS_DIST_P12_BASE64 IOS_DIST_P12_PASSWORD IOS_APPSTORE_PROFILE_BASE64 APPLE_TEAM_ID; do
  [ -n "${!name:-}" ] || { echo "$name is missing"; exit 1; }
done

KC="$T/signing.keychain-db"
KCPASS="$(uuidgen)"
security create-keychain -p "$KCPASS" "$KC"
security set-keychain-settings -lut 21600 "$KC"
security unlock-keychain -p "$KCPASS" "$KC"
echo "$IOS_DIST_P12_BASE64" | base64 --decode > "$T/dist.p12"
security import "$T/dist.p12" -k "$KC" -P "$IOS_DIST_P12_PASSWORD" -T /usr/bin/codesign -T /usr/bin/security >/dev/null
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KCPASS" "$KC" >/dev/null
security list-keychains -d user -s "$KC" $(security list-keychains -d user | tr -d '"')
rm -f "$T/dist.p12"
IDENTITY="$(security find-identity -v -p codesigning "$KC" | awk '/[0-9A-F]{40}/ {print $2; exit}')"
[ -n "$IDENTITY" ] || { echo "No signing identity in the keychain"; exit 1; }

PROFILE="$T/profile.mobileprovision"
echo "$IOS_APPSTORE_PROFILE_BASE64" | base64 --decode > "$PROFILE"
security cms -D -i "$PROFILE" > "$T/profile.plist"
PROFILE_NAME="$(/usr/libexec/PlistBuddy -c 'Print :Name' "$T/profile.plist")"
PROFILE_UUID="$(/usr/libexec/PlistBuddy -c 'Print :UUID' "$T/profile.plist")"
echo "Profile: $PROFILE_NAME ($PROFILE_UUID); app id $(/usr/libexec/PlistBuddy -c 'Print :Entitlements:application-identifier' "$T/profile.plist"); aps-environment $(/usr/libexec/PlistBuddy -c 'Print :Entitlements:aps-environment' "$T/profile.plist")"
mkdir -p "$HOME/Library/MobileDevice/Provisioning Profiles"
cp "$PROFILE" "$HOME/Library/MobileDevice/Provisioning Profiles/$PROFILE_UUID.mobileprovision"

xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$T/Betspapa.xcarchive" \
  DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CODE_SIGN_STYLE=Manual \
  CODE_SIGN_IDENTITY="$IDENTITY" PROVISIONING_PROFILE_SPECIFIER="$PROFILE_NAME" \
  OTHER_CODE_SIGN_FLAGS="--keychain $KC" \
  CURRENT_PROJECT_VERSION="${BUILD_NUMBER:-1}" \
  archive | tail -n 25

DEST=export
[ "$MODE" = upload ] && DEST=upload
cat > "$T/export.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>$DEST</string>
  <key>teamID</key><string>$APPLE_TEAM_ID</string>
  <key>signingStyle</key><string>manual</string>
  <key>signingCertificate</key><string>$IDENTITY</string>
  <key>provisioningProfiles</key><dict><key>$BUNDLE_ID</key><string>$PROFILE_NAME</string></dict>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
PLIST
if [ "$MODE" = upload ]; then
  mkdir -p "$T/asc"
  echo "$ASC_KEY_P8_BASE64" | base64 --decode > "$T/asc/AuthKey_${ASC_KEY_ID}.p8"
  chmod 600 "$T/asc/AuthKey_${ASC_KEY_ID}.p8"
  xcodebuild -exportArchive -archivePath "$T/Betspapa.xcarchive" -exportOptionsPlist "$T/export.plist" -exportPath "$T/export" \
    -authenticationKeyPath "$T/asc/AuthKey_${ASC_KEY_ID}.p8" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID" | tail -n 25
  rm -rf "$T/asc"
else
  xcodebuild -exportArchive -archivePath "$T/Betspapa.xcarchive" -exportOptionsPlist "$T/export.plist" -exportPath "$T/export" | tail -n 25
  ls -la "$T/export"
  rm -rf "$T/ipa" && unzip -q -o "$T/export/App.ipa" -d "$T/ipa"
  echo "--- signature"
  codesign -dvv "$T/ipa/Payload/App.app" 2>&1 | grep -E "^(Identifier|Authority|TeamIdentifier)" || true
  codesign --verify --strict --verbose=2 "$T/ipa/Payload/App.app" 2>&1 | tail -2 || true
  echo "--- entitlements"
  codesign -d --entitlements :- "$T/ipa/Payload/App.app" 2>/dev/null | grep -E "aps-environment|application-identifier|get-task-allow" -A1 || true
fi
