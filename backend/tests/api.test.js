const { describe, it, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { Duplex, Readable } = require("node:stream");
const fs = require("node:fs");
const mongoose = require("mongoose");

process.env.JWT_SECRET = "test-jwt-secret-key-for-unit-tests";
process.env.GEMINI_API_KEY = "test-gemini-api-key";
process.env.GEMINI_MODEL = "gemini-3.8-flash";

const User = require("../models/User");
const Document = require("../models/Document");
const ChunkEmbedding = require("../models/ChunkEmbedding");
const gridfsService = require("../services/gridfs.services");
const app = require("../server");

/**
 * Dispatches an HTTP request directly through the Express app in-process
 * without opening a TCP socket (works in restricted sandbox/CI environments).
 */
async function invokeApp(expressApp, { method = "GET", url = "/", headers = {}, body = null }) {
  let rawBuffer = Buffer.alloc(0);
  const normalizedHeaders = {};
  for (const [k, v] of Object.entries(headers)) {
    normalizedHeaders[k.toLowerCase()] = v;
  }

  if (body instanceof FormData) {
    const tempReq = new Request("http://localhost" + url, { method, body });
    normalizedHeaders["content-type"] = tempReq.headers.get("content-type");
    rawBuffer = Buffer.from(await tempReq.arrayBuffer());
    normalizedHeaders["content-length"] = String(rawBuffer.length);
  } else if (body !== null && body !== undefined) {
    const str = typeof body === "string" ? body : JSON.stringify(body);
    rawBuffer = Buffer.from(str, "utf8");
    if (!normalizedHeaders["content-type"]) {
      normalizedHeaders["content-type"] = "application/json";
    }
    normalizedHeaders["content-length"] = String(rawBuffer.length);
  }

  return new Promise((resolve, reject) => {
    const fakeSocket = new Duplex({
      read() {},
      write(chunk, encoding, cb) {
        cb();
      }
    });
    fakeSocket.remoteAddress = "127.0.0.1";
    fakeSocket.setTimeout = () => {};

    const req = new http.IncomingMessage(fakeSocket);
    req.method = method;
    req.url = url;
    req.headers = normalizedHeaders;

    const res = new http.ServerResponse(req);
    res.assignSocket(fakeSocket);
    const chunks = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      return origWrite(chunk, encoding, cb);
    };

    res.end = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      const fullBuf = Buffer.concat(chunks);
      const text = fullBuf.toString("utf8");
      let jsonBody = null;
      try {
        jsonBody = JSON.parse(text);
      } catch {
        // non-JSON response
      }
      const result = origEnd(chunk, encoding, cb);
      resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        text,
        buffer: fullBuf,
        json: async () => jsonBody
      });
      return result;
    };

    try {
      expressApp(req, res);
      setImmediate(() => {
        if (rawBuffer.length > 0) {
          req.push(rawBuffer);
        }
        req.complete = true;
        req.push(null);
      });
    } catch (err) {
      reject(err);
    }
  });
}

