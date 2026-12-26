const SHEET_ID = '1PrE6lcD2UlXVGeDsl2ADjQpauOwGioSNTBOsdHIx35Q';

function doPost(e) {
  try {
    Logger.log("Received POST data:", JSON.stringify(e));

    const data = JSON.parse(e.postData.contents);
    const action = data.action;

    if (action === 'debug') {
      return handleDebugData(data);
    } else if (action === 'upload_photo') {
      return handlePhotoUpload(data);
    } else {
      return handleAttendanceData(data);
    }

  } catch (error) {
    console.error("Error in doPost:", error);

    return ContentService
      .createTextOutput(JSON.stringify({
        status: 'error',
        message: error.toString(),
        timestamp: new Date().toISOString()
      }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function doGet(e) {
  try {
    return ContentService.createTextOutput(JSON.stringify({
      status: 'success',
      message: 'Service is running',
      timestamp: new Date().toISOString()
    })).setMimeType(ContentService.MimeType.JSON);
  } catch (error) {
    return createErrorResponse(error);
  }
}

function handleAttendanceData(data) {
  try {
    const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName('RAW_ABSEN');

    const date = data.date || '';
    const time = data.time || '';
    const uid = data.uid || '';
    const foto_id = data.foto_id || '';

    // Validasi data wajib
    if (!date || !time || !uid || !foto_id) {
      throw new Error('Missing required fields: date, time, uid, foto_id');
    }

    // Add new row
    sheet.appendRow([
      date,
      time,
      uid,
      foto_id,
      '', // url_foto (akan diisi nanti oleh ESP32-CAM)
      'PENDING' // status awal
    ]);

    Logger.log('Attendance data saved - Foto ID:', foto_id);

    return ContentService.createTextOutput(JSON.stringify({
      status: 'success',
      message: 'Attendance data saved successfully',
      foto_id: foto_id,
      next_action: 'trigger_camera'
    })).setMimeType(ContentService.MimeType.JSON);

  } catch (error) {
    console.error('Error handling attendance data:', error);
    return createErrorResponse(error);
  }
}

function testReq() {
  let jsonTest = { "action": "upload_photo", "foto_id": "VMMXA9JNWV", "image_data": "oi" };
  handlePhotoUpload(jsonTest);
}

function handlePhotoUpload(data) {
  try {
    const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName('RAW_ABSEN');
    const allData = sheet.getDataRange().getValues();

    const foto_id = data.foto_id;
    const image_data = data.image_data;    
    Logger.log(data.action);

    Logger.log('Processing photo upload for Foto ID:' + foto_id);
    Logger.log('Image data length:' + image_data ? image_data.length : 0);

    if (!foto_id || !image_data) {
      throw new Error('Missing foto_id or image_data');
    }

    // Cari row dengan foto_id yang sesuai
    let targetRow = -1;
    let cardUID = '';

    for (let i = 0; i < allData.length; i++) {
      if (allData[i][3] === foto_id) { // foto_id di column D (index 3)
        targetRow = i + 1;
        cardUID = allData[i][2]; // UID dari column C
        break;
      }
    }    

    if (targetRow === -1) {
      Logger.log('Foto ID not found:' + foto_id);
      return createErrorResponse(new Error('Foto ID not found in spreadsheet'));
    }

    Logger.log('Found matching record - Row:', targetRow, 'UID:', cardUID);

    // Simpan foto ke Google Drive
    const photoUrl = savePhotoToDrive(image_data, cardUID, foto_id);
    

    // Update spreadsheet dengan URL foto dan status
    sheet.getRange(targetRow, 5).setValue(photoUrl); // url_foto di column E
    sheet.getRange(targetRow, 6).setValue('COMPLETED'); // status di column F

    Logger.log('Photo uploaded successfully - URL:', photoUrl);

    return ContentService.createTextOutput(JSON.stringify({
      status: 'success',
      message: 'Photo uploaded successfully',
      foto_id: foto_id,
      photo_url: photoUrl,
      row_updated: targetRow
    })).setMimeType(ContentService.MimeType.JSON);

  } catch (error) {
    console.error('Error handling photo upload:', error);
    return createErrorResponse(error);
  }
}

function savePhotoToDrive(base64Data, cardUID, foto_id) {
  try {
    // Buat timestamp untuk filename
    const now = new Date();
    const timestamp = Utilities.formatDate(now, "GMT+8", "ddMMyyyy_HHmmss");

    // Bersihkan UID untuk filename
    const cleanUID = cardUID;
    const filename = `ATT_${timestamp}_${cleanUID}_${foto_id}.jpg`;

    Logger.log('Saving photo to Drive:', filename);

    // Convert base64 ke blob
    const imageBlob = Utilities.newBlob(
      Utilities.base64Decode(base64Data),
      'image/jpeg',
      filename
    );

    // Dapatkan atau buat folder
    const folder = getOrCreateFolder('ESP32_Attendance_Photos');

    // Simpan file ke Drive
    const file = folder.createFile(imageBlob);

    // Set file agar bisa diakses publik
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

    const fileUrl = file.getUrl();
    Logger.log('Photo saved successfully:', fileUrl);

    return fileUrl;

  } catch (error) {
    console.error('Error saving photo to Drive:', error);
    throw new Error('Failed to save photo: ' + error.toString());
  }
}

function getOrCreateFolder(folderName) {
  try {
    const folders = DriveApp.getFoldersByName(folderName);
    if (folders.hasNext()) {
      return folders.next();
    }

    const newFolder = DriveApp.createFolder(folderName);
    Logger.log('Created new folder:', folderName);
    return newFolder;

  } catch (error) {
    console.error('Error with folder:', error);
    throw new Error('Folder operation failed: ' + error.toString());
  }
}

// Helper function untuk response error
function createErrorResponse(error) {
  return ContentService.createTextOutput(JSON.stringify({
    status: 'error',
    message: error.toString(),
    timestamp: new Date().toISOString()
  })).setMimeType(ContentService.MimeType.JSON);
}

// Function untuk debugging
function viewAllData() {
  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName('RAW_ABSEN');
  const data = sheet.getDataRange().getValues();

  Logger.log('Current data in RAW_ABSEN:');
  data.forEach((row, index) => {
    Logger.log(`Row ${index}: ${JSON.stringify(row)}`);
  });

  return data;
}

function handleDebugData(data) {
  try {
    const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName('Debug');
    
    // Jika sheet Debug tidak ada, buat baru
    if (!sheet) {
      const newSheet = SpreadsheetApp.openById(SHEET_ID).insertSheet('Debug');
      newSheet.getRange(1, 1, 1, 3).setValues([['DateTime', 'Label', 'Error']]);
      return handleDebugData(data); // Panggil ulang setelah buat sheet
    }

    // Gunakan waktu server (Jakarta/Makassar timezone)
    const now = new Date();
    const datetime = Utilities.formatDate(now, "Asia/Makassar", "yyyy-MM-dd HH:mm:ss");
    const label = data.label || '';
    const error = data.error || '';

    // Add new debug entry
    sheet.appendRow([datetime, label, error]);

    Logger.log('Debug data saved:', datetime, label, error);

    return ContentService.createTextOutput(JSON.stringify({
      status: 'success',
      message: 'Debug data saved successfully',
      server_time: datetime
    })).setMimeType(ContentService.MimeType.JSON);

  } catch (error) {
    console.error('Error handling debug data:', error);
    return createErrorResponse(error);
  }
}

// Function untuk clear test data
function clearTestData() {
  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheetByName('RAW_ABSEN');
  sheet.clear();
  // Tambahkan headers kembali
  sheet.getRange(1, 1, 1, 6).setValues([['Tanggal', 'Waktu', 'UID', 'Foto_ID', 'URL_Foto', 'Status']]);
  Logger.log('Test data cleared');
}
