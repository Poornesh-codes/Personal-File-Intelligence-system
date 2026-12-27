
const mongoose = require("mongoose");

const documentSchema = new mongoose.Schema(
  {
    originalName: {
      type: String,
      required: true
    },

    fileName: {
      type: String,
      required: true
    },

    filePath: {
      type: String,
      required: false,
      default: ""
    },

    gridfsFileId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null
    },

    fileType: {
      type: String,
      required: true
    },

    fileSize: {
      type: Number,
      required: true
    },

    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },

    extractedText: {
      type: String,
      default: ""
    },

    chunks: {
      type: [String],
      default: []
    },

    summary: {
      type: String,
      default: ""
    },

    tags: {
      type: [String],
      default: []
    }
  },
  {
    timestamps: true
  }
);

documentSchema.index({ uploadedBy: 1, createdAt: -1 });

module.exports = mongoose.model("Document", documentSchema);
