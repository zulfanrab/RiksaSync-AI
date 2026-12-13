/**
 * ==============================================================================
 * GOOGLE APPS SCRIPT: KONVERTER DOCX -> PDF GRATIS (DRIVE API)
 * PT AKSARA RIKSA PERDANA (RiksaSync AI)
 * ==============================================================================
 * Alternatif gratis tanpa server Docker/VPS menggunakan Google Drive converter.
 *
 * CARA PASANG (2 MENIT):
 * 1. Buka https://script.google.com -> Proyek Baru (atau gabung ke script baru).
 * 2. Tempel seluruh kode ini ke Code.gs.
 * 3. Di panel kiri "Layanan" (+), tambahkan "Drive API" (Google Drive API).
 * 4. Klik "Terapkan" -> "Deployment baru" -> Jenis: "Aplikasi web":
 *    - Jalankan sebagai: Saya (Me)
 *    - Yang memiliki akses: Siapa saja (Anyone)
 * 5. Salin URL Web App (/exec) lalu masukkan ke .env / Vercel:
 *    GAS_PDF_CONVERTER_URL=https://script.google.com/macros/s/.../exec
 * ==============================================================================
 */

function doGet() {
  return ContentService.createTextOutput(
    JSON.stringify({ ok: true, service: 'RiksaSync DOCX to PDF Converter' })
  ).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  var tempDocId = null;
  try {
    var rawBody = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var payload = JSON.parse(rawBody);
    var docxBase64 = payload.docxBase64;
    var fileName = (payload.fileName || 'Surat_Tugas.docx').replace(/\.docx$/i, '');

    if (!docxBase64) {
      return jsonResponse({ ok: false, error: 'Payload docxBase64 kosong.' });
    }

    var docxBytes = Utilities.base64Decode(docxBase64);
    var docxBlob = Utilities.newBlob(
      docxBytes,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      fileName + '.docx'
    );

    // Mendukung Drive API v3 (Drive.Files.create) maupun Drive API v2 (Drive.Files.insert)
    if (typeof Drive !== 'undefined' && Drive.Files && typeof Drive.Files.create === 'function') {
      var createdV3 = Drive.Files.create(
        {
          name: '__tmp_riksasync_' + fileName + '_' + Date.now(),
          mimeType: 'application/vnd.google-apps.document'
        },
        docxBlob
      );
      tempDocId = createdV3.id;
    } else if (typeof Drive !== 'undefined' && Drive.Files && typeof Drive.Files.insert === 'function') {
      var createdV2 = Drive.Files.insert(
        {
          title: '__tmp_riksasync_' + fileName + '_' + Date.now(),
          mimeType: 'application/vnd.google-apps.document'
        },
        docxBlob,
        { convert: true }
      );
      tempDocId = createdV2.id;
    } else {
      throw new Error(
        'Layanan Drive API belum diaktifkan di Apps Script. Tambahkan Services (+) -> Drive API.'
      );
    }

    var pdfBlob = DriveApp.getFileById(tempDocId).getAs('application/pdf');
    var pdfBase64 = Utilities.base64Encode(pdfBlob.getBytes());

    return jsonResponse({
      ok: true,
      pdfBase64: pdfBase64,
      engine: 'google-apps-script-drive'
    });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: err && err.message ? err.message : String(err)
    });
  } finally {
    if (tempDocId) {
      try {
        DriveApp.getFileById(tempDocId).setTrashed(true);
      } catch (cleanupErr) {
        // Abaikan error pembersihan file sementara
      }
    }
  }
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
