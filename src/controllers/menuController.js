import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

const ALLOWED_CATEGORIES = [
  "Vegetarian",
  "Meat Lovers",
  "Specialty",
  "Seafood",
  "Vegan",
  "Classic",
];

// Escapes special regex characters to prevent ReDoS / regex injection attacks
function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Sanitizes optional pizza size options sent by a vendor
function sanitizeSizes(sizes, fallbackPrice) {
  if (!Array.isArray(sizes) || sizes.length === 0) {
    return [{ label: 'Medium (12")', price: fallbackPrice }];
  }

  const cleaned = sizes
    .slice(0, 5)
    .map((s) => ({
      label: String(s?.label || "").trim().slice(0, 40),
      price: Number(s?.price),
    }))
    .filter((s) => s.label && Number.isFinite(s.price) && s.price > 0);

  return cleaned.length > 0
    ? cleaned
    : [{ label: 'Medium (12")', price: fallbackPrice }];
}

// 1. PUBLIC: Browse & Filter Available Pizzas (GET /api/menu)
export async function getAllMenuItems(req, res, next) {
  try {
    const db = getDB();
    const {
      search = "",
      category = "",
      maxPrice = "",
      sort = "featured",
      page = "1",
      limit = "12",
    } = req.query;

    const filter = { isAvailable: true };

    // Safe text search across pizza name, description, or restaurant name
    const cleanSearch = String(search).trim().slice(0, 80);
    if (cleanSearch) {
      const safePattern = escapeRegex(cleanSearch);
      filter.$or = [
        { name: { $regex: safePattern, $options: "i" } },
        { description: { $regex: safePattern, $options: "i" } },
        { vendorName: { $regex: safePattern, $options: "i" } },
      ];
    }

    // Category filter (whitelisted)
    if (category && category !== "All" && ALLOWED_CATEGORIES.includes(category)) {
      filter.category = category;
    }

    // Max price filter
    const parsedMaxPrice = Number(maxPrice);
    if (maxPrice !== "" && Number.isFinite(parsedMaxPrice) && parsedMaxPrice > 0) {
      filter.price = { $lte: parsedMaxPrice };
    }

    // Sort whitelist (Premium vendor items surface first by default)
    let sortStage = { isFeatured: -1, createdAt: -1 };
    if (sort === "price_asc") sortStage = { price: 1 };
    if (sort === "price_desc") sortStage = { price: -1 };
    if (sort === "newest") sortStage = { createdAt: -1 };

    // Safe bounded pagination
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 12, 1), 50);
    const skip = (pageNum - 1) * limitNum;

    const [items, total] = await Promise.all([
      db
        .collection("menuItems")
        .find(filter)
        .sort(sortStage)
        .skip(skip)
        .limit(limitNum)
        .toArray(),
      db.collection("menuItems").countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      data: items,
      pagination: {
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(total / limitNum),
      },
    });
  } catch (error) {
    next(error);
  }
}

// 2. PUBLIC: Single Pizza Details (GET /api/menu/:id)
export async function getMenuItemById(req, res, next) {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid menu item ID format",
      });
    }

    const db = getDB();
    const item = await db
      .collection("menuItems")
      .findOne({ _id: new ObjectId(id) });

    if (!item) {
      return res.status(404).json({
        success: false,
        message: "Pizza menu item not found",
      });
    }

    res.status(200).json({
      success: true,
      data: item,
    });
  } catch (error) {
    next(error);
  }
}

