# Rencana Implementasi — Face Recognition (Verifikasi Anti-Titip Absen)

> Proyek: Absensi RFID IoT — Marioriawa
> Path repo: `micro_arduino/arduino-ide-based/absensi-batu2/absensi-marioriawa`
> Tanggal rencana: 2026-12-26

---

## 1. Ringkasan & Keputusan Terkunci

Fitur: menambahkan **face recognition sebagai verifikasi anti-titip absen** — memastikan wajah yang difoto cocok dengan pemilik kartu RFID (UID).

| Parameter | Keputusan |
|---|---|
| Tujuan | Verifikasi 1:1 (wajah vs pemilik kartu), bukan identifikasi murni |
| Lokasi inferensi | Di ESP32-CAM via **ESP-WHO** (Espressif), gratis & offline |
| Skala wajah | 1–30 orang |
| ESP32-CAM | AI-Thinker (ada PSRAM 4MB) — mendukung recognition |
| Perubahan hardware | **Nol** — hardware existing tetap dipakai semua |

Kunci desain: **nama enroll di ESP-WHO = UID kartu itu sendiri**, sehingga hasil recognition langsung berupa UID, dan perbandingan "UID kartu == UID wajah" menjadi trivial di Apps Script (single source of truth, tanpa mapping tersimpan di perangkat).

Komponen yang terlibat (sesuai README existing):
- `multi-promini-rfid-serial/multi-promini-rfid-serial.ino` — Reader RFID (Pro Mini + MFRC522).
- `multi-esp32-sd-rtc/multi-esp32-sd-rtc.ino` — Otak sistem (ESP32 + SD + RTC DS3231).
- `kode.gs` — Google Apps Script (backend).
- ESP32-CAM — eksternal, **firmware belum ada di repo** (saat ini hanya dipicu via `http://esp32cam.local/capture`).

---

## 2. Arsitektur & Alur Baru

```
RFID ditempel
   │ UID
   ▼
Pro Mini ──"RFID:UID"──▶ ESP32 (otak) ── simpan CSV + POST absensi ──▶ Apps Script
                              │                                         (status PENDING)
                              └─trigger /verify?foto_id=...
                                              │
                                              ▼
                              ESP32-CAM (ESP-WHO): capture + RECOGNIZE
                                              │
                              hasil: face_id (subject) + similarity
                                              │
                              POST upload_photo {foto_id, image, face_id, similarity}
                                              │
                                              ▼
                              Apps Script: UID kartu == face_id ?
                                   ├─ sama      → status COMPLETED (TERVERIFIKASI)
                                   ├─ beda      → status MISMATCH  (titip absen?)
                                   └─ tak ada   → status NO_FACE
```

Alur detail:
1. Pro Mini tempel kartu → kirim `RFID:UID` ke ESP32 (tidak berubah).
2. ESP32 generate `foto_id`, simpan CSV, POST absensi ke Apps Script (status `PENDING`), lalu trigger ESP32-CAM.
3. ESP32-CAM melakukan capture + recognition (ESP-WHO), menghasilkan `face_id` (subject = UID facial) + `similarity`.
4. ESP32-CAM mem-POST `upload_photo` dengan field tambahan `face_id` + `similarity`.
5. Apps Script membandingkan UID kartu (kolom C) dengan `face_id`, lalu menentukan status akhir.

---

## 3. Perubahan per Komponen

| Komponen | Perubahan | Bobot |
|---|---|---|
| ESP32-CAM | **BARU** — buat firmware berbasis ESP-WHO (`single_chip_recognition_webserver`), tambah endpoint enroll + `/verify` | **Paling besar** |
| `multi-esp32-sd-rtc.ino` | Nyaris **tidak berubah**; paling menyesuaikan URL trigger (tetap `/capture` atau ganti `/verify`) | Kecil |
| `kode.gs` | Perluas `handlePhotoUpload()`: terima `face_id`+`similarity`, bandingkan UID, set status + kolom baru; tabel master `UID→Nama` (opsional) | Sedang |
| `multi-promini-rfid-serial.ino` | **Tidak berubah** | Nol |
| `README.md` | Update kontrak API, arsitektur, checklist deploy | Kecil |

---

## 4. Kontrak API & Status

### `handlePhotoUpload` — body baru
```json
{
  "action": "upload_photo",
  "foto_id": "...",
  "image_data": "...",
  "face_id": "ABCDEF1234",
  "similarity": 0.87
}
```

### Sheet `RAW_ABSEN` — kolom (usulan tambahan)

| Kol | Field | Isi |
|---|---|---|
| A | Tanggal | `YYYY-MM-DD` (tetap) |
| B | Waktu | `HH:MM:SS` (tetap) |
| C | UID | UID kartu (tetap) |
| D | Foto_ID | `foto_id` (tetap) |
| E | URL_Foto | URL Drive (tetap) |
| F | Status | `PENDING` → `COMPLETED` / `MISMATCH` / `NO_FACE` |
| G | Face_ID | subject hasil recognition (UID wajah) — BARU |
| H | Similarity | skor kemiripan 0–1 — BARU |

