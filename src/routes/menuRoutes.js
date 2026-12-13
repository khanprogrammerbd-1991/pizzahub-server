import { Router } from "express";
import { verifyJWT, verifyRole } from "../middlewares/authMiddleware.js";
import {
  createMenuItem,
  deleteMenuItem,
  getAllMenuItems,
  getMenuItemById,
  getVendorMenuItems,
  updateMenuItem,
} from "../controllers/menuController.js";

const router = Router();

// Public Routes (No login required)
router.get("/", getAllMenuItems);

// Vendor Private Routes (MUST be placed BEFORE "/:id"!)
router.get("/vendor/my-items", verifyJWT, verifyRole("vendor"), getVendorMenuItems);
router.post("/", verifyJWT, verifyRole("vendor"), createMenuItem);
router.patch("/:id", verifyJWT, verifyRole("vendor"), updateMenuItem);

// Vendor (Owner) or Admin Moderation Delete
router.delete("/:id", verifyJWT, verifyRole("vendor", "admin"), deleteMenuItem);

// Public Single Item Route (Dynamic :id parameter goes AFTER static subpaths)
router.get("/:id", getMenuItemById);

export default router;