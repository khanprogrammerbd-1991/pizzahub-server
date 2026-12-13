import { Router } from "express";
import { verifyJWT, verifyRole } from "../middlewares/authMiddleware.js";
import {
  cancelCustomerOrder,
  createOrder,
  getAllOrdersAdmin,
  getCustomerOrders,
  getVendorOrders,
  updateOrderStatus,
} from "../controllers/orderController.js";

const router = Router();

// Every order endpoint requires a valid JWT
router.use(verifyJWT);

// Customer Routes
router.post("/", verifyRole("customer"), createOrder);
router.get("/my-orders", verifyRole("customer"), getCustomerOrders);
router.patch("/:id/cancel", verifyRole("customer"), cancelCustomerOrder);

// Vendor Routes
router.get("/vendor-orders", verifyRole("vendor"), getVendorOrders);
router.patch("/:id/status", verifyRole("vendor"), updateOrderStatus);

// Admin Route
router.get("/admin/all", verifyRole("admin"), getAllOrdersAdmin);

export default router;