### Status baru
- `PENDING` — absensi tercatat, belum ada foto/verifikasi.
- `COMPLETED` — foto tersimpan **dan terverifikasi** (UID kartu == Face_ID).
- `MISMATCH` — wajah terdeteksi tapi tidak cocok dengan UID kartu.
- `NO_FACE` — tidak ada wajah terdeteksi pada foto.

---

## 5. Tahapan Implementasi

### Tahap 0 — Persiapan & Baseline
- [ ] Konfirmasi toolchain ESP32-CAM: ESP-IDF (v4.4/5.x) atau PlatformIO.
- [ ] Pasang komponen ESP-WHO (git `espressif/esp-who`).
- [ ] Tentukan board target: AI-Thinker ESP32-CAM (PSRAM enabled).
- [ ] Simpan firmware ESP32-CAM example `single_chip_recognition_webserver` sebagai titik awal.
- [ ] (Opsional) Bereskan bug-bug lama yang relevan: `Logger.log` precedence (`kode.gs` baris 97), `StaticJsonDocument<256>` naikkan ke 384/512.

### Tahap 1 — Enroll Wajah (ESP32-CAM)
- [ ] Siapkan endpoint/UI enroll di ESP32-CAM (nama subject = UID kartu).
- [ ] Daftarkan wajah tiap siswa (1–30 orang), beberapa sudut per siswa.
- [ ] Simpan wajah di flash (`fstub` partition) agar tetap ada setelah reboot.
- [ ] Uji: recognition mengembalikan subject = UID yang benar.

### Tahap 2 — Endpoint Verifikasi (`/verify`)
- [ ] Modifikasi firmware agar endpoint verifikasi melakukan: capture → recognize → hasil `face_id` + `similarity`.
- [ ] Endpoint mem-POST `upload_photo` ke Apps Script dengan field `face_id` + `similarity`.
- [ ] Pasang threshold `similarity` yang bisa di-tune (nilai awal mis. 0.6, disesuaikan saat uji lapangan).
- [ ] Ganti `esp32cam.local` (mDNS) ke IP statis bila perlu.

### Tahap 3 — Ubah `kode.gs`
- [ ] Perluas `handlePhotoUpload()`: terima `face_id` + `similarity`.
- [ ] Bandingkan UID kartu (kolom C) dengan `face_id`.
- [ ] Set status `COMPLETED` / `MISMATCH` / `NO_FACE` + isi kolom G & H.
- [ ] Tambah tabel master `UID → Nama siswa` (opsional) untuk tampilan human-readable.
- [ ] Update `clearTestData()` header agar menyertakan kolom G & H.

### Tahap 4 — Integrasi ESP32 (otak)
- [ ] Sesuaikan `triggerESPCam()` bila URL/param berubah (mis. `/verify?foto_id=...`).
- [ ] Pastikan alur absensi existing tetap jalan (CSV, backup, LED tidak rusak).

### Tahap 5 — Uji End-to-End
- [ ] Uji normal: tempel kartu → status `COMPLETED` + `Face_ID` cocok + foto tersimpan.
- [ ] Uji kasus kartu pinjam (wajah ≠ pemilik kartu) → `MISMATCH`.
- [ ] Uji tanpa wajah / wajah kabur → `NO_FACE`.
- [ ] Uji offline: WiFi mati → backup.csv → WiFi hidup + restart → `processBackupData()`.
- [ ] Uji enroll ulang setelah reboot (wajah tetap tersimpan di flash).

### Tahap 6 — Dokumentasi
- [ ] Update `README.md`: arsitektur baru, kontrak API, kolom sheet, status baru, checklist deploy, ketergantungan ESP-IDF/PlatformIO.

---

## 6. Risiko & Catatan Teknis

1. **Akurasi & pencahayaan** — ESP-WHO butuh cahaya stabil + wajah frontal; enroll beberapa sudut per siswa; threshold `similarity` harus di-tune saat uji lapangan.
2. **Tanpa liveness detection** — foto cetak/layar HP bisa lolos (bukan anti-spoofing penuh); untuk anti-titip antar-siswa umumnya cukup.
3. **mDNS `esp32cam.local`** — rentan diblok di jaringan tertentu (bug #8 existing); sebaiknya IP statis.
4. **Bug lama tetap berlaku** — `Logger.log` precedence (`kode.gs:97`), backup berstatus `PENDING` selamanya (`BACKUP_...`), `StaticJsonDocument<256>` mepet.
5. **Penyimpanan wajah di flash** — jumlah 30 wajah aman, tapi perlu partisi `fstub` yang benar.
6. **Konsistensi UID** — nama enroll harus persis sama dengan string UID yang dikirim Pro Mini (uppercase hex), agar perbandingan di Apps Script valid.

---

## 7. Definisi Selesai (Definition of Done)

- [ ] Fitur verifikasi wajah berjalan di hardware existing tanpa komponen baru.
- [ ] Status `COMPLETED` / `MISMATCH` / `NO_FACE` tersimpan benar di `RAW_ABSEN`.
- [ ] `face_id` + `similarity` tercatat (kolom G & H).
- [ ] Alur lama (CSV, backup, LED, NTP) tidak regresi.
- [ ] README diperbarui.