describe("FileMind API Integration Tests", () => {
  let usersStore = [];
  let docsStore = [];
  let embeddingsStore = [];
  let gridfsStore = new Map();
  const createdFiles = [];
  const originalFetch = global.fetch;

  const stubs = [];
  function stubMethod(obj, method, fn) {
    stubs.push({ obj, method, original: obj[method] });
    obj[method] = fn;
  }

  before(async () => {
    stubMethod(User, "findOne", async (query) => {
      return usersStore.find((u) => u.email === query.email) || null;
    });

    stubMethod(User, "create", async (data) => {
      const user = {
        _id: new mongoose.Types.ObjectId(),
        ...data
      };
      usersStore.push(user);
      return user;
    });

    stubMethod(Document, "create", async (data) => {
      const doc = {
        _id: new mongoose.Types.ObjectId(),
        tags: [],
        summary: "",
        createdAt: new Date(),
        ...data,
        save: async function () {
          return this;
        }
      };
      docsStore.push(doc);
      if (doc.filePath) createdFiles.push(doc.filePath);
      return doc;
    });

    stubMethod(Document, "find", (filter) => {
      let results = docsStore.filter((d) => {
        if (filter.uploadedBy && String(d.uploadedBy) !== String(filter.uploadedBy)) return false;
        if (filter._id && filter._id.$ne && String(d._id) === String(filter._id.$ne)) return false;
        if (filter._id && !filter._id.$ne && String(d._id) !== String(filter._id)) return false;
        if (filter.tag && !(d.tags || []).includes(filter.tag)) return false;
        if (filter.$or) {
          const matchesOr = filter.$or.some((cond) => {
            if (cond.originalName instanceof RegExp) return cond.originalName.test(d.originalName);
            if (cond.extractedText instanceof RegExp) return cond.extractedText.test(d.extractedText || "");
            if (cond.chunks instanceof RegExp) return (d.chunks || []).some((c) => cond.chunks.test(c));
            if (cond.tags instanceof RegExp) return (d.tags || []).some((t) => cond.tags.test(t));
            return false;
          });
          if (!matchesOr) return false;
        }
        return true;
      });
      return {
        sort: async () => results,
        then: (resolve) => resolve(results)
      };
    });

    stubMethod(Document, "findOne", async (query) => {
      return (
        docsStore.find(
          (d) =>
            String(d._id) === String(query._id) &&
            String(d.uploadedBy) === String(query.uploadedBy)
        ) || null
      );
    });

    stubMethod(Document, "deleteOne", async (query) => {
      docsStore = docsStore.filter((d) => String(d._id) !== String(query._id));
      return { deletedCount: 1 };
    });

    stubMethod(ChunkEmbedding, "insertMany", async (items) => {
      const inserted = items.map((item) => ({
        _id: new mongoose.Types.ObjectId(),
        ...item
      }));
      embeddingsStore.push(...inserted);
      return inserted;
    });

    stubMethod(ChunkEmbedding, "countDocuments", async (filter) => {
      return embeddingsStore.filter((e) => String(e.uploadedBy) === String(filter.uploadedBy)).length;
    });

    stubMethod(ChunkEmbedding, "find", async (filter) => {
      return embeddingsStore.filter((e) => {
        if (filter.uploadedBy && String(e.uploadedBy) !== String(filter.uploadedBy)) return false;
        if (filter.documentId && !filter.documentId.$ne && String(e.documentId) !== String(filter.documentId)) return false;
        if (filter.documentId && filter.documentId.$ne && String(e.documentId) === String(filter.documentId.$ne)) return false;
        return true;
      });
    });

    stubMethod(ChunkEmbedding, "deleteMany", async (query) => {
      embeddingsStore = embeddingsStore.filter((e) => String(e.documentId) !== String(query.documentId));
      return { deletedCount: 1 };
    });

    stubMethod(gridfsService, "uploadBufferToGridFS", async (buffer, options) => {
      const id = new mongoose.Types.ObjectId();
      gridfsStore.set(String(id), { buffer: Buffer.from(buffer), ...options });
      return id;
    });

    stubMethod(gridfsService, "openGridFSDownloadStream", (fileId) => {
      const entry = gridfsStore.get(String(fileId));
      if (!entry) {
        const stream = new Readable({ read() {} });
        process.nextTick(() => stream.destroy(new Error("FileNotFound: missing")));
        return stream;
      }
      return Readable.from(entry.buffer);
    });

    stubMethod(gridfsService, "deleteFromGridFS", async (fileId) => {
      gridfsStore.delete(String(fileId));
    });

    // Mock external Gemini HTTP calls
    global.fetch = async (url, options) => {
      const urlStr = String(url);

      if (urlStr.includes(":batchEmbedContents")) {
        const body = JSON.parse(options.body);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            embeddings: body.requests.map(() => ({ values: [0.9, 0.1, 0.0] }))
          })
        };
      }

      if (urlStr.includes(":embedContent")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            embedding: { values: [0.9, 0.1, 0.0] }
          })
        };
      }

      if (urlStr.includes(":generateContent")) {
        if (global.__mockGeminiStatus === 429) {
          return {
            ok: false,
            status: 429,
            json: async () => ({ error: { message: "Quota exceeded" } })
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: "Object-oriented programming uses classes and objects (os-oop.txt, Chunk 0)."
                    }
                  ]
                }
              }
            ]
          })
        };
      }

      return originalFetch(url, options);
    };
  });

  after(() => {
    global.fetch = originalFetch;
    for (const s of stubs) {
      s.obj[s.method] = s.original;
    }
    for (const fp of createdFiles) {
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    }
  });

  beforeEach(() => {
    global.__mockGeminiStatus = 200;
  });

  it("registers, logs in, and rejects unauthorized document access", async () => {
    const unauthRes = await invokeApp(app, { method: "GET", url: "/api/documents" });
    assert.equal(unauthRes.status, 401);

    const regRes = await invokeApp(app, {
      method: "POST",
      url: "/api/auth/register",
      body: {
        name: "Alice",
        email: "alice@example.com",
        password: "password123"
      }
    });
    assert.equal(regRes.status, 201);

    const loginRes = await invokeApp(app, {
      method: "POST",
      url: "/api/auth/login",
      body: {
        email: "alice@example.com",
        password: "password123"
      }
    });
    assert.equal(loginRes.status, 200);
    const loginData = await loginRes.json();
    assert.ok(loginData.token);
  });

  it("uploads TXT, rejects unsupported/spoofed files, searches, asks Q&A with sources, enforces ownership, and deletes", async () => {
    const loginA = await invokeApp(app, {
      method: "POST",
      url: "/api/auth/login",
      body: { email: "alice@example.com", password: "password123" }
    });
    const { token: tokenA } = await loginA.json();

    await invokeApp(app, {
      method: "POST",
      url: "/api/auth/register",
      body: { name: "Bob", email: "bob@example.com", password: "password123" }
    });
    const loginB = await invokeApp(app, {
      method: "POST",
      url: "/api/auth/login",
      body: { email: "bob@example.com", password: "password123" }
    });
    const { token: tokenB } = await loginB.json();

    // 1. Reject unsupported file extension
    const badForm = new FormData();
    badForm.append("file", new Blob(["binary"], { type: "application/octet-stream" }), "malware.exe");
    const badUpload = await invokeApp(app, {
      method: "POST",
      url: "/api/documents/upload",
      headers: { Authorization: `Bearer ${tokenA}` },
      body: badForm
    });
    assert.equal(badUpload.status, 400);

    // 2. Reject spoofed PDF (wrong magic bytes)
    const spoofForm = new FormData();
    spoofForm.append("file", new Blob(["NOT A PDF"], { type: "application/pdf" }), "spoof.pdf");
    const spoofUpload = await invokeApp(app, {
      method: "POST",
      url: "/api/documents/upload",
      headers: { Authorization: `Bearer ${tokenA}` },
      body: spoofForm
    });
    assert.equal(spoofUpload.status, 400);

    // 3. Upload valid TXT document
    const goodForm = new FormData();
    goodForm.append(
      "file",
      new Blob(["Object-oriented programming uses classes and objects for modular software."], {
        type: "text/plain"
      }),
      "os-oop.txt"
    );
    const uploadRes = await invokeApp(app, {
      method: "POST",
      url: "/api/documents/upload",
      headers: { Authorization: `Bearer ${tokenA}` },
      body: goodForm
    });
    assert.equal(uploadRes.status, 201, `Upload failed with ${uploadRes.status}: ${uploadRes.text}`);
    const uploadData = await uploadRes.json();
    const docId = uploadData.document._id;
    assert.ok(uploadData.document.chunks.length > 0);

    // 4. Keyword search
    const kwRes = await invokeApp(app, {
      method: "GET",
      url: "/api/documents?search=classes",
      headers: { Authorization: `Bearer ${tokenA}` }
    });
    assert.equal(kwRes.status, 200);
    const kwData = await kwRes.json();
    assert.equal(kwData.documents.length, 1);

    // 5. Semantic search
    const semRes = await invokeApp(app, {
      method: "GET",
      url: "/api/documents/semantic-search?q=Explain+programming+using+objects",
      headers: { Authorization: `Bearer ${tokenA}` }
    });
    assert.equal(semRes.status, 200);
    const semData = await semRes.json();
    assert.equal(semData.mode, "semantic");
    assert.equal(semData.results.length, 1);

    // 6. AI Q&A with source references
    const qaRes = await invokeApp(app, {
      method: "POST",
      url: "/api/documents/ask",
      headers: { Authorization: `Bearer ${tokenA}` },
      body: { question: "What does OOP use?" }
    });
    assert.equal(qaRes.status, 200);
    const qaData = await qaRes.json();
    assert.match(qaData.answer, /classes and objects/i);
    assert.equal(qaData.sources.length, 1);
    assert.equal(qaData.sources[0].documentName, "os-oop.txt");

    // 7. Quota error handling (429) without exposing API key
    global.__mockGeminiStatus = 429;
    const quotaRes = await invokeApp(app, {
      method: "POST",
      url: "/api/documents/ask",
      headers: { Authorization: `Bearer ${tokenA}` },
      body: { question: "What does OOP use?" }
    });
    assert.equal(quotaRes.status, 429);
    const quotaData = await quotaRes.json();
    assert.match(quotaData.message, /AI usage limit reached/i);
    assert.ok(!quotaData.message.includes(process.env.GEMINI_API_KEY));

    // 8. Ownership restriction: Bob cannot access or delete Alice's document
    const bobFileRes = await invokeApp(app, {
      method: "GET",
      url: `/api/documents/${docId}/file`,
      headers: { Authorization: `Bearer ${tokenB}` }
    });
    assert.equal(bobFileRes.status, 404);

    const bobDeleteRes = await invokeApp(app, {
      method: "DELETE",
      url: `/api/documents/${docId}`,
      headers: { Authorization: `Bearer ${tokenB}` }
    });
    assert.equal(bobDeleteRes.status, 404);

    // 9. Malformed ID returns 400
    const badIdRes = await invokeApp(app, {
      method: "GET",
      url: "/api/documents/not-a-valid-id/file",
      headers: { Authorization: `Bearer ${tokenA}` }
    });
    assert.equal(badIdRes.status, 400);

    // 10. Alice downloads her own file from GridFS, then deletes it
    const downloadRes = await invokeApp(app, {
      method: "GET",
      url: `/api/documents/${docId}/file`,
      headers: { Authorization: `Bearer ${tokenA}` }
    });
    assert.equal(downloadRes.status, 200);
    assert.match(downloadRes.text, /Object-oriented programming/);
    assert.equal(gridfsStore.size, 1);

    const delRes = await invokeApp(app, {
      method: "DELETE",
      url: `/api/documents/${docId}`,
      headers: { Authorization: `Bearer ${tokenA}` }
    });
    assert.equal(delRes.status, 200);
    assert.equal(docsStore.length, 0);
    assert.equal(embeddingsStore.length, 0);
    assert.equal(gridfsStore.size, 0);
  });
});
