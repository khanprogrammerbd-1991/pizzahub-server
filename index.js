import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { connectDB } from "./src/config/db.js";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./src/config/auth.js";
import { verifyJWT } from "./src/middlewares/authMiddleware.js";
import menuRoutes from "./src/routes/menuRoutes.js";
import orderRoutes from "./src/routes/orderRoutes.js";
import adminRoutes from "./src/routes/adminRoutes.js";
import contactRoutes from "./src/routes/contactRoutes.js";
import paymentRoutes from "./src/routes/paymentRoutes.js";
import { handleStripeWebhook } from "./src/controllers/paymentController.js";

const app = express();
const PORT = process.env.PORT || 5000;

// Allowed frontend origins (Local + Production, normalized without trailing slash)
const allowedOrigins = [
  process.env.CLIENT_URL?.replace(/\/$/, ""),
  "https://pizzahub-client-mocha.vercel.app",
  "http://localhost:3000",
].filter(Boolean);

// Security & Parsing Middlewares
app.use(
  cors({
    origin: (origin, callback) => {
      const isVercelClientPreview =
        origin &&
        origin.startsWith("https://pizzahub-client-") &&
        origin.endsWith(".vercel.app");

      if (!origin || allowedOrigins.includes(origin) || isVercelClientPreview) {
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

// Mount Better Auth routes BEFORE express.json()
app.all("/api/auth/*splat", toNodeHandler(auth));

// Stripe Webhook MUST receive raw unparsed bytes BEFORE express.json()
app.post(
  "/api/payments/webhook",
  express.raw({ type: "application/json" }),
  handleStripeWebhook
);

app.use(express.json({ limit: "10mb" }));
app.use(cookieParser());

// Health Check Route
app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "PizzaHub API Server is running smoothly",
  });
});

// Test Protected Route (Verifies 401 when no token is sent)
app.get("/api/test-auth", verifyJWT, (req, res) => {
  res.status(200).json({
    success: true,
    message: "JWT verified successfully",
    user: req.user,
  });
});

// Application API Routes
app.use("/api/menu", menuRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/contact", contactRoutes);
app.use("/api/payments", paymentRoutes);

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