import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

const ALLOWED_ROLES = ["customer", "vendor", "admin"];

// 1. ADMIN: Platform-Wide Overview Stats (GET /api/admin/stats)
export async function getPlatformStats(req, res, next) {
  try {
    const db = getDB();

    const [totalUsers, totalVendors, totalPizzas, orders] = await Promise.all([
      db.collection("users").countDocuments({}),
      db.collection("users").countDocuments({ role: "vendor" }),
      db.collection("menuItems").countDocuments({}),
      db
        .collection("orders")
        .find({ status: { $ne: "cancelled" } })
        .project({ totalPrice: 1 })
        .toArray(),
    ]);

    const totalRevenue = orders.reduce(
      (sum, o) => sum + Number(o.totalPrice || 0),
      0
    );

    res.status(200).json({
      success: true,
      data: {
        totalUsers,
        totalVendors,
        totalPizzas,
        totalOrders: orders.length,
        totalRevenue: Number(totalRevenue.toFixed(2)),
      },
    });
  } catch (error) {
    next(error);
  }
}

// 2. ADMIN: List All Users (GET /api/admin/users)
export async function getAllUsersAdmin(req, res, next) {
  try {
    const db = getDB();
    const users = await db
      .collection("users")
      .find({})
      .project({
        name: 1,
        email: 1,
        role: 1,
        businessName: 1,
        subscriptionPlan: 1,
        isBlocked: 1,
        createdAt: 1,
      })
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      data: users,
    });
  } catch (error) {
    next(error);
  }
}

// 3. ADMIN: Block or Unblock a User Account (PATCH /api/admin/users/:id/block)
export async function toggleUserBlockStatus(req, res, next) {
  try {
    const { id } = req.params;
    const { isBlocked } = req.body;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid user ID format",
      });
    }

    // Prevent Admin from blocking their own account
    if (req.user.id === id) {
      return res.status(400).json({
        success: false,
        message: "Security Guard: You cannot block your own admin account",
      });
    }

    const db = getDB();
    const userObjectId = new ObjectId(id);
    const targetUser = await db
      .collection("users")
      .findOne({ _id: userObjectId });

    if (!targetUser) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const nextBlockedState = Boolean(isBlocked);

    await db.collection("users").updateOne(
      { _id: userObjectId },
      { $set: { isBlocked: nextBlockedState, updatedAt: new Date() } }
    );

    // If blocking user, immediately purge their active Better Auth sessions
    if (nextBlockedState) {
      await db.collection("session").deleteMany({
        $or: [{ userId: id }, { userId: userObjectId }],
      });
    }

    res.status(200).json({
      success: true,
      message: nextBlockedState
        ? `User "${targetUser.name}" has been blocked`
        : `User "${targetUser.name}" has been unblocked`,
    });
  } catch (error) {
    next(error);
  }
}

// 4. ADMIN: Update User Role (PATCH /api/admin/users/:id/role)
export async function updateUserRole(req, res, next) {
  try {
    const { id } = req.params;
    const { role } = req.body;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid user ID format",
      });
    }

    if (!ALLOWED_ROLES.includes(role)) {
      return res.status(400).json({
        success: false,
        message: `Role must be one of: ${ALLOWED_ROLES.join(", ")}`,
      });
    }

    // Prevent Admin from demoting themselves
    if (req.user.id === id && role !== "admin") {
      return res.status(400).json({
        success: false,
        message: "Security Guard: You cannot remove your own admin role",
      });
    }

    const db = getDB();
    const result = await db.collection("users").updateOne(
      { _id: new ObjectId(id) },
      { $set: { role, updatedAt: new Date() } }
    );

    if (result.matchedCount === 0) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    res.status(200).json({
      success: true,
      message: `User role updated to "${role}"`,
    });
  } catch (error) {
    next(error);
  }
}

// 5. ADMIN: List All Menu Items Across All Vendors (GET /api/admin/menu)
export async function getAllMenuAdmin(req, res, next) {
  try {
    const db = getDB();
    const items = await db
      .collection("menuItems")
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      data: items,
    });
  } catch (error) {
    next(error);
  }
}

// 6. ADMIN: View All Contact / Support Messages (GET /api/admin/messages)
export async function getAllContactMessages(req, res, next) {
  try {
    const db = getDB();
    const messages = await db
      .collection("contactMessages")
      .find({})
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();

    res.status(200).json({
      success: true,
      data: messages,
    });
  } catch (error) {
    next(error);
  }
}

// 7. ADMIN: Mark a Contact Message as Read (PATCH /api/admin/messages/:id/read)
export async function markMessageAsRead(req, res, next) {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid message ID format",
      });
    }

    const db = getDB();
    const result = await db.collection("contactMessages").updateOne(
      { _id: new ObjectId(id) },
      { $set: { status: "read", readAt: new Date() } }
    );

    if (result.matchedCount === 0) {
      return res.status(404).json({
        success: false,
        message: "Message not found",
      });
    }

    res.status(200).json({
      success: true,
      message: "Message marked as read",
    });
  } catch (error) {
    next(error);
  }
}