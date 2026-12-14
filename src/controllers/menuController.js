import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

const FREE_PLAN_MAX_PIZZAS = 6;

// Helper 1: Escape regex special characters to prevent ReDoS attacks
function escapeRegex(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Helper 2: Validate and sanitize crust size options
function sanitizeSizes(sizes, fallbackPrice) {
  if (!Array.isArray(sizes) || sizes.length === 0) {
    return [{ label: 'Medium (12")', price: fallbackPrice }];
  }

  const cleaned = sizes
    .map((s) => ({
      label: String(s?.label || "").trim().slice(0, 40),
      price: Number(Number(s?.price || 0).toFixed(2)),
    }))
    .filter((s) => s.label && Number.isFinite(s.price) && s.price > 0)
    .slice(0, 5);

  return cleaned.length > 0
    ? cleaned
    : [{ label: 'Medium (12")', price: fallbackPrice }];
}

// 1. PUBLIC: Browse Menu with Search, Filters, Sorting & Pagination (GET /api/menu)
export async function getAllMenuItems(req, res, next) {
  try {
    const db = getDB();
    const {
      search = "",
      category = "",
      maxPrice = "",
      featured = "",
      sort = "newest",
      page = "1",
      limit = "9",
    } = req.query;

    const filter = { isAvailable: { $ne: false } };

    // Keyword search across pizza name, description, vendorName, and ingredients
    const cleanSearch = String(search).trim();
    if (cleanSearch) {
      const safePattern = new RegExp(escapeRegex(cleanSearch), "i");
      filter.$or = [
        { name: safePattern },
        { description: safePattern },
        { vendorName: safePattern },
        { ingredients: safePattern },
      ];
    }

    // Category filter
    const cleanCategory = String(category).trim();
    if (cleanCategory && cleanCategory.toLowerCase() !== "all") {
      filter.category = cleanCategory;
    }

    // Maximum starting price filter
    const parsedMaxPrice = Number(maxPrice);
    if (maxPrice !== "" && Number.isFinite(parsedMaxPrice) && parsedMaxPrice > 0) {
      filter.price = { $lte: parsedMaxPrice };
    }

    // Featured-only filter (used by Homepage FeaturedPizzas)
    if (featured === "true") {
      filter.isFeatured = true;
    }

    // Sort order (Premium/Featured items always stay prioritized on default sort)
    let sortOption = { isFeatured: -1, createdAt: -1 };
    if (sort === "price_asc") {
      sortOption = { price: 1 };
    } else if (sort === "price_desc") {
      sortOption = { price: -1 };
    } else if (sort === "rating") {
      sortOption = { isFeatured: -1, rating: -1, createdAt: -1 };
    }

    // Safe pagination bounds
    const currentPage = Math.max(1, parseInt(page, 10) || 1);
    const perPage = Math.min(50, Math.max(1, parseInt(limit, 10) || 9));
    const skip = (currentPage - 1) * perPage;

    const [totalItems, items] = await Promise.all([
      db.collection("menuItems").countDocuments(filter),
      db
        .collection("menuItems")
        .find(filter)
        .sort(sortOption)
        .skip(skip)
        .limit(perPage)
        .toArray(),
    ]);

    const totalPages = Math.max(1, Math.ceil(totalItems / perPage));

    res.status(200).json({
      success: true,
      data: items,
      pagination: {
        totalItems,
        totalPages,
        currentPage,
        limit: perPage,
      },
    });
  } catch (error) {
    next(error);
  }
}

// 2. PUBLIC: Get Single Pizza Details by ID (GET /api/menu/:id)
export async function getMenuItemById(req, res, next) {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid pizza ID format",
      });
    }

    const db = getDB();
    const item = await db
      .collection("menuItems")
      .findOne({ _id: new ObjectId(id) });

    if (!item) {
      return res.status(404).json({
        success: false,
        message: "Pizza not found",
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

// 3. VENDOR: Get All Pizzas Owned by Logged-In Vendor (GET /api/menu/vendor/my-items)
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

// 4. VENDOR: Publish a New Pizza (POST /api/menu)
export async function createMenuItem(req, res, next) {
  try {
    const db = getDB();
    const isPremiumVendor = req.user.subscriptionPlan === "premium";

    // Enforce Free Plan limit (up to 6 pizzas)
    if (!isPremiumVendor) {
      const existingCount = await db
        .collection("menuItems")
        .countDocuments({ vendorId: req.user.id });

      if (existingCount >= FREE_PLAN_MAX_PIZZAS) {
        return res.status(403).json({
          success: false,
          message: `Free plan allows up to ${FREE_PLAN_MAX_PIZZAS} pizzas. Upgrade to Vendor Premium for unlimited menu items.`,
        });
      }
    }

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
    if (cleanName.length < 2 || cleanName.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Pizza name must be between 2 and 100 characters",
      });
    }

    const cleanDesc = String(description || "").trim();
    if (cleanDesc.length < 10 || cleanDesc.length > 600) {
      return res.status(400).json({
        success: false,
        message: "Description must be between 10 and 600 characters",
      });
    }

    const cleanCategory = String(category || "Classic").trim();
    const parsedPrice = Number(price);
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0 || parsedPrice > 500) {
      return res.status(400).json({
        success: false,
        message: "Starting price must be a valid number between $0.01 and $500",
      });
    }
    const basePrice = Number(parsedPrice.toFixed(2));

    const cleanImage = String(image || "").trim();
    if (cleanImage && !cleanImage.startsWith("https://")) {
      return res.status(400).json({
        success: false,
        message: "Image URL must start with https://",
      });
    }

    const cleanIngredients = Array.isArray(ingredients)
      ? ingredients
          .map((ing) => String(ing).trim())
          .filter(Boolean)
          .slice(0, 20)
      : [];

    const cleanSizes = sanitizeSizes(sizes, basePrice);

    const newPizza = {
      vendorId: req.user.id,
      vendorName: req.user.businessName || req.user.name || "Local Pizzeria",
      name: cleanName,
      description: cleanDesc,
      category: cleanCategory,
      price: basePrice,
      sizes: cleanSizes,
      ingredients: cleanIngredients,
      prepTime: String(prepTime || "20 mins").trim().slice(0, 30) || "20 mins",
      image: cleanImage,
      isAvailable: true,
      isFeatured: isPremiumVendor,
      rating: "4.9",
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const result = await db.collection("menuItems").insertOne(newPizza);

    res.status(201).json({
      success: true,
      message: "Pizza published to your store menu!",
      data: {
        _id: result.insertedId,
        ...newPizza,
      },
    });
  } catch (error) {
    next(error);
  }
}

// 5. VENDOR / ADMIN: Update Pizza Details or Availability (PATCH /api/menu/:id)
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
        message: "Pizza item not found",
      });
    }

    // Strict Ownership Check (Vendor owns item OR user is Admin)
    const isOwner = existingItem.vendorId === req.user.id;
    const isAdmin = req.user.role === "admin";
    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: You can only edit your own store's pizzas",
      });
    }

    const updates = { updatedAt: new Date() };
    const {
      name,
      description,
      category,
      price,
      prepTime,
      image,
      ingredients,
      sizes,
      isAvailable,
    } = req.body;

    if (typeof isAvailable === "boolean") {
      updates.isAvailable = isAvailable;
    }

    if (name !== undefined) {
      const cleanName = String(name).trim();
      if (cleanName.length < 2 || cleanName.length > 100) {
        return res.status(400).json({
          success: false,
          message: "Pizza name must be between 2 and 100 characters",
        });
      }
      updates.name = cleanName;
    }

    if (description !== undefined) {
      const cleanDesc = String(description).trim();
      if (cleanDesc.length < 10 || cleanDesc.length > 600) {
        return res.status(400).json({
          success: false,
          message: "Description must be between 10 and 600 characters",
        });
      }
      updates.description = cleanDesc;
    }

    if (category !== undefined) {
      updates.category = String(category).trim();
    }

    if (price !== undefined) {
      const parsedPrice = Number(price);
      if (!Number.isFinite(parsedPrice) || parsedPrice <= 0 || parsedPrice > 500) {
        return res.status(400).json({
          success: false,
          message: "Price must be a valid number between $0.01 and $500",
        });
      }
      updates.price = Number(parsedPrice.toFixed(2));
    }

    if (prepTime !== undefined) {
      updates.prepTime = String(prepTime).trim().slice(0, 30) || "20 mins";
    }

    if (image !== undefined) {
      const cleanImage = String(image).trim();
      if (cleanImage && !cleanImage.startsWith("https://")) {
        return res.status(400).json({
          success: false,
          message: "Image URL must start with https://",
        });
      }
      updates.image = cleanImage;
    }

    if (Array.isArray(ingredients)) {
      updates.ingredients = ingredients
        .map((ing) => String(ing).trim())
        .filter(Boolean)
        .slice(0, 20);
    }

    if (Array.isArray(sizes) && sizes.length > 0) {
      updates.sizes = sanitizeSizes(sizes, updates.price || existingItem.price);
    }

    await db
      .collection("menuItems")
      .updateOne({ _id: new ObjectId(id) }, { $set: updates });

    res.status(200).json({
      success: true,
      message: "Pizza updated successfully",
    });
  } catch (error) {
    next(error);
  }
}

// 6. VENDOR / ADMIN: Delete a Pizza (DELETE /api/menu/:id)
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
        message: "Pizza item not found",
      });
    }

    // Strict Ownership Check (Vendor owns item OR user is Admin)
    const isOwner = existingItem.vendorId === req.user.id;
    const isAdmin = req.user.role === "admin";
    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: You can only delete your own store's pizzas",
      });
    }

    await db.collection("menuItems").deleteOne({ _id: new ObjectId(id) });

    res.status(200).json({
      success: true,
      message: "Pizza removed from menu",
    });
  } catch (error) {
    next(error);
  }
}