// 3. VENDOR: Fetch Own Menu Items (GET /api/menu/vendor/my-items)
export async function getVendorMenuItems(req, res, next) {
  try {
    const db = getDB();
    const items = await db
      .collection("menuItems")
      .find({ vendorId: req.user.id })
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

// 4. VENDOR: Create New Pizza Item (POST /api/menu)
export async function createMenuItem(req, res, next) {
  try {
    const {
      name,
      description,
      category,
      price,
      prepTime,
      image,
      ingredients,
      sizes,
    } = req.body;

    const cleanName = String(name || "").trim();
    const cleanDescription = String(description || "").trim();
    const numericPrice = Number(price);

    if (!cleanName || cleanName.length < 2 || cleanName.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Pizza name must be between 2 and 100 characters",
      });
    }

    if (!cleanDescription || cleanDescription.length < 10 || cleanDescription.length > 600) {
      return res.status(400).json({
        success: false,
        message: "Description must be between 10 and 600 characters",
      });
    }

    if (!ALLOWED_CATEGORIES.includes(category)) {
      return res.status(400).json({
        success: false,
        message: `Category must be one of: ${ALLOWED_CATEGORIES.join(", ")}`,
      });
    }

    if (!Number.isFinite(numericPrice) || numericPrice <= 0 || numericPrice > 500) {
      return res.status(400).json({
        success: false,
        message: "Price must be a valid amount between $0.01 and $500",
      });
    }

    const cleanImage = String(image || "").trim();
    if (cleanImage && !cleanImage.startsWith("https://")) {
      return res.status(400).json({
        success: false,
        message: "Image URL must start with https://",
      });
    }

    const cleanIngredients = Array.isArray(ingredients)
      ? ingredients
          .slice(0, 15)
          .map((item) => String(item).trim().slice(0, 40))
          .filter(Boolean)
      : [];

    const db = getDB();

    // Free plan vendors can publish up to 6 menu items; Premium plan gets unlimited + Featured badge
    if (req.user.subscriptionPlan !== "premium") {
      const existingCount = await db
        .collection("menuItems")
        .countDocuments({ vendorId: req.user.id });

      if (existingCount >= 6) {
        return res.status(403).json({
          success: false,
          message:
            "Free plan limit reached (6 items). Upgrade to Vendor Premium for unlimited items.",
        });
      }
    }

    const newMenuItem = {
      vendorId: req.user.id,
      vendorName: req.user.businessName || req.user.name,
      name: cleanName,
      description: cleanDescription,
      category,
      price: Number(numericPrice.toFixed(2)),
      sizes: sanitizeSizes(sizes, Number(numericPrice.toFixed(2))),
      ingredients: cleanIngredients,
      prepTime: String(prepTime || "20 mins").trim().slice(0, 30),
      image: cleanImage,
      isAvailable: true,
      isFeatured: req.user.subscriptionPlan === "premium",
      rating: 4.9,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const result = await db.collection("menuItems").insertOne(newMenuItem);

    res.status(201).json({
      success: true,
      message: "Pizza added to your menu successfully",
      data: { _id: result.insertedId, ...newMenuItem },
    });
  } catch (error) {
    next(error);
  }
}

// 5. VENDOR: Update Own Pizza Item (PATCH /api/menu/:id)
export async function updateMenuItem(req, res, next) {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid menu item ID format",
      });
    }

    const db = getDB();
    const existingItem = await db
      .collection("menuItems")
      .findOne({ _id: new ObjectId(id) });

    if (!existingItem) {
      return res.status(404).json({
        success: false,
        message: "Menu item not found",
      });
    }

    // Strict Ownership Check
    if (existingItem.vendorId !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: You can only edit your own menu items",
      });
    }

    const updates = { updatedAt: new Date() };

    if (req.body.name !== undefined) {
      const cleanName = String(req.body.name).trim();
      if (cleanName.length < 2 || cleanName.length > 100) {
        return res.status(400).json({
          success: false,
          message: "Pizza name must be between 2 and 100 characters",
        });
      }
      updates.name = cleanName;
    }

    if (req.body.description !== undefined) {
      const cleanDesc = String(req.body.description).trim();
      if (cleanDesc.length < 10 || cleanDesc.length > 600) {
        return res.status(400).json({
          success: false,
          message: "Description must be between 10 and 600 characters",
        });
      }
      updates.description = cleanDesc;
    }

    if (req.body.category !== undefined) {
      if (!ALLOWED_CATEGORIES.includes(req.body.category)) {
        return res.status(400).json({
          success: false,
          message: "Invalid pizza category",
        });
      }
      updates.category = req.body.category;
    }

    if (req.body.price !== undefined) {
      const numPrice = Number(req.body.price);
      if (!Number.isFinite(numPrice) || numPrice <= 0 || numPrice > 500) {
        return res.status(400).json({
          success: false,
          message: "Price must be between $0.01 and $500",
        });
      }
      updates.price = Number(numPrice.toFixed(2));
    }

    if (req.body.isAvailable !== undefined) {
      updates.isAvailable = Boolean(req.body.isAvailable);
    }

    if (req.body.image !== undefined) {
      const cleanImg = String(req.body.image).trim();
      if (cleanImg && !cleanImg.startsWith("https://")) {
        return res.status(400).json({
          success: false,
          message: "Image URL must start with https://",
        });
      }
      updates.image = cleanImg;
    }

    await db
      .collection("menuItems")
      .updateOne({ _id: new ObjectId(id) }, { $set: updates });

    res.status(200).json({
      success: true,
      message: "Menu item updated successfully",
    });
  } catch (error) {
    next(error);
  }
}

// 6. VENDOR (Owner) or ADMIN: Delete Pizza Item (DELETE /api/menu/:id)
export async function deleteMenuItem(req, res, next) {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid menu item ID format",
      });
    }

    const db = getDB();
    const existingItem = await db
      .collection("menuItems")
      .findOne({ _id: new ObjectId(id) });

    if (!existingItem) {
      return res.status(404).json({
        success: false,
        message: "Menu item not found",
      });
    }

    const isOwner = existingItem.vendorId === req.user.id;
    const isAdmin = req.user.role === "admin";

    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: You are not authorized to delete this item",
      });
    }

    await db.collection("menuItems").deleteOne({ _id: new ObjectId(id) });

    res.status(200).json({
      success: true,
      message: "Menu item deleted successfully",
    });
  } catch (error) {
    next(error);
  }
}