# Android build & signing
```bash
cd android-app
./tool/setup_android.sh            # generates android/ via flutter create and adds permissions
flutter pub get
flutter build apk --release --dart-define=API_URL=https://hrms.yourdomain.com
flutter build appbundle --release --dart-define=API_URL=https://hrms.yourdomain.com
```
Outputs: `build/app/outputs/flutter-apk/app-release.apk`, `build/app/outputs/bundle/release/app-release.aab`.
Play Store signing: `keytool -genkey -v -keystore upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload`, create `android/key.properties`, and set `signingConfigs.release` in `android/app/build.gradle` (Flutter docs: "Build and release an Android app"). Keep the keystore safe.
Permissions used: location (fine/background, foreground service with visible notification), camera, notifications, exact alarms (optional). Play Console requires a background-location declaration and a privacy policy explaining work-hours tracking.
