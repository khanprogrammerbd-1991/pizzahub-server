import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

const VENDOR_ALLOWED_STATUSES = [
  "pending",
  "preparing",
  "out_for_delivery",
  "delivered",
  "cancelled",
];

// 1. CUSTOMER: Place a New Pizza Order (POST /api/orders)
export async function createOrder(req, res, next) {
  try {
    const {
      menuItemId,
      sizeLabel,
      quantity,
      deliveryAddress,
      specialInstructions = "",
    } = req.body;

    // Validate MongoDB ObjectId
    if (!ObjectId.isValid(menuItemId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid pizza item ID",
      });
    }

    // Validate quantity (integer between 1 and 20)
    const parsedQty = Number(quantity);
    if (!Number.isInteger(parsedQty) || parsedQty < 1 || parsedQty > 20) {
      return res.status(400).json({
        success: false,
        message: "Quantity must be a whole number between 1 and 20",
      });
    }

    // Validate delivery address
    const cleanAddress = String(deliveryAddress || "").trim();
    if (cleanAddress.length < 6 || cleanAddress.length > 250) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid delivery address (6–250 characters)",
      });
    }

    const db = getDB();

    // Look up live pizza document from MongoDB (never trust client prices)
    const menuItem = await db
      .collection("menuItems")
      .findOne({ _id: new ObjectId(menuItemId) });

    if (!menuItem || !menuItem.isAvailable) {
      return res.status(404).json({
        success: false,
        message: "This pizza is currently unavailable or no longer exists",
      });
    }

    // Match the selected size and retrieve server-verified unit price
    const cleanSizeLabel = String(sizeLabel || "").trim();
    const availableSizes = Array.isArray(menuItem.sizes) ? menuItem.sizes : [];

    let matchedSize = availableSizes.find((s) => s.label === cleanSizeLabel);
    if (!matchedSize && availableSizes.length > 0) {
      matchedSize = availableSizes[0];
    }

    const verifiedSizeLabel = matchedSize ? matchedSize.label : 'Medium (12")';
    const verifiedUnitPrice = matchedSize
      ? Number(matchedSize.price)
      : Number(menuItem.price);

    const totalPrice = Number((verifiedUnitPrice * parsedQty).toFixed(2));

    const newOrder = {
      customerId: req.user.id,
      customerName: req.user.name,
      customerEmail: req.user.email,
      vendorId: menuItem.vendorId,
      vendorName: menuItem.vendorName,
      menuItemId: menuItem._id.toString(),
      pizzaName: menuItem.name,
      pizzaImage: menuItem.image || "",
      sizeLabel: verifiedSizeLabel,
      quantity: parsedQty,
      unitPrice: verifiedUnitPrice,
      totalPrice,
      deliveryAddress: cleanAddress,
      specialInstructions: String(specialInstructions).trim().slice(0, 200),
      status: "pending",
      paymentStatus: "unpaid",
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const result = await db.collection("orders").insertOne(newOrder);

    res.status(201).json({
      success: true,
      message: "Pizza order placed successfully",
      data: { _id: result.insertedId, ...newOrder },
    });
  } catch (error) {
    next(error);
  }
}

// 2. CUSTOMER: View Own Order History (GET /api/orders/my-orders)
export async function getCustomerOrders(req, res, next) {
  try {
    const db = getDB();
    const orders = await db
      .collection("orders")
      .find({ customerId: req.user.id })
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      data: orders,
    });
  } catch (error) {
    next(error);
  }
}

// 3. CUSTOMER: Cancel Own Pending Order (PATCH /api/orders/:id/cancel)
export async function cancelCustomerOrder(req, res, next) {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid order ID format",
      });
    }

    const db = getDB();
    const order = await db
      .collection("orders")
      .findOne({ _id: new ObjectId(id) });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    // Strict Ownership Check
    if (order.customerId !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: You can only cancel your own orders",
      });
    }

    // Only pending orders can be cancelled by the customer
    if (order.status !== "pending") {
      return res.status(400).json({
        success: false,
        message: `Cannot cancel order because it is already "${order.status}"`,
      });
    }

    await db.collection("orders").updateOne(
      { _id: new ObjectId(id) },
      { $set: { status: "cancelled", updatedAt: new Date() } }
    );

    res.status(200).json({
      success: true,
      message: "Order cancelled successfully",
    });
  } catch (error) {
    next(error);
  }
}

// 4. VENDOR: View Incoming Store Orders (GET /api/orders/vendor-orders)
export async function getVendorOrders(req, res, next) {
  try {
    const db = getDB();
    const orders = await db
      .collection("orders")
      .find({ vendorId: req.user.id })
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json({
      success: true,
      data: orders,
    });
  } catch (error) {
    next(error);
  }
}

// 5. VENDOR: Update Order Fulfillment Status (PATCH /api/orders/:id/status)
export async function updateOrderStatus(req, res, next) {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid order ID format",
      });
    }

    if (!VENDOR_ALLOWED_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Status must be one of: ${VENDOR_ALLOWED_STATUSES.join(", ")}`,
      });
    }

    const db = getDB();
    const order = await db
      .collection("orders")
      .findOne({ _id: new ObjectId(id) });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    // Strict Vendor Ownership Check
    if (order.vendorId !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: You can only update orders for your own store",
      });
    }

    // Prevent modifying completed or cancelled orders
    if (order.status === "delivered" || order.status === "cancelled") {
      return res.status(400).json({
        success: false,
        message: `Order is already finalized as "${order.status}"`,
      });
    }

    await db.collection("orders").updateOne(
      { _id: new ObjectId(id) },
      { $set: { status, updatedAt: new Date() } }
    );

    res.status(200).json({
      success: true,
      message: `Order status updated to "${status}"`,
    });
  } catch (error) {
    next(error);
  }
}

// 6. ADMIN: View All Platform Orders (GET /api/orders/admin/all)
export async function getAllOrdersAdmin(req, res, next) {
  try {
    const db = getDB();
    const orders = await db
      .collection("orders")
      .find({})
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();

    res.status(200).json({
      success: true,
      data: orders,
    });
  } catch (error) {
    next(error);
  }
}