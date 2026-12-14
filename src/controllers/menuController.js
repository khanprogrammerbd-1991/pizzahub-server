// VENDOR / ADMIN: Update Pizza Details or Availability (PATCH /api/menu/:id)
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
      const cleanSizes = sizes
        .map((s) => ({
          label: String(s?.label || "").trim().slice(0, 40),
          price: Number(Number(s?.price || 0).toFixed(2)),
        }))
        .filter((s) => s.label && Number.isFinite(s.price) && s.price > 0)
        .slice(0, 5);

      if (cleanSizes.length > 0) {
        updates.sizes = cleanSizes;
      }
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