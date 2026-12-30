# Integrasi berperingkat dan pemulihan

## 1. Meta pada nombor ujian

Gunakan WABA dan nombor khusus ujian yang boleh menghasilkan peristiwa Coexistence `smb_message_echoes`. Jika persekitaran Meta yang tersedia hanya menyokong mesej masuk, sahkan mesej masuk secara langsung dan kekalkan ujian echo bertandatangan setempat sehingga nombor Coexistence ujian tersedia. Rujuk bentuk payload dan beza antara mesej pembukaan, edit dan revoke. [Dokumentasi Meta untuk smb_message_echoes](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/smb_message_echoes/)

Salin `.env.example` ke `.env` pada hos ujian. Tetapkan `NHC_MODE=sandbox`, direktori data baharu di luar OneDrive, `META_WABA_ID`, `META_PHONE_NUMBER_ID` dan `META_PHONE_NUMBER` sebagai digit antarabangsa untuk nombor ujian. Simpan `META_APP_SECRET` dan `META_VERIFY_TOKEN` dalam fail persekitaran yang aksesnya terhad. Dalam sandbox, program menolak nombor berakhir 5057. RaionTech dan Apps Script produksi kekal aktif.

Sediakan `META_ACCESS_TOKEN` yang dibenarkan membaca media untuk nombor ujian dan versi Graph yang disokong oleh app. Akses URL media sementara dilakukan melalui Graph dan hos muat turun Meta yang dibenarkan. Hidupkan `NHC_AUTO_MEDIA=YES` jika mahu proses memuat turun JPEG atau PNG selepas kes mempunyai padanan dan folder raw. Pekerja menyemak gilirannya setiap 15 saat dan mengulang kegagalan selepas 15 minit dalam tempoh sah media webhook. Semak `mediaErrors` dan selesaikan padanan serta pendaftaran awal. Jika media luput, minta pemilik menghantar semula secara manual jika sesuai dengan status kes. [Dokumentasi media Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media)

