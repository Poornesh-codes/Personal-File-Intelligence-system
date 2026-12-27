const fs = require("fs");
const path = require("path");
const pdfParse = require("pdf-parse");
const mammoth = require("mammoth");

const extractText = async (filePathOrBuffer, originalName = "") => {
  const isBuffer = Buffer.isBuffer(filePathOrBuffer);
  const extension = path.extname(isBuffer ? originalName : filePathOrBuffer).toLowerCase();

  if (extension === ".pdf") {
    const buffer = isBuffer ? filePathOrBuffer : fs.readFileSync(filePathOrBuffer);
    const result = await pdfParse(buffer);
    return result.text;
  }

  if (extension === ".docx") {
    const result = await mammoth.extractRawText(
      isBuffer ? { buffer: filePathOrBuffer } : { path: filePathOrBuffer }
    );
    return result.value;
  }

  if (extension === ".txt") {
    return isBuffer
      ? filePathOrBuffer.toString("utf8")
      : fs.readFileSync(filePathOrBuffer, "utf8");
  }

  throw new Error("Unsupported file type");
};

module.exports = extractText;