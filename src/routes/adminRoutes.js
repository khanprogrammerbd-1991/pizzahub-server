import { Router } from "express";
import { verifyJWT, verifyRole } from "../middlewares/authMiddleware.js";
import {
  getAllMenuAdmin,
  getAllUsersAdmin,
  getPlatformStats,
  toggleUserBlockStatus,
  updateUserRole,
} from "../controllers/adminController.js";

const router = Router();

// Strictly lock every route in this file to verified Admins only
router.use(verifyJWT, verifyRole("admin"));

router.get("/stats", getPlatformStats);
router.get("/users", getAllUsersAdmin);
router.patch("/users/:id/block", toggleUserBlockStatus);
router.patch("/users/:id/role", updateUserRole);
router.get("/menu", getAllMenuAdmin);

export default router;