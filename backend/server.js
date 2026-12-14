const express = require("express");
const cors = require("cors");
const multer = require("multer");
require("dotenv").config();

const connectDB = require("./config/db");
const authRoutes = require("./routes/auth.routes");
const documentRoutes = require("./routes/document.routes");

const app = express();

// Configure CORS from CORS_ORIGIN (comma-separated) or allow all in local dev
const allowedOrigins = (process.env.CORS_ORIGIN || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: function (origin, callback) {
      // Allow requests with no origin (curl, mobile, server-to-server) or if CORS_ORIGIN is unset
      if (!origin || allowedOrigins.length === 0 || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error("Not allowed by CORS"));
    },
    credentials: true
  })
);

app.use(express.json({ limit: "1mb" }));

// Ensure MongoDB is connected in Vercel serverless environments before handling API routes
if (process.env.VERCEL) {
  app.use("/api", async (req, res, next) => {
    try {
      await connectDB();
      next();
    } catch (err) {
      res.status(500).json({ message: "Database connection failed" });
    }
  });
}

app.use("/api/auth", authRoutes);
app.use("/api/documents", documentRoutes);

app.get("/", (req, res) => {
  res.json({
    message: "Personal File Intelligence API is running"
  });
});

// Centralized error handler for Multer, malformed JSON, and CORS without leaking stack traces
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({ message: "File is too large. Maximum size is 10 MB." });
    }
    return res.status(400).json({ message: err.message || "File upload error." });
  }

  if (err && err.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Malformed JSON request body." });
  }

  if (err && err.message) {
    const status = err.statusCode || (err.message.includes("CORS") ? 403 : 400);
    return res.status(status).json({ message: err.message });
  }

  res.status(500).json({ message: "Internal server error" });
});

if (require.main === module) {
  connectDB();
  const PORT = process.env.PORT || 5000;
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
}

module.exports = app;
