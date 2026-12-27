const multer = require("multer");
const path = require("path");

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_EXTENSIONS = [".pdf", ".docx", ".txt"];
const ALLOWED_MIME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  // Some browsers/clients send generic octet-stream for .txt or .docx; magic bytes will still verify
  "application/octet-stream"
];

const storage = multer.memoryStorage();

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1
  },
  fileFilter: function (req, file, cb) {
    const extension = path.extname(file.originalname || "").toLowerCase();
    const mime = (file.mimetype || "").split(";")[0].trim().toLowerCase();

    if (!ALLOWED_EXTENSIONS.includes(extension)) {
      return cb(new Error("Only PDF, DOCX and TXT files are allowed"));
    }

    if (mime && !ALLOWED_MIME_TYPES.includes(mime)) {
      return cb(new Error("Unsupported file MIME type"));
    }

    cb(null, true);
  }
});

module.exports = upload;
module.exports.MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_BYTES;
