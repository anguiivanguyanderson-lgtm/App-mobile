# 📱 Guide — Build FileShare APK (Android)

## Prérequis

1. **Node.js** ≥ 18 installé
2. **Android Studio** installé ([download](https://developer.android.com/studio))
3. Le projet FileShare cloné localement

---

## 🚀 Build rapide (étape par étape)

### Étape 1 — Compiler le web app

```bash
cd fileshare-app

# Installer les dépendances
npm install

# Compiler pour la production
npm run build
```

→ Le fichier `dist/index.html` est généré (tout-en-un, ~1 MB).

### Étape 2 — Copier le fichier dans l'asset Android

```bash
# Créer le dossier asset
mkdir -p android/app/src/main/assets

# Copier le build web dans l'asset Android
cp dist/index.html android/app/src/main/assets/index.html
```

### Étape 3 — Ouvrir dans Android Studio

```bash
# Ouvrir le projet Android
open -a "Android Studio" android/
```

Ou via Android Studio :
- **File → Open** → sélectionner le dossier `android/`

### Étape 4 — Attendre la synchronisation Gradle

Android Studio va :
1. Télécharger les dépendances Gradle
2. Synchroniser le projet
3. Indexer le code

→ Attendre que le badge en bas à droite affiche "Gradle sync finished"

### Étape 5 — Construire l'APK

**Via Android Studio :**
1. Menu **Build → Build Bundle(s) / APK(s) → Build APK(s)**
2. Attendre la compilation (~30-60 secondes)
3. Clique sur **"locate"** quand la notification apparaît
4. Le fichier APK est dans `android/app/build/outputs/apk/debug/app-debug.apk`

**Via ligne de commande :**
```bash
cd android
./gradlew assembleDebug
# APK dans: app/build/outputs/apk/debug/app-debug.apk
```

### Étape 6 — Installer sur ton téléphone

**Option A — Via USB :**
1. Active "Débogage USB" sur ton téléphone (Paramètres → À propos → tap 7× sur "Numéro de build" → retour → Options développeur → Débogage USB)
2. Connecte le téléphone en USB
3. Lance l'APK :
```bash
adb install android/app/build/outputs/apk/debug/app-debug.apk
```

**Option B — Transfert direct :**
1. Envoie l'APK par email / WhatsApp / AirDrop / USB
2. Ouvre le fichier sur le téléphone
3. Autorise l'installation de sources inconnues
4. Installe

### Étape 7 — Lancer l'app ! 🎉

Trouve "FileShare" dans le launcher de ton téléphone.

---

## 🔒 Build Release (APK signé)

Pour publier sur le Play Store ou distribuer officiellement :

### 1. Générer une clé de signature

```bash
keytool -genkey -v -keystore fileshare-release.jks -alias fileshare -keyalg RSA -keysize 2048 -validity 10000
```

→ Note le mot de passe que tu crées !

### 2. Configurer Gradle

Dans `android/app/build.gradle`, dans `android { signingConfigs { ... } }`, ajouter :

```groovy
android {
    signingConfigs {
        release {
            storeFile file("fileshare-release.jks")
            storePassword "TON_MOT_DE_PASSE"
            keyAlias "fileshare"
            keyPassword "TON_MOT_DE_PASSE"
        }
    }
    buildTypes {
        release {
            signingConfig signingConfigs.release
        }
    }
}
```

### 3. Build release

```bash
cd android
./gradlew assembleRelease
```

APK signé dans : `app/build/outputs/apk/release/app-release.apk`

---

## 📲 Installer sans ordinateur (APK direct)

Si tu n'as pas Android Studio, tu peux **pré-générer** l'APK via GitHub Actions.

Crée `.github/workflows/android.yml` :

```yaml
name: Build Android APK

on:
  push:
    branches: [main]

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: '20'

      - name: Build Web
        run: |
          npm install
          npm run build
          mkdir -p android/app/src/main/assets
          cp dist/index.html android/app/src/main/assets/

      - name: Setup JDK 17
        uses: actions/setup-java@v4
        with:
          java-version: '17'
          distribution: 'temurin'

      - name: Setup Android SDK
        uses: android-actions/setup-android@v3

      - name: Build APK
        working-directory: android
        run: |
          chmod +x gradlew
          ./gradlew assembleDebug

      - name: Upload APK
        uses: actions/upload-artifact@v4
        with:
          name: fileshare-apk
          path: android/app/build/outputs/apk/debug/app-debug.apk
```

→ Push sur GitHub → Actions → télécharger l'APK depuis "Artifacts"

---

## 🛠️ Architecture de l'APK

```
android/
├── app/
│   ├── build.gradle          ← Configuration du module
│   ├── proguard-rules.pro    ← Minification
│   └── src/main/
│       ├── AndroidManifest.xml
│       ├── kotlin/com/fileshare/app/
│       │   └── MainActivity.kt   ← WebView wrapper
│       ├── assets/
│       │   └── index.html        ← L'app web (copiée ici)
│       ├── layout/
│       │   └── activity_main.xml ← Layout WebView
│       └── res/                  ← Icônes, thème, etc.
├── build.gradle              ← Gradle root
├── settings.gradle
└── gradle.properties
```

### Ce que fait l'APK :

| Fonctionnalité | Support |
|---|---|
| WebRTC P2P | ✅ |
| Caméra (QR Scanner) | ✅ (permission demandée) |
| Microphone (Calls) | ✅ (permission demandée) |
| Stockage local | ✅ (DOM Storage) |
| Full-screen mode | ✅ (barres cachées) |
| Dark theme natif | ✅ (status bar noire) |
| Deep links | ✅ (`fileshare://join?code=XXX`) |
| Wake Lock | ✅ (écran allumé) |
| File input | ✅ (chooser système) |
| Audio/Video playback | ✅ |
| Hors-ligne (cache) | ✅ (cache WebView) |
| Offline LAN QR | ✅ (WebRTC natif) |

---

## ❓ Problèmes courants

| Erreur | Solution |
|---|---|
| "SDK not found" | Installer Android SDK via Android Studio |
| "Gradle version error" | Mettre à jour Android Studio |
| Camera doesn't work | Vérifier les permissions dans Paramètres → Apps → FileShare → Permissions |
| WebRTC fails | Vérifier que `INTERNET` permission est activée |
| Blank screen | L'APK charge `index.html` depuis les assets — vérifier que le build a été copié |

---

## 📊 Taille finale

| Composant | Taille |
|---|---|
| index.html (inlined) | ~1.2 MB |
| Code Android (Kotlin) | ~50 KB |
| Icônes + ressources | ~30 KB |
| **APK total** | **~3-4 MB** |

---

Version: 3.0.0
Dernière mise à jour: Mai 2026
