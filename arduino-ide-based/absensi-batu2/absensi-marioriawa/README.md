# Absensi RFID IoT — Marioriawa

Sistem absensi berbasis RFID + IoT. Saat kartu RFID ditempelkan, sistem mencatat UID kartu, waktu, memicu kamera (ESP32-CAM) untuk memotret pemegang kartu, lalu menyimpan semua data ke **Google Spreadsheet** + **Google Drive**.

---

## Daftar Isi

- [Arsitektur & Alur End-to-End](#arsitektur--alur-end-to-end)
- [Struktur Folder](#struktur-folder)
- [Hardware & Wiring](#hardware--wiring)
- [Spesifikasi Komponen Firmware](#spesifikasi-komponen-firmware)
- [Format Data & API Contract](#format-data--api-contract)
- [Konfigurasi Penting](#konfigurasi-penting)
- [Mekanisme Backup & Recovery](#mekanisme-backup--recovery)
- [Status LED](#status-led)
- [Dependency & Cara Build](#dependency--cara-build)
- [Checklist Deploy ke Lokasi Baru](#checklist-deploy-ke-lokasi-baru)
- [Potensi Bug & Catatan Teknis](#potensi-bug--catatan-teknis)
- [Ide Pengembangan Lanjutan](#ide-pengembangan-lanjutan)

---

## Arsitektur & Alur End-to-End

Project terdiri dari **3 komponen** yang saling berkomunikasi:

| Komponen | File | Peran |
|----------|------|-------|
| Reader RFID | `multi-promini-rfid-serial/multi-promini-rfid-serial.ino` | Arduino Pro Mini + MFRC522 — baca kartu, kirim UID |
| Otak sistem | `multi-esp32-sd-rtc/multi-esp32-sd-rtc.ino` | ESP32 + SD + RTC DS3231 — proses, simpan, kirim |
| Backend | `kode.gs` | Google Apps Script + Spreadsheet + Drive |

> **Catatan:** Firmware **ESP32-CAM** dipicu oleh ESP32 tapi **tidak ada di repo ini**. Perlu didaftarkan terpisah sebagai perangkat lain (`esp32cam.local`).

### Diagram alur

```
[Kartu RFID] → [Pro Mini MFRC522] --"RFID:UID\n"--> [ESP32 Serial2]
                                                          │
                                  ┌───────────────────────┴───────────────────────┐
                             generate foto_id (acak)                    processAttendance()
                                  │
                         ┌────────┴────────┐
                    simpan ke SD       kirim ke Apps Script
                    (absensi.csv)      (POST JSON)
                         │                 │
                         │          ┌──────┴──────┐
                         │       WiFi?           WiFi tidak / gagal?
                         │      sukses          simpan ke backup.csv
                         │        │
                         │   trigger ESP32-CAM
                         │   (HTTP GET /capture?foto_id=...)
                         │        │
                         ▼        ▼
                  [Apps Script] ← foto (upload_photo)
                  RAW_ABSEN: PENDING → COMPLETED + URL_Foto
```

### Urutan detail

1. **Pro Mini** mendeteksi kartu → format UID HEX (uppercase) → buzzer 100ms → kirim `RFID:<UID>\n` via SoftwareSerial (pin 2/3, 9600 baud).
2. **ESP32** membacanya di Serial2 (pin 16/17, 9600 baud), parse prefix `RFID:`.
3. ESP32 membangkitkan `foto_id` acak 10 karakter (A–Z, 0–9).
4. `processAttendance()`: baca waktu RTC → simpan `absensi.csv` di SD → `sendToGoogleAppsScript()`.
5. **Apps Script** `doPost()` merutekan berdasarkan `action`:
   - absensi (tanpa action) → `handleAttendanceData()`: append baris ke sheet `RAW_ABSEN` dengan status `PENDING`.
   - `upload_photo` → `handlePhotoUpload()`: cari baris via `foto_id`, simpan foto ke Drive, update `URL_Foto` + status `COMPLETED`.
   - `debug` → `handleDebugData()`: tulis log ke sheet `Debug`.
6. **ESP32-CAM** (eksternal) dipicu `http://esp32cam.local/capture?foto_id=<id>`, lalu upload foto dengan `action: upload_photo`.

> ⚠️ `handleAttendanceData()` hanya mengembalikan field `next_action: "trigger_camera"` di response JSON, **bukan** ESP32 yang membrigade kamera berdasarkan response itu — ESP32 memanggil `triggerESPCam()` langsung setelah HTTP sukses (`< 400`).

---

## Struktur Folder

```
absensi-marioriawa/
├── kode.gs                              # Google Apps Script (backend)
├── multi-esp32-sd-rtc/
│   └── multi-esp32-sd-rtc.ino           # Firmware ESP32 (otak sistem)
├── multi-promini-rfid-serial/
│   └── multi-promini-rfid-serial.ino    # Firmware Arduino Pro Mini (reader RFID)
└── README.md                            # Dokumen ini
```

---

## Hardware & Wiring

### 1. Arduino Pro Mini (Reader RFID)

| Peran | Pin | Keterangan |
|-------|-----|------------|
| SPI SS (SDA) | 10 | MFRC522 `SS_PIN` |
| SPI RST | 9 | MFRC522 `RST_PIN` |
| Buzzer | 8 | `BUZZER_PIN` |
| SoftwareSerial RX | 2 | terhubung ke TX ESP32 (pin 17) |
| SoftwareSerial TX | 3 | terhubung ke RX ESP32 (pin 16) |
| Hardware Serial | 0/1 | debug USB-to-TTL FTDI, 115200 baud |

- Baud ke ESP32: **9600** (`espSerial.begin(9600)`).
- Delay 1000ms di akhir `loop()` untuk mencegah pembacaan ganda.

### 2. ESP32 (Otak Sistem)

| Peran | Pin | Keterangan |
|-------|-----|------------|
| SD CS | 5 | `SD_CS_PIN` |
| Serial2 RX | 16 | `RXD2` — terima dari TX Pro Mini |
| Serial2 TX | 17 | `TXD2` — kirim ke RX Pro Mini |
| LED Merah | 13 | error |
| LED Kuning | 12 | warning |
| LED Hijau | 14 | standby / sukses |
| I2C (SDA/SCL) | default ESP32 | RTC DS3231 |

- Serial2: **9600 baud, 8N1**.
- Perintah serial debug: kirim `reset-wifi\n` lewat Serial (115200) untuk `wm.resetSettings()` + `ESP.restart()`.

### 3. RTC DS3231
- Terhubung via I2C (Wire).
- Jika `rtc.lostPower()` → perlu sync NTP.
- Sync ulang tiap **24 jam** (`TIME_SYNC_INTERVAL`).

---

## Spesifikasi Komponen Firmware

### `multi-promini-rfid-serial.ino`
- `MFRC522 mfrc522(SS_PIN, RST_PIN)`, `SoftwareSerial espSerial(2, 3)`.
- Cek `PICC_IsNewCardPresent()` + `PICC_ReadCardSerial()`.
- UID → HEX string uppercase (byte < 0x10 di-pad `0`).
- Kirim `espSerial.println("RFID:" + uidStr);`.
- `PICC_HaltA()` + `PCD_StopCrypto1()` + `delay(1000)`.

### `multi-esp32-sd-rtc.ino`
- **`setup()`**: Serial 115200 → Serial2 9600 → init LED → `startupLEDSequence()` → `initializeRTC()` → `setupWifiManager()` → `SPI.begin()` → `initializeSD()` → sync NTP (jika RTC ada & WiFi konek) → `processBackupData()` → standby.
- **`loop()`**: cek Serial2 (jika ada → `processSerial2RFID()`), sync NTP periodik 24 jam, cek perintah `reset-wifi`.
- **`generateFotoID()`**: 10 karakter acak `A-Z0-9`, seed `micros()`.
- **`sendToGoogleAppsScript()`**: POST JSON `{date,time,uid,foto_id}`. Sukses `< 400` → LED hijau + `triggerESPCam()`; gagal/offline → `backup.csv` + LED kuning.
- **`triggerESPCam(fotoID)`**: HTTP GET `http://esp32cam.local/capture?foto_id=<fotoID>`.
- **`processBackupData()`**: baca `backup.csv`, kirim ulang tiap baris, yang gagal dipindah ke `temp_backup.csv` lalu di-rename jadi `backup.csv`.
- **`sendDebug(label, error)`**: POST `{action:"debug",label,error}`.

---

## Format Data & API Contract

### Cara panggil Apps Script
- `POST` ke URL `/exec` dengan `Content-Type: application/json`.
- Body selalu JSON. Field `action` menentukan handler:

| `action` | Handler | Body wajib |
|----------|---------|-----------|
| _(tidak ada)_ | `handleAttendanceData` | `date`, `time`, `uid`, `foto_id` |
| `upload_photo` | `handlePhotoUpload` | `foto_id`, `image_data` (base64 JPEG) |
| `debug` | `handleDebugData` | `label`, `error` |

`GET` → sekedar health-check (`{status:"success", message:"Service is running"}`).

### Sheet `RAW_ABSEN` — kolom
Header (`clearTestData()`):

| Kol | Field | Keterangan |
|-----|-------|------------|
| A | `Tanggal` (`date`) | `YYYY-MM-DD` |
| B | `Waktu` (`time`) | `HH:MM:SS` |
| C | `UID` | UID kartu |
| D | `Foto_ID` | `foto_id` 10 karakter |
| E | `URL_Foto` | URL Drive, diisi saat upload foto |
| F | `Status` | `PENDING` → `COMPLETED` |

### Sheet `Debug`
Kolom: `DateTime` | `Label` | `Error` (timezone `Asia/Makassar`).

### Format CSV di SD
- `/absensi.csv`: header `Tanggal,Waktu,UID,Foto_ID` (append tiap absensi).
- `/backup.csv`: header `Tanggal,Waktu,UID` (data gagal kirim).
- `/temp_backup.csv`: file kerja recovery.

### Nama file foto di Drive
`ATT_<ddMMyyyy_HHmmss>_<UID>_<foto_id>.jpg` di folder **`ESP32_Attendance_Photos`** (GMT+8), dibagikan `ANYONE_WITH_LINK / VIEW`.

---

## Konfigurasi Penting

Semua ada di bagian atas `multi-esp32-sd-rtc.ino`:

| Konstanta | Nilai saat ini | Ganti saat deploy? |
|-----------|---------------|-------------------|
| `SD_CS_PIN` | 5 | sesuai wiring |
| `RXD2` / `TXD2` | 16 / 17 | sesuai wiring |
| `LED_MERAH` / `LED_KUNING` / `LED_HIJAU` | 13 / 12 / 14 | sesuai wiring |
| `ssid` / `password` | `MIKRO` / `1DEAlist` | **⚠️ dipakai jika WiFiManager di-bypass** |
| `ntpServer` | `pool.ntp.org` | opsional |
| `gmtOffset_sec` | `8 * 3600` (WITA/UTC+8) | sesuai zona |
| `scriptURL` | `https://script.google.com/macros/s/AKfy....../exec` | **⚠️ URL deployment Anda** |
| `TIME_SYNC_INTERVAL` | 24 jam | opsional |

Di `kode.gs`:
| Konstanta | Nilai | Keterangan |
|-----------|-------|------------|
| `SHEET_ID` | `1PrE6lcD2UlXVGeDsl2ADjQpauOwGioSNTBOsdHIx35Q` | spreadsheet target |
| Folder Drive | `ESP32_Attendance_Photos` | dibuat otomatis |

Di `multi-promini-rfid-serial.ino`:
| Konstanta | Nilai |
|-----------|-------|
| `SS_PIN` | 10 |
| `RST_PIN` | 9 |
| `BUZZER_PIN` | 8 |

---

## Mekanisme Backup & Recovery

**Saat kirim gagal** (WiFi putus atau HTTP gagal) → `saveToBackupCSV(date, time, uid)` menulis ke `backup.csv`.

**Saat boot** → `processBackupData()`:
1. Baca `backup.csv` baris per baris.
2. Tiap baris dikirim ulang via `sendBackupToGoogleAppsScript()` (dengan `foto_id = "BACKUP_" + generateFotoID()`).
3. Baris **sukses** → tidak ditulis ulang (hilang dari backup).
4. Baris **gagal** → tulis ke `temp_backup.csv`.
5. Akhir:
   - Semua sukses → hapus `backup.csv` + `temp_backup.csv`.
   - Ada gagal → hapus `backup.csv`, `rename(temp_backup.csv → backup.csv)` agar di-retry boot berikutnya.
   - Tidak ada data → hapus `temp_backup.csv`.

> ⚠️ Backup **tidak** meng-trigger kamera dan tidak punya foto asli (foto_id `BACKUP_...`). Sheet akan berisi baris backup dengan `foto_id` yang tidak pernah di-upload → status tetap **PENDING** selamanya.

---

## Status LED

| Kondisi | Merah | Kuning | Hijau |
|---------|-------|--------|-------|
| Standby | OFF | OFF | ON |
| Sukses | OFF | OFF | blink |
| Warning (offline/gagal kirim) | OFF | ON | OFF |
| Error kritis (SD gagal) | ON (1×/1.5s) | OFF | OFF |

`startupLEDSequence()`: semua LED blink 2× (ON 300ms, OFF 300ms).

---

## Dependency & Cara Build

### Arduino Pro Mini
- `SPI`, `SoftwareSerial` (built-in)
- `MFRC522` (RFID)

### ESP32
- `WiFi`, `HTTPClient`, `SPI`, `SD`/`FS` (built-in ESP32)
- `EEPROM`, `Wire`
- `RTClib` (Adafruit)
- `ArduinoJson` (v6 — pakai `StaticJsonDocument`/`DynamicJsonDocument`)
- `WiFiManager`
- `time.h` (built-in)

### Build
Buka masing-masing `.ino` di Arduino IDE → pilih board sesuai → compile & upload.
- Pro Mini: board `Arduino Pro or Pro Mini`, pilih ATmega sesuai.
- ESP32: board `ESP32 Dev Module`, pastikan library di atas terpasang.

### Deploy Apps Script
1. Buka [script.google.com](https://script.google.com), buat project baru, paste `kode.gs`.
2. Pastikan `SHEET_ID` menunjuk spreadsheet yang benar & punya sheet `RAW_ABSEN` (dan opsional `Debug`).
3. Deploy → New deployment → Web app → Execute as: *Me* → Who has access: *Anyone*.
4. Copy URL `/exec` → paste ke `scriptURL` di firmware ESP32 → upload ulang.

---

## Checklist Deploy ke Lokasi Baru

- [ ] Ganti `SHEET_ID` di `kode.gs` sesuai spreadsheet target.
- [ ] Deploy ulang Apps Script, copy URL `/exec` baru.
- [ ] Update `scriptURL` di `multi-esp32-sd-rtc.ino`.
- [ ] Cek/set `ssid` & `password` (atau biarkan kosong agar WiFiManager portal).
- [ ] Sesuaikan wiring pin (SD, Serial2, LED, RFID, buzzer).
- [ ] Set `gmtOffset_sec` sesuai zona waktu lokasi.
- [ ] Pastikan SD card terformat & dapat di-mount.
- [ ] Siapkan ESP32-CAM di `esp32cam.local` (atau ubah URL di `triggerESPCam`).
- [ ] Uji end-to-end: tempel kartu → cek `absensi.csv` → cek sheet `RAW_ABSEN` (PENDING) → cek foto Drive & baris jadi COMPLETED.
- [ ] Uji offline: matikan WiFi → tempel kartu → cek `backup.csv` → nyalakan WiFi + restart → cek `processBackupData()`.

---

## Potensi Bug & Catatan Teknis

Ditemukan saat dokumentasi (belum diperbaiki):

1. **`Logger.log('Image data length:' + image_data ? image_data.length : 0)`** (`kode.gs` baris 97) — operator precedence salah; karena `'...' + image_data` selalu truthy, ekspresi jadi `image_data.length`. Perbaiki dengan `(image_data ? image_data.length : 0)`.
2. **`StaticJsonDocument<256>`** (firmware baris 339) — payload `{date,time,uid,foto_id}` cukup untuk 256 byte, tapi mepet; beri margin atau naikkan ke 384/512. (Sejarah kode menunjukkan sebelumnya 4096 lalu diturunkan.)
3. **Data backup berstatus PENDING selamanya** — `sendBackupToGoogleAppsScript()` membuat `foto_id = "BACKUP_..."`, tapi tidak pernah ada foto yang di-upload untuk id tersebut, sehingga baris tidak akan pernah `COMPLETED`. Pertimbangkan status khusus untuk baris backup, atau skip trigger kamera dengan benar.
4. **`sendDebug()` dipanggil di dalam `initializeRTC()`/`initializeSD()`** sebelum WiFi tentu terhubung (ada guard `WiFi.status()`, aman, tapi debug saat boot bisa hilang).
5. **`delay(1000)` di `sendToGoogleAppsScript()`** — membuat loop blocking tiap absensi; jika nanti perlu respons lebih cepat, timpa dengan penjadwalan non-blocking.
6. **Tidak ada validasi duplikat UID** — kartu yang sama bisa absen berkali-kali tanpa throttle selain `delay(1000)` di Pro Mini.
7. **`triggerESPCam()` tanpa cek error/response** — jika ESP32-CAM offline, tidak ada yang memberitahu; tidak ada retry.
8. **`esp32cam.local` bergantung mDNS** — di jaringan tertentu mDNS bisa diblok; pertimbangkan IP statis.
9. **Karakter `\n`/`\r` di CSV** — `readStringUntil('\n')` + `trim()` sudah menangani, tapi jika ada koma dalam field akan merusak CSV (saat ini field tidak mengandung koma).
10. **`randomSeed(micros())`** di `generateFotoID()` dipanggil tiap panggilan — bisa menghasilkan urutan mirip; lebih baik seed sekali di `setup()`.

---

## Ide Pengembangan Lanjutan

- Sinkronisasi `UID → nama siswa` (tabel master) agar sheet menampilkan nama.
- Rekap absensi harian/bulanan (sheet terpisah / Google Looker Studio).
- Filter UID tidak terdaftar (tolak + LED merah / log).
- Pertimbangan keamanan: jangan hardcode password WiFi; sembunyikan `scriptURL` atau pakai token.
- Tambah retry & backoff untuk upload foto dari ESP32-CAM.
- Status khusus (`PENDING_PHOTO`, `FAILED_PHOTO`) untuk baris backup.
- Mode jam kerja (tidak menerima absensi di luar jadwal).
- Health monitoring (kirim heartbeat dari ESP32 ke Apps Script).

---

*Dokumentasi ini dibuat berdasarkan isi kode saat ini. Perbarui bila ada perubahan fungsi/protokol.*
