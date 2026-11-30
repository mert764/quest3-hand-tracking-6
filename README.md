# NAVE · From Scent to Signal to Space

An open, walkable data pavilion generated from an EEG-derived recording. Explore on desktop or Meta Quest 3 with WebXR hand tracking.

- **3D space (desktop + VR):** `index.html`
- **Data analysis:** `analysis.html` (all numbers computed in the browser from `data/student_a.csv`)
- `?env=sample` opens the earlier 1:70 sample architecture (locomotion test environment).

## The idea

One 560-second scent session becomes an open, walkable data pavilion. A winding promenade traces time; tall light fins and monumental thresholds shift with the headset-derived signals. A field of drifting particles evokes the lemon, rose, orange and almond blend. The spatial language is an original generative environment, made to be experienced from within.

**Where you stand is when.** Attention shapes fin height and particle brightness. Meditation opens the fins outward. Arousal colors the light from periwinkle through magenta to amber. Poor-signal intervals appear as pale forms without invented values. A moving beacon replays the recording in real time.

| Recording signal | Spatial behaviour |
|---|---|
| elapsed time | position along the winding promenade; 0.45 m per second |
| attention | height of the freestanding light fins and brightness of nearby particles |
| meditation | lateral opening and spread of the fins |
| arousal | fin and path color, from periwinkle through magenta to amber |
| invalid / poor signal | pale, low intensity forms without an inferred value |
| session time | a moving beacon replays the original recording in real time |

Indices are headset-derived 0–100 values, not raw EEG, not emotion, not memory content. The file has no stimulus marker, so the space shows
time, not "response to a scent"; see `analysis.html` for evidence status and limits.

Rendering is designed for Quest: data fins, two architectural thresholds, path lighting, 2,400 particles, additive blending and no post-processing.
Geometry is produced by pure functions (`js/shell.js`) that are unit-tested.

## Using your own / other students' data

"Load data" (multiple files allowed) adds datasets to a dropdown. Required columns: `attention, meditation, calm, arousal`; optional `elapsed_s, valid, signal_flag, participant_label`.
Files are processed locally and never uploaded. `?data=data/other.csv` loads a different default file.

**Privacy:** the repo copy is pseudonymised (no wall-clock timestamps, no name in file name or content). Publish data only with the participant's consent.

---

## Locomotion layer · WebXR Quest 3 hand tracking (1:70 capable)

Meta Quest 3 (native WebXR Hand Tracking) ve masaüstü (webcam + MediaPipe) üzerinde çalışan, kontrolcüsüz,
yalnızca el hareketleriyle gezilen Three.js deneyimi. Backend, Node sunucusu veya build adımı **gerekmez**;
saf statik dosyalardır ve GitHub Pages'te çalışır.

## Doğrulama durumu (dürüst not)

NAVE sahnesi (`chamber.js`, `main.js` bağlantıları) ve VR/webcam kısımları **tarayıcıda/Quest'te test EDİLMEDİ**. Veri okuma, normalizasyon, spiral geometrisi ve analiz sayfası test edildi (`npm test`: 52 test; `analysis.html` headless Chromium ile açıldı, hatasız render).


| Madde | Durum |
|---|---|
| Jest algılama + hareket + ölçek matematiği | **Otomatik testlerle doğrulandı** (`npm test`, 52 test, Node) |
| Tüm JS dosyalarında sözdizimi | `node --check` ile doğrulandı |
| Quest 3'te Enter VR, native hand tracking, jest hissi, eşik ayarı | **Gerçek cihazda test EDİLMEDİ** |
| Masaüstünde webcam + MediaPipe | **Gerçek webcam ile test EDİLMEDİ** |

Eşik değerleri (`js/gestures.js` → `XR_CONFIG`, `DESKTOP_CONFIG`) makul başlangıç değerleridir; cihazda
denerken ayarlanması gerekebilir. Kesin davranış için aşağıdaki Quest test listesini uygulayın.

## Dosya yapısı

