const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const extractText = require("../services/textExtraction.services");
const chunkText = require("../services/textChunking.services");
const { validateFileSignature } = require("../utils/fileValidation");
const { cosineSimilarity, averageVectors } = require("../services/embedding.services");
const {
  answerQuestionWithContext,
  getConfiguredModel,
  mapGeminiError,
  GeminiApiError
} = require("../services/qa.services");

describe("Text Extraction & Chunking Services", () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "filemind-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("extracts text from a .txt file", async () => {
    const filePath = path.join(tmpDir, "notes.txt");
    fs.writeFileSync(filePath, "Operating systems manage hardware and processes.", "utf8");
    const text = await extractText(filePath);
    assert.equal(text, "Operating systems manage hardware and processes.");
  });

  it("rejects unsupported file extensions in extractText", async () => {
    const filePath = path.join(tmpDir, "image.png");
    fs.writeFileSync(filePath, "fake png");
    await assert.rejects(() => extractText(filePath), /Unsupported file type/);
  });

  it("splits text into overlapping chunks", () => {
    const longText = "A".repeat(1500);
    const chunks = chunkText(longText, 1000, 200);
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].length, 1000);
    assert.equal(chunks[1].length, 700);
  });

  it("returns empty array for blank text and throws on invalid overlap", () => {
    assert.deepEqual(chunkText("   "), []);
    assert.throws(() => chunkText("hello", 100, 100), /Overlap must be non-negative/);
  });
});

describe("File Signature Validation", () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "filemind-sig-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("accepts valid PDF, DOCX, and TXT signatures", () => {
    const pdfPath = path.join(tmpDir, "valid.pdf");
    fs.writeFileSync(pdfPath, "%PDF-1.7\n%mock");
    assert.equal(validateFileSignature(pdfPath, "valid.pdf").valid, true);

    const docxPath = path.join(tmpDir, "valid.docx");
    fs.writeFileSync(docxPath, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]));
    assert.equal(validateFileSignature(docxPath, "valid.docx").valid, true);

    const txtPath = path.join(tmpDir, "valid.txt");
    fs.writeFileSync(txtPath, "Plain text content");
    assert.equal(validateFileSignature(txtPath, "valid.txt").valid, true);
  });

  it("rejects spoofed PDF, spoofed DOCX, binary TXT, and empty files", () => {
    const fakePdf = path.join(tmpDir, "fake.pdf");
    fs.writeFileSync(fakePdf, "MZ\x90\x00not a pdf");
    assert.equal(validateFileSignature(fakePdf, "fake.pdf").valid, false);

    const fakeDocx = path.join(tmpDir, "fake.docx");
    fs.writeFileSync(fakeDocx, "plain text pretending to be docx");
    assert.equal(validateFileSignature(fakeDocx, "fake.docx").valid, false);

    const binaryTxt = path.join(tmpDir, "binary.txt");
    fs.writeFileSync(binaryTxt, Buffer.from([0x41, 0x00, 0x42]));
    assert.equal(validateFileSignature(binaryTxt, "binary.txt").valid, false);

    const emptyFile = path.join(tmpDir, "empty.txt");
    fs.writeFileSync(emptyFile, "");
    assert.equal(validateFileSignature(emptyFile, "empty.txt").valid, false);
  });
});

describe("Embedding Math & Q&A Grounding", () => {
  it("computes cosine similarity and centroid vectors accurately", () => {
    assert.equal(cosineSimilarity([1, 0, 0], [1, 0, 0]), 1);
    assert.equal(cosineSimilarity([1, 0, 0], [0, 1, 0]), 0);
    assert.deepEqual(averageVectors([[1, 2, 3], [3, 2, 1]]), [2, 2, 2]);
  });

  it("returns grounded fallback message when no chunks match", async () => {
    const res = await answerQuestionWithContext("What is quantum entanglement?", []);
    assert.match(res.answer, /could not find any relevant information/i);
    assert.deepEqual(res.sources, []);
  });

  it("reads GEMINI_MODEL from environment with safe default", () => {
    const prev = process.env.GEMINI_MODEL;
    delete process.env.GEMINI_MODEL;
    assert.equal(getConfiguredModel(), "gemini-3.1-flash-lite");

    process.env.GEMINI_MODEL = "gemini-3.8-flash";
    assert.equal(getConfiguredModel(), "gemini-3.8-flash");

    if (prev !== undefined) process.env.GEMINI_MODEL = prev;
    else delete process.env.GEMINI_MODEL;
  });

  it("maps Gemini 429, 403, 400, and 500 errors without leaking secrets", () => {
    const err429 = mapGeminiError(429, "Quota exceeded for key AIzaSecret");
    assert.ok(err429 instanceof GeminiApiError);
    assert.equal(err429.statusCode, 429);
    assert.match(err429.message, /AI usage limit reached/i);
    assert.ok(!err429.message.includes("AIzaSecret"));

    assert.equal(mapGeminiError(403).statusCode, 403);
    assert.equal(mapGeminiError(400).statusCode, 400);
    assert.equal(mapGeminiError(500).statusCode, 503);
  });
});
