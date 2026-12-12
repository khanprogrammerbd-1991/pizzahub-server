import { createRemoteJWKSet, jwtVerify } from "jose";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

const JWKS_URL = new URL(`${process.env.BETTER_AUTH_URL}/api/auth/jwks`);
const JWKS = createRemoteJWKSet(JWKS_URL);

export async function verifyJWT(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized: Missing or malformed Bearer token",
      });
    }

    const token = authHeader.split(" ")[1];

    // 1. Cryptographically verify signature & expiration against Better Auth JWKS
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: process.env.BETTER_AUTH_URL,
      audience: process.env.BETTER_AUTH_URL,
    });

    // 2. Fetch live user state from MongoDB (catches newly blocked users & fresh subscription plans)
    const db = getDB();
    const query = ObjectId.isValid(payload.id)
      ? { _id: new ObjectId(payload.id) }
      : { email: payload.email };

    const liveUser = await db.collection("users").findOne(query);

    if (!liveUser) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized: User account no longer exists",
      });
    }

    if (liveUser.isBlocked) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: Your account has been blocked by an administrator",
      });
    }

    // 3. Attach trusted server-verified identity onto req.user
    req.user = {
      id: liveUser._id.toString(),
      name: liveUser.name,
      email: liveUser.email,
      role: liveUser.role || "customer",
      isBlocked: Boolean(liveUser.isBlocked),
      businessName: liveUser.businessName || "",
      subscriptionPlan: liveUser.subscriptionPlan || "free",
    };

    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Unauthorized: Invalid or expired token",
    });
  }
}
export function verifyRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized: Authentication required",
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `Forbidden: Access restricted to ${allowedRoles.join(" or ")}`,
      });
    }

    next();
  };
}