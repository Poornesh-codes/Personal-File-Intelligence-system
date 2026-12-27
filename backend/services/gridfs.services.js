const { Readable } = require("stream");
const mongoose = require("mongoose");

const BUCKET_NAME = "uploads";

function getGridFSBucket() {
  const db = mongoose.connection?.db;
  if (!db) {
    throw new Error("MongoDB connection is not ready for GridFS");
  }
  return new mongoose.mongo.GridFSBucket(db, { bucketName: BUCKET_NAME });
}

/**
 * Uploads an in-memory file Buffer to MongoDB GridFS.
 * @param {Buffer} buffer
 * @param {{ filename: string, contentType?: string, metadata?: object }} options
 * @returns {Promise<mongoose.Types.ObjectId>}
 */
function uploadBufferToGridFS(buffer, { filename, contentType, metadata = {} }) {
  return new Promise((resolve, reject) => {
    const bucket = getGridFSBucket();
    const uploadStream = bucket.openUploadStream(filename, {
      contentType,
      metadata
    });

    uploadStream.on("error", reject);
    uploadStream.on("finish", () => {
      resolve(uploadStream.id);
    });

    Readable.from(buffer).pipe(uploadStream);
  });
}

/**
 * Opens a GridFS download stream by file ObjectId.
 * @param {string|mongoose.Types.ObjectId} fileId
 */
function openGridFSDownloadStream(fileId) {
  const bucket = getGridFSBucket();
  const objectId =
    fileId instanceof mongoose.Types.ObjectId
      ? fileId
      : new mongoose.Types.ObjectId(fileId);
  return bucket.openDownloadStream(objectId);
}

/**
 * Deletes a file from GridFS by ObjectId, ignoring missing-file errors.
 * @param {string|mongoose.Types.ObjectId} fileId
 */
async function deleteFromGridFS(fileId) {
  if (!fileId) return;
  const bucket = getGridFSBucket();
  const objectId =
    fileId instanceof mongoose.Types.ObjectId
      ? fileId
      : new mongoose.Types.ObjectId(fileId);
  try {
    await bucket.delete(objectId);
  } catch (err) {
    if (err && /FileNotFound/i.test(err.message)) {
      return;
    }
    throw err;
  }
}

module.exports = {
  uploadBufferToGridFS,
  openGridFSDownloadStream,
  deleteFromGridFS
};