Pada app Meta ujian, daftarkan URL HTTPS ujian dengan laluan `/webhook`, selesaikan cabaran cabang GET dengan verify token, kemudian langgan `messages` dan `smb_message_echoes` jika tersedia. Uji dengan mesej dari nombor ujian ke nombor staf ujian. Periksa ID akaun, sumber, timestamp zon UTC, padanan, dedup dan muat turun bahan. Simpan payload ujian yang disunting untuk regression fixture. [Pengesahan tandatangan webhook Meta](https://developers.facebook.com/docs/graph-api/webhooks/getting-started)

## 2. Google dengan akaun dan salinan ujian

Gunakan akaun Google ujian dengan akses kepada salinan sahaja. Dapatkan access token OAuth secara setempat dan simpan dalam `GOOGLE_ACCESS_TOKEN`. Gunakan skop sesuai dengan arahan yang hendak diuji. Untuk Contacts, ID daripada People API perlu berpadanan dengan e-mel akaun ujian yang disahkan oleh OpenID. Token manual ujian perlu diperbaharui apabila tamat. [Google OAuth 2.0](https://developers.google.com/identity/protocols/oauth2)

1. Cipta salinan spreadsheet dengan perubahan automasi dan trigger Apps Script salinan dinyahaktifkan sebelum percubaan tulis. Sediakan salinan folder `automation` dan Contact ujian, termasuk rekod pendua rekaan untuk menguji halangan padanan. Tetapkan `GOOGLE_COPY_SPREADSHEET_ID`, `GOOGLE_COPY_AUTOMATION_FOLDER_ID` dan `GOOGLE_TEST_CONTACT_ACCOUNT`.
2. Jalankan `npm.cmd run review -- google-headers` dahulu dengan akses baca. Semak output untuk lapan tab sedia ada. Nilai `null` menandakan tab tiada. Semak baris pertama dan kolum kunci dengan pemilik Stage 2. Pemetaan mengandaikan header pada baris pertama. Jika fail sebenar menggunakan susunan lain, sesuaikan dan uji penyesuai menggunakan salinan. Sistem hanya menggunakan tab sedia ada. [Google Sheets batchGet](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/batchGet)
3. Sediakan fail pemetaan berdasarkan header sebenar. Satu rekod salinan boleh dipadankan kepada kunci sedia ada melalui `existingKeys` selepas pengesahan manual. Pilih kolum tanpa formula untuk penulisan. Mula dengan satu tab dan periksa hasil melalui `npm.cmd run review -- google-sheets-plan var/peta.private.json`. Pelan memaparkan kiraan penulisan tanpa membuat sebarang perubahan. 
4. Selepas pelan disemak, tetapkan `NHC_GOOGLE_WRITE_COPY=YES` untuk sesi ujian dan jalankan `npm.cmd run review -- google-sheets-apply var/peta.private.json`. Arahan menyemak header sekali lagi dan menghantar nilai mentah ke sel yang dipetakan. Jalankan semula pelan. Dengan data yang sama, kiraan perubahan patut sifar. Semasa ujian, elakkan penulis lain pada tab yang sama. [Google Sheets batchUpdate](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/batchUpdate)
5. Isi kes ujian daripada salinan daftar. Jalankan `google-contact ID_KES "Operator"` untuk menggunakan semula padanan sah atau membuat contact dalam akaun ujian. Periksa rekod lama, ulangan dan kes dua padanan. Jika permintaan cipta terputus, sistem menunggu padanan disahkan dalam Contacts sebelum mencuba tindakan tulis lagi. Jika status operasi tidak diketahui, semak akaun ujian dan selesaikan padanan melalui Google Contacts. [Google People API](https://developers.google.com/people/api/rest/v1/people.connections/list)
6. Selepas media setempat disemak, jalankan `google-drive ID_KES "Operator"`. Pautan raw lama mesti berada di bawah folder salinan. Ulang arahan dan semak pakej serahan untuk memastikan URL lama kekal, aset serupa digunakan semula dan tiada salinan kedua. File ID diprauntukkan untuk cubaan tulis semula ke Drive. [Google Drive uploads](https://developers.google.com/workspace/drive/api/guides/manage-uploads) · [File ID Drive](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/generateIds)
7. Padankan output Sheets dengan bacaan Stage 2 salinan sebelum mempertimbangkan integrasi Apps Script. Pemilik Stage 2 perlu mengesahkan header, kunci, nilai status dan medan yang boleh ditulis oleh penyesuai. Uji Apps Script hanya pada salinan setelah pemiliknya menentukan siapa penulis bagi setiap medan.

Contoh bentuk fail pemetaan. Nama header di bawah hanya untuk menerangkan format. Salin seluruh baris header sebenar termasuk kolum yang tidak dipetakan. Untuk `existingKeys`, gunakan ID sumber dari `list` dan kunci baris yang sudah disahkan dalam salinan.

```json
{
  "CHAT_LOG": {
    "headers": ["Message ID", "Tarikh", "Teks", "Kes"],
    "columns": { "id": "Message ID", "time": "Tarikh", "body": "Teks", "caseId": "Kes" },
    "existingKeys": {}
  }
}
```

| Tab | Sumber rekod | Contoh medan logik |
| --- | --- | --- |
| `INBOUND_QUEUE`, `CHAT_LOG`, `RAW_EVENT_QUEUE` | ID mesej WhatsApp | `id`, `phone`, `time`, `received`, `source`, `type`, `body`, `context`, `mediaId`, `caseId`, `reason`, `status` |
| `OWNER_PROSPECTS`, `OWNER_REVIEW`, `OWNER_SEEDING`, `STAGE_2` | ID kes | `id`, `phone`, `listing`, `opening`, `status`, `reference`, `os`, `clientId`, `contactName`, `contactId`, `raw`, `draft`, `review`, `checks`, `fallback`, `transaction`, `property`, `stage3`, `stage4`, `adDraft` |
| `RAW_MATERIALS` | ID bahan | `id`, `caseId`, `messageId`, `time`, `source`, `sha256`, `url`, `caption`, `rightsEvidence` |

## 3. Penerima 24/7

Untuk hos Windows tanpa akses mengurus DNS, ngrok boleh menyediakan hostname HTTPS yang diperuntukkan kepada akaun. Gunakan ejen daripada Microsoft Store dan simpan authtoken ejen secara setempat dalam `.env.ngrok.local` sebagai `NGROK_AUTHTOKEN`. Konfigurasi `deploy/ngrok.yml` menyahaktifkan pemeriksaan trafik setempat dan pengurusan ejen jarak jauh. Jalankan `ngrok http http://127.0.0.1:3057 --config deploy/ngrok.yml --inspect=false` dalam persekitaran yang sudah memuatkan authtoken. Hos dan ejen perlu kekal berjalan untuk URL tersedia. Semak had pelan sebelum digunakan untuk trafik produksi. [Panduan ejen ngrok](https://ngrok.com/docs/gateway/endpoints/agent-cli-quickstart) · [Had pelan](https://ngrok.com/docs/pricing-limits/free-plan-limits)

Gunakan hos yang sentiasa hidup, dengan Node.js 24 LTS, stor persisten pada cakera setempat dan akaun perkhidmatan yang boleh membaca kelayakan serta menulis folder data NHC. Jalankan satu proses penerima per direktori data SQLite. Jika menggunakan Caddy dan DNS sendiri, letakkan proksi pada hos yang sama untuk mengekalkan bind Node ke loopback. Tetapkan A/AAAA DNS kepada hos dan benarkan TCP 80/443 untuk TLS dan pengesahan sijil. [HTTPS automatik Caddy](https://caddyserver.com/docs/automatic-https) · [Reverse proxy Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)

Contoh Caddyfile untuk nama domain ujian yang dikuasai NHC. Gantikan nama contoh kepada DNS awam sebenar sebelum pengujian Meta.

```caddyfile
nhc-ujian.example.com {
    @receiver path /health /webhook
    handle @receiver {
        reverse_proxy 127.0.0.1:3057
    }
    handle {
        respond 404
    }
}
```

Pada hos Linux, jalankan servis melalui systemd supaya proses dimulakan semula apabila gagal dan bermula selepas reboot. Gunakan contoh konfigurasi berikut dengan laluan dan akaun yang telah disediakan oleh pentadbir hos.

```ini
[Unit]
Description=NHC Webhook Sandbox
After=network-online.target

[Service]
User=nhc
WorkingDirectory=/opt/nhc
EnvironmentFile=/etc/nhc/sandbox.env
ExecStart=/usr/bin/node /opt/nhc/src/server.js
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Lindungi folder data dan fail env dengan kawalan akses hos. Gunakan semakan luaran pada `/health`, log kadar ralat HTTP, umur mesej yang belum dipadankan, kegagalan media, ruang cakera dan tamat tempoh token. Semak bahawa proksi menghantar badan POST asal dan header tandatangan. Untuk sandaran yang konsisten, hentikan receiver dan CLI tulis sebelum menyalin seluruh direktori data, termasuk SQLite, fail WAL jika wujud dan fail raw, atau gunakan prosedur sandaran SQLite yang diuji. Simpan sandaran tertakluk pada kawalan akses yang sama dan uji pemulihannya pada direktori lain. Jika proses tulis Google terhenti dan meninggalkan `google-write.lock`, sahkan tiada operasi masih berjalan, semak perubahan salinan, kemudian bersihkan lock.

## 4. Syarat pertukaran produksi

Mod `production` menyediakan penerima untuk 5057 dan stor SQLite berasingan. Balasan WhatsApp dihantar secara manual melalui aplikasi. Untuk menyemak Sheet operasi baharu, simpan ID daripada URL Sheet dalam `GOOGLE_PRODUCTION_SPREADSHEET_ID` dan token dengan skop `spreadsheets.readonly` dalam `GOOGLE_READ_ACCESS_TOKEN`. Jalankan `npm.cmd run review:production -- google-headers` untuk membaca kepala kolum dan `npm.cmd run review:production -- google-sheets-plan deploy/nhc-sheets-map.json` untuk menyemak pelan dengan pemetaan Sheet 5057. Penulisan melalui penyesuai Google tersedia dalam sandbox. Pengaktifan penulisan produksi memerlukan kelulusan berasingan.

1. Sahkan siapa yang mengurus app Meta dan sambungan 5057. Jika app diurus RaionTech, minta pentadbir mengesahkan sama ada ia boleh mengekalkan routing RaionTech sambil memberi akses kepada peristiwa `messages` dan `smb_message_echoes`. Penerima NHC mengesahkan tandatangan menggunakan App Secret app yang menghantar peristiwa. [Langganan app pada WABA](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/subscribed_apps/) · [Pengesahan webhook Meta](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/)
2. Isi `.env.production.local` pada hos NHC dengan ID WABA, Phone Number ID, nombor 5057 dalam bentuk antarabangsa tanpa ruang, App Secret yang dibenarkan dan Verify Token callback NHC. Tetapkan `NHC_DATA_DIR` kepada laluan mutlak direktori terlindung dan persisten. Pastikan kelayakan disimpan di luar Git. Jalankan `npm.cmd run check:production` di Windows untuk semakan konfigurasi tanpa sambungan ke Meta.
3. Jalankan `npm.cmd run start:production` di Windows atau guna pengurus servis pada hos dengan konfigurasi yang sama. Sediakan proksi HTTPS bagi `/health` dan `/webhook`. Gunakan `npm.cmd run review:production -- list` dari hos apabila diperlukan. Simpan log callback lama, rujukan Verify Token lama dalam stor kelayakan, langganan app atau nombor, konfigurasi RaionTech dan Apps Script dan snapshot daftar sebelum pertukaran.
4. Selepas pemilik 5057 meluluskan pertukaran, semak konfigurasi nombor dan callback lalai app terlebih dahulu. Untuk mengalihkan peristiwa bagi 5057 sahaja, tetapkan `webhook_configuration.override_callback_uri` bersama Verify Token pada Phone Number ID melalui Graph API. Baca semula konfigurasi nombor dan sahkan rekod masuk melalui penerima NHC. Jika perubahan ini merupakan override pertama bagi nombor tersebut, pemulihan boleh dibuat dengan menetapkan `override_callback_uri` kepada rentetan kosong supaya Meta kembali menggunakan callback lalai. Sahkan laluan yang dipulihkan sebelum menutup insiden. [API nombor telefon Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/reference/whatsapp-business-phone-number/whatsapp-business-account-phone-number-api)

Sebelum pertukaran, sahkan laluan rollback menggunakan persekitaran ujian. Jalankan ujian end-to-end untuk WTS/WTL, pengesahan callback dan tandatangan, ulangan payload, stor gagal menulis, peristiwa di luar turutan, beberapa iklan, wakil, izin berasingan, Hold, Do Not Contact, fail media rosak, padanan ID/rujukan lama dan ulangan penulisan Google. Bandingkan hasil webhook dengan aliran RaionTech dan sahkan Apps Script masih memproses rekod yang dimiliki olehnya. Tetapkan kriteria batal jika berlaku putus penerimaan, kerosakan padanan, percanggahan jumlah rekod atau kegagalan aliran sedia ada.

Kelulusan bertulis diperlukan sebelum menukar callback Meta 5057, mematikan workflow produksi atau mengalihkan penulisan ke Google sebenar. Jalankan pertukaran dalam tetingkap yang dipersetujui. Mulakan dengan semakan penerimaan dan rekonsiliasi sebelum sebarang tulisan produksi. ID ujian dan nombor rujukan `TEST-` kekal dalam persekitaran ujian. Gunakan daftar autoritatif dan satu penulis untuk peruntukan ID dan rujukan produksi.

Jika pertukaran gagal, hentikan penulisan penyesuai baharu. Pulihkan callback, verify token dan langganan asal, termasuk override pada app atau nombor jika ada. Sahkan semula penghantaran webhook dan heartbeat RaionTech serta operasi Apps Script. Bekukan snapshot sesi cubaan baharu untuk audit. Rekonsiliasi ID mesej dan rekod yang terjejas daripada log, tandakan pendua, dan masukkan semula hanya peristiwa yang disahkan hilang dengan persetujuan pemilik rekod. Untuk memulihkan sel produksi, bandingkan dengan snapshot pada aras rekod dan dapatkan kelulusan sebelum menulis semula agar perubahan yang sah selepas snapshot boleh diselamatkan.

### Balasan manual ditolak dengan kod 10

Jika Meta melaporkan akses ke Messaging account ditolak, semak pengguna sistem yang memiliki `META_ACCESS_TOKEN`. Token boleh sah dan mempunyai skop `whatsapp_business_messaging` walaupun akses kepada akaun belum diberikan. Dalam Meta Business Suite, buka **Users → System users → Assign assets** untuk pengguna sistem aplikasi. Beri akses yang membenarkan penghantaran pada kedua-dua aset 5057, iaitu **WhatsApp accounts → +60 11-6529 5057** dan **Messaging accounts → Nilai Harta Admin**. Semak akses pada kedua-dua aset sebelum mencuba balasan manual semula. [Panduan akses aset Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens#business-asset-access)

### Sambungkan Google Contacts dan Calendar

1. Dalam projek Google Cloud yang dibenarkan, aktifkan **People API** dan **Google Calendar API**. Konfigurasikan skrin persetujuan OAuth dan tambah e-mel Google anda sebagai pengguna ujian jika projek menggunakan mod **Testing**.
2. Buat klien OAuth jenis **Web application**. Salin URI yang dipaparkan di **Tetapan Google** ke **Authorized redirect URIs**. Port lalai menggunakan `http://127.0.0.1:3058/api/google-contacts/callback`. [Panduan OAuth Google](https://developers.google.com/identity/protocols/oauth2/web-server)
3. Buka [Tetapan Google](http://127.0.0.1:3058/#tetapan) dan kembangkan **Persediaan pentadbir**. Masukkan Client ID dan Client Secret, kemudian pilih **Simpan tetapan OAuth**. Alternatifnya, tetapkan `GOOGLE_CLIENT_ID` dan `GOOGLE_CLIENT_SECRET` dalam `.env.production.local` dan mulakan semula aplikasi. Pemboleh ubah lama `GOOGLE_CONTACTS_CLIENT_ID` dan `GOOGLE_CONTACTS_CLIENT_SECRET` masih boleh digunakan.
4. Klik **Log masuk dengan Google**, pilih akaun dan luluskan akses yang diperlukan. Dua status pada halaman Tetapan menunjukkan kebenaran sebenar yang diberikan. Akses membaca padanan `contacts.readonly` dan acara kalendar milik akaun `calendar.events.owned.readonly`, serta menyemak e-mel akaun melalui OpenID. [Skop Google Calendar](https://developers.google.com/workspace/calendar/api/auth)
5. Gunakan **Profil pembeli** untuk padanan kenalan dan **Tetapan** untuk acara kalendar utama. **Putuskan sambungan pada PC ini** membuang kelayakan log masuk setempat. Anda boleh mengurus kebenaran di [Akaun Google](https://myaccount.google.com/connections).

### Portal staf berbilang pengguna

Buat satu projek OAuth untuk aplikasi staf NHC. Setiap staf hanya menerima pautan portal dan log masuk dengan akaun Google yang tersenarai. Semua staf yang diluluskan mempunyai akses operasi kepada chat dan kes 5057. Contacts dan acara Calendar diambil daripada akaun Google staf yang sedang log masuk. Sambungan setempat lama tidak digunakan oleh portal. Nama operator untuk tindakan dalam portal diambil daripada e-mel staf yang disahkan.

1. Salin `.env.staff.example` kepada `.env.staff.local`. Isi `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` dan `NHC_STAFF_EMAILS` dengan alamat Gmail atau Google Workspace staf yang diluluskan, dipisahkan dengan koma. Simpan fail di pelayan sahaja. Kekalkan stor SQLite dan konfigurasi nombor pada `.env.production.local`.
2. Dalam Google Cloud, aktifkan **People API** dan **Google Calendar API**. Daftar klien jenis **Web application** dengan redirect URI `<NHC_APP_PUBLIC_ORIGIN>/api/staff/google/callback`. Untuk ujian pada PC gunakan `http://127.0.0.1:3060/api/staff/google/callback`. Untuk penerbitan pilih origin HTTPS yang tetap dan berasingan daripada URL webhook 5057. [Panduan Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect)
3. Jalankan `npm.cmd run app:staff:production`, atau pilih **Run and Debug → NHC Portal Staf** dalam VS Code. Jika hanya `node.exe` tersedia, gunakan `node deploy/run-staff-portal.js`. Arahan itu menjalankan portal dan penerima WhatsApp. Dengan `NGROK_AUTHTOKEN` dan `NGROK_DOMAIN` dalam `.env.ngrok.local`, ia juga menghidupkan tunnel pada domain callback Meta sedia ada dan mencuba semula jika servis terhenti. Kekalkan proses ini berjalan untuk menerima mesej. Meta boleh menghantar semula sebahagian peristiwa webhook yang tertunggak. Aplikasi kekal mendengar pada loopback. Untuk terbitkan, halakan proksi HTTPS dari origin portal ke `127.0.0.1:3060` dan kekalkan header `Host` asal. Pastikan proksi menyembunyikan parameter query untuk callback OAuth dalam log akses.
4. Uji akaun dua staf yang diluluskan dan satu akaun luar senarai. Semak bahawa akaun luar tidak boleh melihat chat, gambar atau tetapan, dan dua akaun staf mendapat padanan Contacts serta Calendar masing-masing. Semak juga **Log keluar**. Untuk menarik balik akses staf, keluarkan e-melnya daripada `NHC_STAFF_EMAILS` dan mulakan semula proses portal. Staf boleh memilih **Putuskan sambungan Contacts dan Calendar** untuk membuang kelayakan Google milik mereka daripada portal.

Untuk Google Workspace NHC, gunakan audience **Internal** jika semua staf berada dalam organisasi yang sama. Untuk akaun luar, urus audience **External** dan semak syarat pengesahan Google sebelum melancarkan portal. [Status penerbitan OAuth](https://developers.google.com/identity/protocols/oauth2/production-readiness/overview)

Untuk membolehkan staf menyimpan kenalan, tambah `https://www.googleapis.com/auth/contacts` dalam **Google Auth Platform → Data access**. Portal meminta skop ini apabila staf memilih **Allow saving to Google Contacts**. Di **Inbox → Feedback received**, pilih perbualan dan buka **Buyer profile**. Portal memerlukan mesej pembukaan daripada 5057 dengan pautan iklan Mudah dan balasan penerima yang dipadankan kepada kes itu. Balasan merekodkan maklum balas penerima. Sahkan identiti pemilik melalui proses semakan kes biasa.

Portal membaca petunjuk WTS atau WTL yang jelas dalam URL Mudah. Apabila URL tiada petunjuk, semak iklan dan tetapkan transaksi di **Property cases**. Gunakan jenis hartanah, kawasan, nama klien dan Client ID daripada kes berdaftar. Tahun dan bulan diambil daripada mesej pembukaan dalam waktu Malaysia. Pratonton menggunakan format `PO Sell 2026/12 Land Kundang Faiz - 0005` untuk WTS dan `PO WTL` untuk WTL. Semak nama dan nombor WhatsApp sebelum memilih **Save to Google Contacts**. Portal menyemak padanan nombor dahulu. [Skop dan kaedah People API](https://developers.google.com/people/api/rest/v1/people/createContact)

Untuk auto-save produksi, isi `NHC_AUTO_CONTACT_EMAIL` dalam `.env.staff.local` dengan satu alamat dalam `NHC_STAFF_EMAILS`. Akaun itu perlu membenarkan akses tulis Google Contacts. Portal memeriksa prospek lengkap setiap minit dan merekodkan **Saved automatically** atau **Number already in Google Contacts** dalam **Buyer profile**. Jika Google tidak mengesahkan operasi simpan, portal menyemak semula nombor tanpa menghantar permintaan cipta kedua secara automatik. Kosongkan tetapan itu dan mulakan semula Portal Staf untuk menghentikan auto-save.

Balasan positif yang dipadankan seperti `saya nak cari tenant` atau jawapan setuju kepada tawaran memasarkan hartanah menjadi bukti kelulusan operasi untuk **Owner Listing** dan **Google Contacts**. Portal menyimpan ID mesej kelulusan dan mengambil nama daripada profil WhatsApp jika nama owner belum disahkan dalam kes. Gunakan **Owner approval for Owner Listing and Google Contacts** untuk merekodkan keputusan yang disemak secara manual bersama ID mesej penerima. Google Contacts disegerakkan apabila butiran nama berformat lengkap dan Client ID daripada daftar tersedia. Jawapan yang bersyarat atau sekadar mengesahkan unit masih tersedia menunggu semakan. Penolakan atau penarikan balik menghentikan simpanan baharu.

Portal produksi memperuntukkan Client ID bagi owner yang diluluskan bermula `0005`. Peruntukan menggunakan daftar **Clients** SQLite, mengambil kira ID sedia ada dan menggunakan semula ID bagi nombor yang sama. Rujukan transaksi WTS atau WTL menggunakan proses pendaftaran kes yang sedia ada.

Setiap kes boleh bermula dengan pautan Mudah baharu daripada 5057 walaupun nombor tersebut pernah bersembang dengan 5057. Selepas balasan pertama dipadankan, **Owner Listing** memaparkan nombor, ID iklan, masa dan mesej balasan pertama secara automatik. Kategori **Owner prospect** bertukar kepada **Owner** apabila nama pemilik disahkan dalam kes atau pemilik mengesahkan namanya melalui mesej consent.
