# LETTERBLADE

**Yaz, kes, hayatta kal.** Karanlık bir zindanda bir şövalyesin; kelimeler gökten düşer,
yere inince seni kovalar. Bir kelimeyi ancak harf harf yazarak öldürebilirsin: her doğru
harf kılıcından bir mermi çıkarır, kelimeyi sarsar ve yavaşlatır.

Oyun asla bitmez; her 5. katta **Söylenmeyen** patronu gelir. Arayüz ve düşen kelimeler
İngilizce + Türkçe'dir. Tüm görseller ve sesler kodla üretilir — projede dışarıdan alınmış
hiçbir görsel, ses ya da yazı tipi yoktur.

## Oyna

**Canlı site (GitHub Pages):** https://mblrkose.github.io/letterblade/

Tarayıcıda açılır, kurulum yoktur. Müzik çalar da aynı sitede:
https://mblrkose.github.io/letterblade/music/

Aynı sitenin Netlify aynası: https://letterblade.netlify.app

### Kontroller

| Tuş | Ne yapar |
|---|---|
| `A`–`Z` | Harf yaz — doğru harf kılıçtan mermi çıkarır |
| Sağ tık (basılı) | Şövalyeyi imlece doğru yürüt |
| `Space` | Atıl (kısa i-frame) |
| `1` | İksir iç |
| `Tab` | Duraklat — sağdaki **MÜZİK** paneli burada |

Hiçbir oyun tuşu bir harf değildir; yazarken kılıç da çalışır.

## Müzik

Duraklat menüsünün sağındaki panel ve `/music/` sayfası **tamamen tarayıcıda** çalışan
sunucusuz bir YouTube Music çalarıdır:

- Arama, Invidious aynalarından gelir (CORS açık, çalışan ayna hatırlanır, ölü ayna düşer).
- Ses, resmî YouTube IFrame Player API'siyle çalar; arka planda hiçbir sunucu ya da
  bilgisayarda çalışan bir süreç yoktur.
- Orijinal kayıtlar cover'lardan öne alınır, "Cover" rozeti yalnızca gerçek cover'lara verilir.
- Favoriler ve son çalanlar tarayıcının `localStorage`'ında tutulur.

Masaüstü exe'de tarayıcı köprüsü olmadığı için panel "Müzik tarayıcı sürümünde çalar" der.

## Ekran görüntüleri

![Kor Sarayı](images/screenshots/kor-sarayi.png)

![Lazer — hafif uyarı aşaması](images/screenshots/lazer-hafif-asama.png)

![Lazer — kırmızı aşama](images/screenshots/lazer-kirmizi-asama.png)

![Kafes yerleşimi — kelimeler hücrelere düşer](images/screenshots/kafes-yerlesimi.png)

![Yükseltme kartları](images/screenshots/kontak-sayfasi.png)

### Lazer uyarısı iki aşamalıdır

Önce soluk, kül-beyazı bir zemin şeridi belirir; sonra kırmızı şerit kalınlaşır ve ateş eder.
Yürümek ya da atılmanın i-frame'i kurtarır.

![Hafif uyarı şeridi](images/screenshots/lazer-uyari-cizgisi.png)
![Ateş](images/screenshots/lazer-ates.png)

## Referans görselleri

Oyunun atmosferi, karakteri ve oda düzeni için kullanılan referanslar:

| | |
|---|---|
| ![Atmosfer](images/reference/atmosfer.jpg) | ![Karakter — ana tercih](images/reference/karakter-tasarim-ana-tercih.png) |
| ![Karakter tasarımı](images/reference/karakter-tasarim.png) | ![Oda referansı](images/reference/oda-referansi.jpg) |

## Kapaklar

![Kapak — yatay](images/cover-landscape.png)

## Nasıl çalışır

- **Motor:** Godot 4.8 · web'de `gl_compatibility`
- **Çözünürlük:** 1280×720 taban, `canvas_items` ölçekleme
- **Görsel dil:** koyu mor/siyah zemin, kızıl vurgular, piksel sprite'lar
- **Denge:** katın istediği hedef DKS (dakikada kelime, 5 karakter = 1 kelime) tek sayıyla
  döner. Kat 1 = 15, kat 10 = 35, kat 50 = 62, tavan 92.
- **Kat bir beat dizisi:** ısınma → sürü → baskı → ışınlar → nefes. Zorluk katın içinde
  inip çıkar, tavan kat kat artar.
- **İndirme:** Windows sürümü tek dosyalık bir exe'dir; GitHub'ın 100 MiB dosya sınırı
  yüzünden depoya değil, [Releases](https://github.com/mblrkose/letterblade/releases)
  sayfasına yüklenir. Ana sayfadaki "Download for Windows" düğmesi oraya gider.

## Depo düzeni

```
index.html, index.js, index.wasm, index.pck   oyunun web build'i (Godot export)
boot.js                                       motoru sayfaya başlatan betik
covers/                                       oyun kapakları (yatay, dikey, kare)
videos/                                       tanıtım önizlemeleri (yatay + dikey)
js/, lb-music.js                              duraklat menüsündeki MÜZİK panelinin köprüsü
music/                                        tam müzik çalar sayfası (/music/)
images/                                       ekran görüntüleri, referans görseller, kapaklar
.nojekyll                                     GitHub Pages'in Jekyll'i atlaması için
```

## Yerelde açma

Oyun sayfası `file://`'den açılmaz (tarayıcı `index.wasm`/`index.pck` indirmesini engeller).
Klasörü basit bir HTTP sunucusuyla servis et:

```
python -I -m http.server 8099
```

Ardından http://localhost:8099/ adresini aç.