```text
webxr-quest3/
├── analysis.html         # data analizi sayfası
├── data/student_a.csv    # kimliksiz veri kopyası
├── index.html            # arayüz + importmap (three@0.160.0, jsDelivr)
├── css/style.css
├── js/
│   ├── main.js           # sahne, döngü, UI, model yükleyici
│   ├── xr-manager.js     # immersive-vr oturumu + VR içi durum göstergesi
│   ├── hand-tracking.js  # WebXR el eklemleri + el çizimi (InstancedMesh)
│   ├── data.js           # CSV okuma, temizleme, normalizasyon, özet (testli)
│   ├── spiral.js         # yol geometrisi: yılankavi yol (+ eski spiral) (testli)
│   ├── shell.js          # kemerli kabuk geometrisi + parçacıklar (testli)
│   ├── chamber.js        # veri → mekân eşlemesi + atmosfer
│   ├── gestures.js       # ORTAK jest motoru (DOM/THREE'siz, test edilebilir)
│   ├── locomotion.js     # ölçek sistemi + yürüme/dönme
│   └── desktop-hands.js  # webcam + MediaPipe Hand Landmarker
├── assets/models/        # .glb / .gltf modelleri buraya
├── tests/                # node:test ile jest ve hareket testleri
├── package.json          # yalnızca "npm test" için
└── README.md
```

Tüm yollar göreli olduğundan `https://kullanici.github.io/depo/` gibi alt dizinlerde sorunsuz çalışır.

## Kontroller

| Hareket | Eylem |
|---|---|
| Başparmak + işaret parmağı pinch (basılı tut) | İleri yürü (bakılan yatay yönde) |
| Başparmak + serçe pinch | Sağa dön |
| Başparmak + yüzük parmağı pinch | Sola dön |
| Pinch yok / el kayıp | Dur |
| Başparmak + **orta** parmak | Engelleyici: eylem yok (yanlış tetiklemeyi önler) |

Masaüstü test kısayolları: **W** ileri, **E** sağa, **Q** sola; fare ile sürükleyerek etrafa bakılır.

### Jest algılama (gestures.js)

- Her el için başparmak ucu ile ilgili parmak ucu arasındaki mesafe, **el büyüklüğüne** bölünür:
  `oran = |başparmakUcu − parmakUcu| / |bilek − ortaParmakMCP|`. Böylece eşikler farklı el boyutlarından bağımsızdır.
- **Hysteresis:** oran `pressRatio` (XR 0.25) altına inince pinch başlar, `releaseRatio` (XR 0.38) üstüne çıkınca biter.
  Başlamak için `engageFrames` (2) ardışık kare gerekir (tek karelik titreşimi eler).
  Masaüstü eşikleri (0.30 / 0.45) webcam gürültüsü için daha geniştir.
- **Öncelik:** aynı anda birden çok pinch varsa tek kazanan seçilir: (1) zaten aktif jest korunur
  (`switchMargin` 0.08), (2) aksi halde en kapalı pinch, (3) aynı elde iki aday `ambiguityEps` (0.03) içindeyse belirsiz → eylem yok,
  (4) kazanan orta parmaksa eylem yok.
- El kaybolunca (kameradan çıkma, takip kaybı) o elin tüm durumu anında sıfırlanır → hareket durur.
- İki el de izlenir; herhangi bir el jest yapabilir. Quest (WebXR eklem pozları) ve masaüstü (MediaPipe `worldLandmarks`)
  **aynı** `GestureEngine.update({left, right})` fonksiyonuna girer.

## 1:70 ölçek yöntemi (locomotion.js)

Dört kavram birbirinden ayrılmıştır:

1. **Sahne birimi:** 1 birim = 1 metre (maketin kendi metresi).
2. **Maket ölçeği:** `1/70`. Örnek ortam gerçek metrelerle çizilir ve `1/70` ile ölçeklenerek maket olur
   (gerçek 14 m bina → sahnede 0.2 birim). Hazır bir maket GLB'si zaten maket ölçeğindeyse ölçek 1 kalır.
