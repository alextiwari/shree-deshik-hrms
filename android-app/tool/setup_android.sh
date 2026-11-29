#!/usr/bin/env bash
# Generates the Android platform folder with Flutter's own template, then applies the app's permissions & settings.
# Requires Flutter SDK 3.24+ and Android SDK (API 34). Run from android-app/.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -d android ] || flutter create --platforms=android --org com.shreedeshik --project-name sdi_employee .
rm -f test/widget_test.dart   # template test refers to the template app, not ours
M=android/app/src/main/AndroidManifest.xml
python3 - "$M" <<'PY'
import sys,re
p=sys.argv[1]; s=open(p).read()
perms = ["INTERNET","ACCESS_FINE_LOCATION","ACCESS_COARSE_LOCATION","ACCESS_BACKGROUND_LOCATION","FOREGROUND_SERVICE","FOREGROUND_SERVICE_LOCATION","POST_NOTIFICATIONS","CAMERA","RECEIVE_BOOT_COMPLETED","SCHEDULE_EXACT_ALARM","VIBRATE","WAKE_LOCK"]
add = "".join(f'    <uses-permission android:name="android.permission.{x}"/>\n' for x in perms if x not in s)
s = s.replace("<application", add + "    <application", 1)
s = s.replace('android:label="sdi_employee"', 'android:label="SDI Employee"')
if 'usesCleartextTraffic' not in s: s = s.replace("<application", '<application android:usesCleartextTraffic="false"', 1)
open(p,'w').write(s)
PY
# minSdk 23 required by geolocator/secure storage; target the latest SDK installed by Flutter
sed -i 's/minSdk = flutter.minSdkVersion/minSdk = 23/' android/app/build.gradle* 2>/dev/null || true
# flutter_local_notifications requires core library desugaring
python3 - <<'PY'
import glob,re
for g in glob.glob('android/app/build.gradle*'):
    s=open(g).read()
    kts=g.endswith('.kts')
    if 'coreLibraryDesugaringEnabled' not in s:
        s=re.sub(r'compileOptions\s*\{', 'compileOptions {\n        ' + ('isCoreLibraryDesugaringEnabled = true' if kts else 'coreLibraryDesugaringEnabled true'), s, count=1)
    if 'desugar_jdk_libs' not in s:
        dep = ('    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.2")' if kts else "    coreLibraryDesugaring 'com.android.tools:desugar_jdk_libs:2.1.2'")
        if re.search(r'^dependencies\s*\{', s, re.M): s=re.sub(r'^dependencies\s*\{', 'dependencies {\n'+dep, s, count=1, flags=re.M)
        else: s += '\ndependencies {\n'+dep+'\n}\n'
    open(g,'w').write(s)
PY
echo "Android platform ready. Build: flutter build apk --release --dart-define=API_URL=https://your-server"
