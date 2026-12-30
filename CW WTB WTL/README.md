# NHC AI Property Marketing Automation System

Projek Node.js untuk pengurusan prospek WTS dan WTL Nilai Harta Consultant Sdn Bhd. Sistem menerima webhook, merekodkan bahan dan bukti semakan, serta menyediakan draf untuk tindakan staf. Draf dibina daripada peraturan dan fakta yang disahkan. Projek ini berjalan tanpa n8n atau perkhidmatan model AI.

## Windows dan VS Code

1. Pasang **Node.js 24 LTS, versi 24.10 atau lebih baharu**, dengan npm. Buka terminal VS Code yang baharu dan semak `node --version` dan `npm.cmd --version`. [Muat turun Node.js untuk Windows](https://nodejs.org/en/download)
2. Dalam VS Code, pilih **File → Open Folder** dan buka folder projek ini.
3. Pilih **Run and Debug → NHC Ujian Setempat → F5**. Demo menjalankan penerima pada port loopback sementara, menghantar webhook bertandatangan dengan data rekaan, menyimpan bahan raw dan merekodkan Stage 4 sebagai `Pending`. Terminal memaparkan `Ready for Stage 3 TEST-WTS-202612-00001` dan lokasi `var/demo/run-*/hasil.json`.
4. Jalankan ujian melalui terminal PowerShell. Projek tiada kebergantungan npm untuk dipasang.

```powershell
npm.cmd test
# Alternatif jika pemasangan anda hanya mempunyai node.exe
node --test
```

Untuk penerima setempat yang terus berjalan, gunakan `npm.cmd start`. Lalai ialah `127.0.0.1:3057` dengan direktori `var/local`. `Invoke-RestMethod http://127.0.0.1:3057/health` patut memulangkan `ok`. `npm.cmd run demo` menjalankan aliran F5 yang sama dalam stor demo berasingan. `npm.cmd run review -- list` membaca stor penerima setempat atau sandbox mengikut konfigurasi aktif.

## Semakan operasi

### Semakan kreatif dan rekod penerbitan melalui pelayar

1. Buka **Property cases** dan pilih kes, atau gunakan **Open case for Stage 3 review** selepas Stage 2 selesai. Lengkapkan pendaftaran, semua semakan dan bukti kebenaran. Untuk portal staf, sahkan Google Contacts dan folder Drive. Pastikan gambar yang disemak sepadan dengan fail asal Stage 2. Jalankan semula Stage 2 untuk kelompok lama atau selepas perubahan bahan.
2. Di **Stage 3 · Creative review**, semak salinan iklan, gambar, poster dan sebarang catatan pengesahan. Simpan draf, minta pindaan atau pilih **Approved**. Pindaan terhadap bahan yang diluluskan boleh menjadikan rekod terdahulu tidak lagi semasa.
3. Di **Stage 4 · Publication**, masukkan platform atau pilih **Update** untuk rekod sedia ada. Gunakan **Pending**, **Approved** atau **Published**. Untuk **Published**, masukkan pautan HTTPS dan bukti penerbitan manual. Tindakan ini hanya merekodkan status dan tidak menghantar iklan.
4. **Partially published** bermakna sebahagian platform yang direkodkan masih menunggu tindakan. Jika rekod telah berubah semasa borang dibuka, muat semula dan semak pindaan terkini sebelum menyimpan.

### Aplikasi web pada PC penerima

Di VS Code, pilih **Run and Debug → NHC Aplikasi 5057 → F5**, atau jalankan `npm.cmd run app:production`. Buka [aplikasi NHC](http://127.0.0.1:3058/). Aplikasi membaca stor SQLite produksi yang sama dengan proses webhook dan mendengar pada port setempat berasingan. Anda boleh memilih port lain melalui `NHC_APP_PORT` jika `3058` sudah digunakan. Untuk stor setempat kosong, gunakan `npm.cmd run app`.

- **Peti masuk** memaparkan perbualan mengikut nombor telefon. Lampiran dan kapsyen dipaparkan terus dalam chat walaupun mesej belum dipadankan kepada kes. Klik gambar untuk membesarkannya atau membuka butiran mesej. Paparan menggunakan fail yang telah disimpan atau memuat turun gambar daripada Meta jika masih tersedia. Operator boleh membuka butiran mesej untuk menyemak padanan dan membuka prospek menggunakan pautan Mudah yang disahkan. Gunakan paparan senarai untuk menapis mesej yang belum dipadankan.
- Gambar berturut-turut dari arah yang sama dalam tempoh dua minit boleh dipaparkan sebagai kolaj. **Muat turun semua** menyimpan gambar dalam kolaj sebagai ZIP. **Muat turun semua gambar chat** merangkumi sejarah perbualan yang direkodkan. Jika ada gambar yang gagal dimuat turun, ZIP menyertakan makluman.
- **Profil pembeli** dalam chat memaparkan nama WhatsApp jika diterima melalui webhook, nombor, sejarah ringkas dan kes berkaitan. Sambungkan Google Contacts untuk melihat kenalan yang sepadan tepat dengan nombor chat. Padanan berganda disenaraikan untuk semakan.
- **Tetapan → Tetapan Google** menyambungkan satu akaun untuk padanan Google Contacts dan paparan acara kalendar utama dalam 7 hari mendatang. Kedua-dua akses adalah baca sahaja. [Panduan sambungan Google](docs/integrasi.md#sambungkan-google-contacts-dan-calendar)
- **Portal Staf** ialah pelancar berasingan untuk log masuk Google berbilang pengguna. Staf yang diluluskan berkongsi peti masuk NHC 5057. Padanan Contacts dan acara Calendar menggunakan sambungan Google per staf. **Inbox → Feedback received** menapis perbualan yang bermula dengan pautan Mudah daripada 5057 dan menerima balasan yang dipadankan. **Buyer profile** memaparkan nama kenalan berformat untuk kes yang lengkap. **Save to Google Contacts** menyimpan kenalan dalam akaun staf yang sedang log masuk. [Panduan pengaktifan Portal Staf](docs/integrasi.md#portal-staf-berbilang-pengguna)
- **Kes hartanah** menyediakan borang identiti, butiran WTS atau WTL, izin berasingan, status dan pendaftaran. Gunakan Client ID dan rujukan daripada daftar yang disahkan bagi produksi.
- **Bahan mentah** memaparkan gambar yang tersimpan. Mesej gambar yang dipadankan boleh dimuat turun daripada Meta jika kes aktif sudah mempunyai folder raw dan token media tersedia.
- **Balasan WhatsApp** dihantar dari perbualan produksi apabila operator menekan **Hantar ke WhatsApp**. Balasan teks tersedia dalam tetingkap 24 jam selepas mesej masuk terakhir. Pilih kes aktif jika nombor mempunyai beberapa kes. Status **Diterima oleh Meta** bermaksud Meta menerima permintaan. Semak balasan berstatus **Belum disahkan** dalam WhatsApp sebelum menghantar semula secara manual. Draf juga boleh disalin daripada butiran kes.
- Pilih **Lampir gambar** untuk memilih sehingga 10 gambar JPEG atau PNG, maksimum 5 MB setiap satu. Kapsyen dan petikan dilekatkan pada gambar pertama. Satu klik menghantar gambar berturutan. Jika penghantaran terhenti, gambar yang telah diterima oleh Meta dikeluarkan daripada draf dan baki gambar menunggu tindakan operator.

`list` memaparkan ID kes, log mesej, sebab mesej memerlukan padanan, ralat bahan dan audit operator. Gunakan `case ID` untuk paparan satu kes. Output ini mengandungi data kes. Simpan eksport, token dan fail JSON yang berisi data salinan di `var/` atau di lokasi terlindung di luar repo.

- **Padanan** menggunakan akaun WABA dan ID nombor yang dikonfigurasi, ID iklan Mudah, petikan balasan WhatsApp dan masa mesej. Jika ada beberapa calon dan tiada petikan atau pautan yang menentukan kes, semak dengan `link`. Sistem menilai semula mesej bila pembukaan lewat tiba. URL umum dan nombor yang tiada dalam payload kekal sebagai kes semakan mesej. Petikan balasan normal yang dikenal pasti boleh digunakan sebagai bukti untuk kes yang sepadan.
- **Pemilik atau wakil** disahkan oleh staf menggunakan `review`. Wakil memerlukan bukti kuasa. Rekodkan izin pemasaran, izin gambar dan izin iklan awam secara berasingan. Gunakan awalan `WhatsApp:ID_MESEJ` untuk bukti WhatsApp. Bukti lain boleh berupa rujukan dokumen terkawal atau nombor log panggilan.
- **Hold dan Do Not Contact** menyekat draf dan serahan. Do Not Contact turut meliputi kes lain yang menggunakan nombor sama. Sistem memerlukan bukti perubahan status dan mengekalkan sekatan Do Not Contact. Pengaktifan semula Do Not Contact memerlukan prosedur penyelia yang berasingan.
- **Pendaftaran** menggunakan Client ID empat digit. Nama contact baharu menggunakan format `PO WTS-YYMM 0001 Nama Hartanah Nama Pemilik` atau versi WTL. Bulan dikira dalam `Asia/Kuala_Lumpur`. Mod setempat menjana rujukan bertanda `TEST-`. Sandbox memerlukan Client ID dan rujukan yang telah diperuntukkan dalam daftar salinan. Untuk padanan lama, bekalkan ID, nama contact, rujukan dan pautan raw yang sudah disahkan.
- **Bahan raw** disimpan dalam `automation/Client ID - Nama Google Contacts/raw`. Sistem semak saiz, tandatangan asas JPEG atau PNG dan hash jika dibekalkan oleh Meta. Fail dengan kandungan sama disimpan sekali dalam satu folder. Setiap rekod mesej mengekalkan kapsyen dan masa sendiri. Folder pemilik boleh dikongsi oleh beberapa kes. Gunakan senarai bahan khusus dalam serahan untuk memilih gambar iklan.
- **Mudah** ialah rujukan sandaran untuk kes yang bahan atau butirannya belum mencukupi. Operator buka pautan iklan yang sepadan dan catat butiran yang perlu disahkan atau sebab iklan gagal dibuka. Lampirkan salinan gambar yang diperoleh dengan hak yang diperlukan dan rekodkan rujukan bukti hak. Bahan dan nota Mudah kekal `Pending Verification` sehingga disemak secara berasingan. [Terma penggunaan Mudah](https://www.mudah.my/about/terms-of-service/)
- **Stage 3** hanya sedia untuk kes aktif selepas identiti, ketersediaan, ketiga-tiga izin, butiran, set bahan, terma agensi, contact, rujukan dan folder raw disahkan. Sandbox turut memerlukan semakan Google Contact dan pautan ke aset Drive. Serahan mengandungi fakta, bukti, draf iklan dan senarai bahan. Gunakan `stage3` untuk catatan semakan gambar dan poster, salinan draf dan status kelulusan.
- **Stage 4** merekodkan keputusan mengikut platform. Bukti dan URL HTTPS diperlukan untuk merekodkan `Published`. Kelulusan menjadi lapuk jika semakan atau set bahan berubah. Penghantaran WhatsApp dan posting kekal manual dan memerlukan arahan berasingan.

### Arahan CLI

Gantikan ID, laluan fail dan nama operator dengan nilai kes anda. Fail konfigurasi contoh dan SOP projek disimpan berasingan daripada data operasi.

```powershell
npm.cmd run review -- case ID_KES
npm.cmd run review -- review ID_KES var/semakan.private.json "Nama operator"
npm.cmd run review -- register ID_KES var/daftar.private.json "Nama operator"
npm.cmd run review -- link ID_KES var/padanan.private.json "Nama operator"
npm.cmd run review -- media ID_MESEJ "Nama operator"
npm.cmd run review -- mudah ID_KES var/mudah.private.json "Nama operator"
npm.cmd run review -- stage3 ID_KES var/kreatif.private.json "Nama operator"
npm.cmd run review -- stage4 ID_KES var/platform.private.json "Nama operator"
```

Gunakan `-` sebagai ganti fail dalam arahan `register` jika menjana rujukan demo setempat. Untuk semakan berperingkat, JSON `review` boleh mengandungi hanya medan yang berubah. Simpan gambar dulu dan hantarkan `materials` sebagai kemas kini kemudian. Jika set bahan berubah selepas disemak, sahkan semula set bahan sebelum serahan baharu.

### Contoh semakan

Semua butiran dan bukti di bawah bersifat rekaan. Gantikan bukti setiap medan dengan sumber yang dapat dirujuk. Untuk `Representative`, tambah `authorityEvidence` dalam `identity`.

```json
{
  "transaction": "WTL",
  "property": {
    "name": "Apartmen Rekaan",
    "type": "Apartmen",
    "location": "Bandar Rekaan",
    "priceMyr": 1400,
    "features": ["Dua bilik tidur"]
  },
  "identity": {
    "name": "Aina Rekaan",
    "phone": "60000000101",
    "role": "Owner",
    "evidence": "WhatsApp:demo-reply"
  },
  "availability": { "value": true, "evidence": "WhatsApp:demo-reply" },
  "marketing": { "value": true, "evidence": "Log ujian pemasaran #001" },
  "photos": { "value": true, "evidence": "Log ujian penggunaan foto #002" },
  "publicAdvertising": { "value": true, "evidence": "Log ujian iklan awam #003" },
  "details": { "value": true, "evidence": "Senarai spesifikasi pemilik ujian #004" },
  "agency": {
    "value": true,
    "evidence": "Persetujuan ujian #005",
    "terms": "Terma WTL disahkan penyemak"
  }
}
```

Fail kecil yang diperlukan untuk tindakan biasa. Medan berlabel `ID` dalam contoh menerima ID kes atau mesej yang sudah direkodkan.

| Arahan | Kandungan fail JSON |
| --- | --- |
| `review` selepas menyemak semua bahan | `{"materials":{"value":true,"evidence":"Log semakan fail #006"}}` |
| `review` untuk menahan kes | `{"status":"Hold","statusEvidence":"Pemilik menangguhkan pemasaran"}` |
| `link` | `{"messageId":"ID_MESEJ","evidence":"Padanan disahkan melalui petikan pemilik"}` |
| `register` untuk daftar salinan | `{"clientId":"0051","reference":"WTL-202612-00016","os":"OS-SALINAN-01","evidence":"Padanan daftar salinan #007"}` |
| `mudah` iklan tidak dapat dibuka | `{"url":"https://www.mudah.my/apartmen-rekaan-99000001.htm","status":"Unavailable","reason":"Iklan tamat"}` |
| `stage3` | `{"approval":"Draft","adDraft":"Draf dengan fakta disahkan","photoReview":"Foto untuk disemak","posterReview":"Pautan poster dalam salinan Drive"}` |
| `stage4` selepas Stage 3 `Approved` | `{"status":"Pending","platform":"Mudah"}` |

Untuk contact lama, tambah `contactId` daripada People API, `contactName` tepat seperti nama dalam Google Contacts dan `raw` dengan pautan folder salinan jika diketahui. Semak nombor, identiti, ID iklan dan rujukan secara bersama. Jika perlu membetulkan bahan yang sudah difailkan ke kes lain, tambah `"replaceStored": true` pada permintaan `link` selepas mengesahkan padanan. Sistem mengarkibkan rekod padanan terdahulu. Semak fail lama di Drive dan rujukan yang sudah dihantar kepada staf sebelum menggunakan folder tersebut semula.

Untuk semakan Mudah yang berjaya, guna `"status":"Reviewed"` bersama `notes` tentang butiran belum disahkan. Jika bahan asal boleh disimpan, tambah `path`, `rightsEvidence` dan kapsyen pilihan `caption`. Kekalkan URL asal yang tertera pada kes.

## Fail utama

| Fail | Kegunaan |
| --- | --- |
| `.vscode/launch.json`, `package.json`, `.env.example`, `.gitignore` | F5, skrip npm, tetapan dan fail yang dikecualikan daripada Git |
| `src/server.js`, `src/meta.js`, `src/config.js` | Penerima, pengesahan dan normalisasi Meta |
| `src/store.js`, `src/domain.js` | SQLite, padanan, semakan, pendaftaran dan serahan |
| `src/media.js`, `src/google.js`, `src/sheets.js` | Bahan, Google Contacts dan Drive, pemetaan Sheets |
| `src/cli.js`, `src/demo.js`, `fixtures/scenario.js`, `test/` | Operasi, demo rekaan dan ujian |
| `docs/integrasi.md` | Sandbox, hos 24/7, prasyarat produksi dan pemulihan |

Sambung kepada [panduan integrasi dan pemulihan](docs/integrasi.md) apabila akaun serta salinan ujian tersedia.

Untuk penerima sebenar 5057, gunakan `.env.production.local` dan jalankan `npm.cmd run check:production`. Lihat [langkah produksi](docs/integrasi.md#4-syarat-pertukaran-produksi) untuk hos HTTPS, routing RaionTech dan kelulusan callback.