3. **Görüntüleyici (rig) ölçeği:** kamera ve eller `rig` grubunun çocuğudur; **tek** dönüşüm olarak `rig.scale = 1/70` uygulanır.
4. **XR tracking:** WebXR'ın verdiği baş/el pozları fiziksel (gerçek) metredir ve **elle ölçeklenmez**; rig içinde olduğu gibi kalır,
   rig ölçeği onları sahneye çevirir.

Sonuç: Kullanıcının fiziksel göz yüksekliği `h` metre ise sahnedeki göz yüksekliği `h/70` olur (1.60 m → ≈ 0.02286 birim).
Göz yüksekliği **zorlanmaz**: `local-floor` kullanıldığında doğrudan Quest'in gerçek baş yüksekliğinden gelir; çömelince/kalkınca doğal olarak değişir.
`local-floor` yoksa `local` yedeği kullanılır ve yalnızca bu durumda rig'e `1.60/70` yükseklik ofseti eklenir.

Ölçek rig'de olduğu için:

- Fiziksel adım (gerçek dünyada yürüme) de 1/70 olur: 1 m fiziksel adım = 1/70 birim sahne.
- Yürüme hızı insan ölçeğinde tanımlıdır (`walkSpeed = 1.6 m/s`) ve sahnede `1.6/70` birim/sn olur;
  yani kullanıcı maketin içinde "gerçek insan gibi" yürür.
- Eller aynı rig içinde olduğundan göz–el oranı bozulmaz.

Farklı oranı denemek için URL'ye `?scale=100` ekleyin (varsayılan 70).

### Hareket

- Yürüme yönü baş kuaterniyonundan alınır, **yatay düzleme izdüşürülür** (dikey bakış etkilemez; tam dikey bakışta son yatay yön korunur).
- Pinch bırakılınca yürüyüş **anında** durur. Hız artışı yumuşaktır (τ = 0.08 sn).
- Dönüş rig'in dünya Y ekseni etrafındadır ve başın dünya konumunu sabit tutar (kafa etrafında döner, kullanıcı kayıp gitmez).
- Tüm hareket `deltaTime` ile ölçeklenir (testle 30/60/144 fps eşitliği doğrulandı); `dt` en fazla 0.1 sn ile sınırlıdır.

## Yerelde çalıştırma

```bash
cd webxr-quest3
python3 -m http.server 8080      # veya: npx serve
# Tarayıcı: http://localhost:8080
```

`localhost` güvenli bağlam sayıldığından webcam burada çalışır. `file://` ile açmayın (ES Modules ve kamera çalışmaz).

## GitHub Pages'e yayınlama

1. Klasörün içeriğini bir GitHub deposuna yükleyin (`index.html` depo kökünde olsun).
2. **Settings → Pages → Build and deployment → Source: Deploy from a branch**, branch `main`, klasör `/ (root)`.
3. Birkaç dakika sonra `https://<kullanici>.github.io/<depo>/` adresi yayında olur (HTTPS, WebXR ve kamera için gereklidir).
4. İsterseniz kök dizine boş bir `.nojekyll` dosyası ekleyin (zorunlu değil).

## Quest 3 test talimatı

1. Quest 3'te **Ayarlar → Hareket takibi → El ve vücut takibi**'ni açın; kontrolcüleri bırakın (el takibi için kontrolcüler kullanılmamalı).
2. Quest Browser'da yukarıdaki GitHub Pages adresini açın. **Enter VR** düğmesi aktifleşmelidir.
3. **Enter VR**'a basın. Ellerinizi görün: eklem küreleri çizilmeli, alt görüş alanında durum göstergesi (◀ ▲ ▶ ve L/R noktaları) görünmeli.
4. Test listesi:
   - [ ] Başparmak+işaret tutulunca ileri yürünüyor; bırakınca anında duruyor.
   - [ ] Başparmak+serçe sağa, başparmak+yüzük sola dönüyor.
   - [ ] Başı çevirip yürününce yön, bakılan yatay yönde; yukarı/aşağı bakmak hızı değiştirmiyor.
   - [ ] Eller görüş dışına çıkınca hareket duruyor ("Ellerinizi gösterin" uyarısı çıkıyor).
   - [ ] Çömelip kalkınca göz yüksekliği doğal değişiyor.
   - [ ] Sahnedeki 1.70 m'lik turuncu figür ve 2 m'lik direk, gerçek bir insanı gözünüzün hizasında olacak şekilde gösteriyor.
   - [ ] Tarayıcıyı/oturumu kapatınca (sistem menüsü) masaüstü arayüzü hatasız dönüyor.
