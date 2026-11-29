"""Switch the generated Gradle file from debug signing to the release keystore described in android/key.properties."""
import glob, re
for g in glob.glob('android/app/build.gradle*'):
    s = open(g).read(); kts = g.endswith('.kts')
    if 'sdiRelease' in s: continue
    if kts:
        head = 'import java.util.Properties\nimport java.io.FileInputStream\nval keyProps = Properties().apply { val f = rootProject.file("key.properties"); if (f.exists()) load(FileInputStream(f)) }\n'
        cfg = '''    signingConfigs {
        create("sdiRelease") {
            storeFile = file(keyProps["storeFile"] as String)
            storePassword = keyProps["storePassword"] as String
            keyAlias = keyProps["keyAlias"] as String
            keyPassword = keyProps["keyPassword"] as String
        }
    }
'''
        s = re.sub(r'^(plugins\s*\{[^}]*\})', r'\1\n' + head.replace('\\', '\\\\'), s, count=1, flags=re.M) if 'plugins {' in s else head + s
        s = s.replace('    buildTypes {', cfg + '    buildTypes {', 1)
        s = s.replace('signingConfig = signingConfigs.getByName("debug")', 'signingConfig = signingConfigs.getByName("sdiRelease")')
    else:
        head = "def keyProps = new Properties()\ndef kf = rootProject.file('key.properties')\nif (kf.exists()) { keyProps.load(new FileInputStream(kf)) }\n"
        cfg = "    signingConfigs {\n        sdiRelease {\n            storeFile file(keyProps['storeFile'])\n            storePassword keyProps['storePassword']\n            keyAlias keyProps['keyAlias']\n            keyPassword keyProps['keyPassword']\n        }\n    }\n"
        s = s.replace('android {', head + 'android {', 1).replace('    buildTypes {', cfg + '    buildTypes {', 1).replace('signingConfig = signingConfigs.debug', 'signingConfig = signingConfigs.sdiRelease').replace('signingConfig signingConfigs.debug', 'signingConfig signingConfigs.sdiRelease')
    open(g, 'w').write(s); print('release signing applied to', g)
