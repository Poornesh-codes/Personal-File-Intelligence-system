const mongoose = require("mongoose");

let cachedPromise = null;

const connectDb = async () => {
    if (mongoose.connection.readyState === 1) {
        return mongoose.connection;
    }

    if (!cachedPromise) {
        cachedPromise = mongoose.connect(process.env.MONGO_URI).then((conn) => {
            console.log("MongoDB connected");
            return conn;
        }).catch((error) => {
            cachedPromise = null;
            console.error("MongoDB connection failed:", error.message);
            if (!process.env.VERCEL && require.main === module) {
                process.exit(1);
            }
            throw error;
        });
    }

    return cachedPromise;
};

module.exports = connectDb;