5. Jest hassasiyetini hissettiğiniz gibi ayarlayın: `js/gestures.js` → `XR_CONFIG.pressRatio / releaseRatio`.
   Sürekli yanlış tetikleme olursa `pressRatio`'yu düşürün; zor tetikleniyorsa artırın.
6. Hata ayıklama için Quest Browser'ı bilgisayardan `chrome://inspect` ile uzaktan inceleyebilirsiniz.

## Masaüstü test talimatı

1. Sayfayı açın, **Start Camera**'ya basıp açık izin penceresini onaylayın (görüntü yalnızca tarayıcıda işlenir, kaydedilmez).
2. Sol altta video üzerinde el iskeleti çizilir; aktif pinch yeşil işaretlenir. Debug panelinde aktif el, jest ve oranlar görünür.
3. Pinch yapın; sahnede ileri/sağ/sol hareket görürsünüz. **Stop Camera** akışı ve modeli kapatır.
4. Kamera izni reddedilirse arayüzde anlaşılır bir hata görünür; klavye (W/E/Q) çalışmaya devam eder.

> Not: Webcam'de MediaPipe `worldLandmarks` (metre) kullanılır, el boyutu normalizasyonu bu yüzden aynı mantıkla çalışır.
> Sağ/sol el etiketi webcam'in aynasız akışı nedeniyle değiştirilir (`desktop-hands.js`); tek el kullanımında fark etmez.

## Maket modeli (.glb/.gltf) yükleme

`.glb` dosyasını `assets/models/` içine koyun ve:

```text
https://.../index.html?model=assets/models/bina.glb&authored=full&replace=1
```

- `authored=full`: dosya gerçek ölçekli (1 birim = 1 m bina) → otomatik 1/70 uygulanır.
- `authored=maquette` (varsayılan): dosya zaten maket ölçeğinde (1 birim = 1 maket metresi) → ölçek 1.
- `replace=1`: örnek ortamı kaldırır.

Konsoldan: `webxrApp.loadModel('assets/models/bina.glb', { authored: 'full', position: [0,0,0] })`.
Modelin başlangıç noktası `locomotion.setStart({x, z, yawDeg})` ile (gerçek metre) ayarlanabilir.

## Otomatik testler

```bash
npm test        # Node 18+; bağımlılık yok (node:test)
```

Kapsam: normalize pinch oranı, hysteresis, titreşim filtresi, öncelik/belirsizlik, orta parmak engeli, el kaybı,
iki el, MediaPipe/WebXR adaptörleri, 1:70 ölçek, kare hızı bağımsızlığı, yatay yürüme (dikey bakışta sabit), kafa etrafında dönüş,
anında durma, başlangıç/sınır.

## Bilinen sınırlar

- Test edilmemiş: Quest 3 cihazı, gerçek webcam. Eşikler cihazda ayar gerektirebilir.
- Çarpışma yok; yalnızca başlangıçtan 60 gerçek metre yarıçaplı bir hareket sınırı var.
- MediaPipe modeli (Google depolama) ve kütüphane (jsDelivr) çalışma anında indirilir; webcam modu internet gerektirir.
- Quest Browser'da `enabledFeatures` desteklenmezse hand-tracking durumu "bilinmiyor" kabul edilir ve el geldiğinde çalışır.
