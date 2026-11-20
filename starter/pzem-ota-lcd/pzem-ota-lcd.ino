
#include <WiFi.h>
#include <WiFiManager.h>      // Library WiFiManager
#include <Wire.h> 
#include <LiquidCrystal_I2C.h> // Library LCD I2C
#include <PZEM004Tv30.h>       // Library PZEM-004T v3.0

// Definisi Pin Hardware
#define TRIGGER_PIN 4  // Tombol Reset Wi-Fi pada GPIO 4
#define RELAY_PIN   19 // Relay pada GPIO 19

// Inisialisasi LCD I2C (Alamat 0x27, 16 Kolom, 2 Baris)
LiquidCrystal_I2C lcd(0x27, 16, 2);

// Inisialisasi PZEM-004T menggunakan HardwareSerial 2 (Serial2)
// Pin RX = GPIO 16, Pin TX = GPIO 17
PZEM004Tv30 pzem(Serial2, 16, 17);

// Object WiFiManager
WiFiManager wm;

// Variabel Waktu LCD & Tombol
unsigned long previousMillis = 0;
const long interval = 2500; // Layar berganti tiap 2.5 detik
int displayPage = 0;        // Halaman tampilan LCD (0, 1, 2)

unsigned long buttonPressStart = 0;
bool buttonActive = false;

void setup() {
  Serial.begin(115200);

  // Inisialisasi Pin Relay (Set LOW secara default)
  pinMode(RELAY_PIN, OUTPUT);
  digitalWrite(RELAY_PIN, LOW);

  // Inisialisasi Pin Tombol Trigger dengan Pull-Up Internal
  pinMode(TRIGGER_PIN, INPUT_PULLUP);

  // Inisialisasi LCD
  lcd.init();
  lcd.backlight();
  lcd.setCursor(0, 0);
  lcd.print("ESP32 Starting...");
  delay(1000);

  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("Connect to AP:");
  lcd.setCursor(0, 1);
  lcd.print("ESP32-PowerMeter");

  // Percobaan koneksi otomatis ke Wi-Fi tersimpan
  bool res = wm.autoConnect("ESP32-PowerMeter");

  if (!res) {
    Serial.println("Gagal terhubung / Config Portal Active");
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("Config Portal");
    lcd.setCursor(0, 1);
    lcd.print("Active...");
  } else {
    Serial.println("Terhubung ke WiFi!");
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("WiFi Connected!");
    lcd.setCursor(0, 1);
    lcd.print(WiFi.localIP());
    delay(2000);
  }

  lcd.clear();
}

void loop() {
  // ==========================================
  // DETEKSI TEKANAN TOMBOL TRIGGER (RESET WIFI - 5 DETIK)
  // ==========================================
  if (digitalRead(TRIGGER_PIN) == LOW) {
    if (!buttonActive) {
      buttonActive = true;
      buttonPressStart = millis();
    }

    unsigned long holdDuration = millis() - buttonPressStart;

    // Tampilkan countdown hitungan detik di LCD saat tombol ditahan
    if (holdDuration < 5000) {
      lcd.setCursor(0, 0);
      lcd.print("Hold to Reset   ");
      lcd.setCursor(0, 1);
      lcd.print("Time: ");
      lcd.print(holdDuration / 1000);
      lcd.print("s / 5s   ");
    }

    // Jika tombol ditekan dan ditahan >= 5 detik -> RESET KREDENSIAL WIFI
    if (holdDuration >= 5000 && buttonActive) {
      Serial.println("Resetting WiFi Settings...");
      
      lcd.clear();
      lcd.setCursor(0, 0);
      lcd.print("WiFi Resetting..");
      lcd.setCursor(0, 1);
      lcd.print("Please Wait...");

      wm.resetSettings(); // Menghapus SSID & Password tersimpan
      delay(2000);

      wm.setConfigPortalTimeout(180); // Timeout 3 menit
      lcd.clear();
      lcd.setCursor(0, 0);
      lcd.print("AP: ESP32-Power");
      lcd.setCursor(0, 1);
      lcd.print("Connect & Config");

      if (!wm.startConfigPortal("ESP32-PowerMeter")) {
        Serial.println("Config Portal Timeout");
      } else {
        Serial.println("WiFi Baru Terhubung!");
      }

      buttonActive = false;
    }
  } else {
    // Jika tombol dilepas sebelum 5 detik, batalkan proses
    if (buttonActive) {
      buttonActive = false;
      lcd.clear();
    }
  }

  // ==========================================
  // PEMBACAAN SELURUH PARAMETER PZEM-004T v3.0
  // ==========================================
  float voltage   = pzem.voltage();      // Volt (V)
  float current   = pzem.current();      // Ampere (A)
  float power     = pzem.power();        // Watt (W)
  float energy    = pzem.energy();       // KiloWatt Hour (kWh)
  float frequency = pzem.frequency();    // Hertz (Hz)
  float pf        = pzem.pf();           // Power Factor (0.00 - 1.00)

  // Cek apakah pembacaan sensor valid
  if (isnan(voltage)) {
    Serial.println("Error membaca PZEM-004T");
    lcd.setCursor(0, 0);
    lcd.print("PZEM Error!     ");
    lcd.setCursor(0, 1);
    lcd.print("Check Wiring    ");
  } else {
    // Tampilan LCD bergantian 3 halaman tiap 2.5 detik
    unsigned long currentMillis = millis();

    if (currentMillis - previousMillis >= interval) {
      previousMillis = currentMillis;
      displayPage = (displayPage + 1) % 3; // Rotasi halaman 0 -> 1 -> 2
      lcd.clear();
    }

    switch (displayPage) {
      case 0:
        // Tampilan 1: Tegangan & Arus
        lcd.setCursor(0, 0);
        lcd.print("Volt : ");
        lcd.print(voltage, 1);
        lcd.print(" V");

        lcd.setCursor(0, 1);
        lcd.print("Curr : ");
        lcd.print(current, 2);
        lcd.print(" A");
        break;

      case 1:
        // Tampilan 2: Daya & Energi
        lcd.setCursor(0, 0);
        lcd.print("Power: ");
        lcd.print(power, 1);
        lcd.print(" W");

        lcd.setCursor(0, 1);
        lcd.print("Energ: ");
        lcd.print(energy, 2);
        lcd.print(" kWh");
        break;

      case 2:
        // Tampilan 3: Frekuensi & Power Factor
        lcd.setCursor(0, 0);
        lcd.print("Freq : ");
        lcd.print(frequency, 1);
        lcd.print(" Hz");

        lcd.setCursor(0, 1);
        lcd.print("PF   : ");
        lcd.print(pf, 2);
        break;
    }
  }

  delay(200);
}