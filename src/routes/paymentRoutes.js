import { Router } from "express";
import { verifyJWT, verifyRole } from "../middlewares/authMiddleware.js";
import {
  createOrderCheckoutSession,
  createVendorSubscriptionSession,
  verifyCheckoutSession,
} from "../controllers/paymentController.js";

const router = Router();

// Every JSON payment route requires an authenticated JWT
router.use(verifyJWT);

// Customer: Pay for an existing pizza order
router.post(
  "/create-order-checkout",
  verifyRole("customer"),
  createOrderCheckoutSession
);

// Vendor: Upgrade store to Vendor Premium plan ($19.99)
router.post(
  "/create-vendor-subscription",
  verifyRole("vendor"),
  createVendorSubscriptionSession
);

// Customer or Vendor: Verify completed Stripe Checkout session on return
router.post(
  "/verify-session",
  verifyRole("customer", "vendor"),
  verifyCheckoutSession
);

export default router;