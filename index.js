import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { connectDB } from "./src/config/db.js";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./src/config/auth.js";
import { verifyJWT, verifyRole } from "./src/middlewares/authMiddleware.js";
import menuRoutes from "./src/routes/menuRoutes.js";
import menuRoutes from "./src/routes/menuRoutes.js";
import orderRoutes from "./src/routes/orderRoutes.js";

const app = express();
const PORT = process.env.PORT || 5000;

// Allowed frontend origins (Local + Production)
const allowedOrigins = [
  process.env.CLIENT_URL,
  "http://localhost:3000",
].filter(Boolean);

// Security & Parsing Middlewares
app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (like Postman, mobile apps, or server-to-server)
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error("Not allowed by CORS"));
      }
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

// Mount Better Auth routes
app.all("/api/auth/*splat", toNodeHandler(auth));



// NOTE: Stripe Webhook route will be mounted BEFORE express.json() in Phase 6
app.use(express.json({ limit: "10mb" }));
app.use(cookieParser());

// Test Protected Route (Verifies 401 when no token is sent)
app.get("/api/test-auth", verifyJWT, (req, res) => {
  res.status(200).json({
    success: true,
    message: "JWT verified successfully",
    user: req.user,
  });
});



// Mount Application API Routes
app.use("/api/menu", menuRoutes);    

// Mount Application API Routes
app.use("/api/orders", orderRoutes);



// Health Check Route
app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "PizzaHub API Server is running smoothly",
    user: req.user,
  });
});

// 404 Handler for Unmatched Routes
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
});

// Centralized Error Handling Middleware
app.use((err, req, res, next) => {
  console.error("Server Error:", err.message);
  const statusCode = err.statusCode || 500;
  res.status(statusCode).json({
    success: false,
    message: err.message || "Internal Server Error",
  });
});

// Connect Database & Start Server
await connectDB();

if (process.env.NODE_ENV !== "production") {
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

export default app;