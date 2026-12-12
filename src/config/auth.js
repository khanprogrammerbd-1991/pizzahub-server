import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { jwt } from "better-auth/plugins";
import { APIError } from "better-auth/api";
import { connectDB, getClient } from "./db.js";

const db = await connectDB();
const client = getClient();

export const auth = betterAuth({
  database: mongodbAdapter(db, { client }),
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL,
  trustedOrigins: [process.env.CLIENT_URL, "http://localhost:3000"].filter(Boolean),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 6,
  },
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    },
  },
  user: {
    modelName: "users",
    additionalFields: {
      role: { type: "string", required: false, defaultValue: "customer", input: true, returned: true },
      isBlocked: { type: "boolean", required: false, defaultValue: false, input: false, returned: true },
      businessName: { type: "string", required: false, defaultValue: "", input: true, returned: true },
      subscriptionPlan: { type: "string", required: false, defaultValue: "free", input: false, returned: true },
      subscriptionExpiresAt: { type: "date", required: false, defaultValue: null, input: false, returned: true },
    },
  },
  plugins: [
    jwt({
      jwt: {
        definePayload: ({ user }) => ({
          id: user.id,
          email: user.email,
          role: user.role,
          isBlocked: user.isBlocked,
        }),
      },
    }),
  ],
  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          // Security: Only allow "customer" or "vendor" during public registration
          const safeRole = user.role === "vendor" ? "vendor" : "customer";
          return {
            data: {
              ...user,
              role: safeRole,
              isBlocked: false,
              subscriptionPlan: "free",
              subscriptionExpiresAt: null,
              businessName: safeRole === "vendor" ? user.businessName || "" : "",
            },
          };
        },
      },
    },
    session: {
      create: {
        before: async (session) => {
          const existingUser = await db.collection("users").findOne({ id: session.userId });
          if (existingUser?.isBlocked) {
            throw new APIError("FORBIDDEN", {
              message: "Your account has been blocked by an administrator.",
            });
          }
          return { data: session };
        },
      },
    },
  },
});