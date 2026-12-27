const fs = require("fs");
const path = require("path");

/**
 * Validates that a file's magic bytes / signature match its declared extension.
 * Prevents spoofed extensions (e.g., an executable renamed to .pdf).
 *
 * @param {string|Buffer} filePathOrBuffer
 * @param {string} originalName
 * @returns {{ valid: boolean, reason?: string }}
 */
function validateFileSignature(filePathOrBuffer, originalName) {
  const ext = path.extname(originalName || "").toLowerCase();

  let fd;
  try {
    let buffer;
    if (Buffer.isBuffer(filePathOrBuffer)) {
      if (filePathOrBuffer.length === 0) {
        return { valid: false, reason: "Uploaded file is empty." };
      }
      buffer = filePathOrBuffer.subarray(0, Math.min(512, filePathOrBuffer.length));
    } else {
      const stats = fs.statSync(filePathOrBuffer);
      if (stats.size === 0) {
        return { valid: false, reason: "Uploaded file is empty." };
      }

      const bytesToRead = Math.min(512, stats.size);
      buffer = Buffer.alloc(bytesToRead);
      fd = fs.openSync(filePathOrBuffer, "r");
      fs.readSync(fd, buffer, 0, bytesToRead, 0);
    }

    if (ext === ".pdf") {
      // PDF files start with %PDF-
      const header = buffer.slice(0, 5).toString("ascii");
      if (header !== "%PDF-") {
        return {
          valid: false,
          reason: "Invalid or corrupted PDF file signature."
        };
      }
      return { valid: true };
    }

    if (ext === ".docx") {
      // DOCX files are ZIP archives starting with PK\x03\x04 (0x50 0x4B 0x03 0x04)
      if (
        buffer.length < 4 ||
        buffer[0] !== 0x50 ||
        buffer[1] !== 0x4b ||
        buffer[2] !== 0x03 ||
        buffer[3] !== 0x04
      ) {
        return {
          valid: false,
          reason: "Invalid or corrupted DOCX file signature."
        };
      }
      return { valid: true };
    }

    if (ext === ".txt") {
      // Plain text files should not contain NUL bytes
      if (buffer.includes(0x00)) {
        return {
          valid: false,
          reason: "Invalid TXT file: binary content detected."
        };
      }
      return { valid: true };
    }

    return { valid: false, reason: "Unsupported file type." };
  } catch (err) {
    return { valid: false, reason: "Could not read uploaded file for validation." };
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close error
      }
    }
  }
}

module.exports = {
  validateFileSignature
};
