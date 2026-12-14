import Stripe from "stripe";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
const VENDOR_PREMIUM_PRICE_CENTS = 1999; // $19.99 Vendor Premium Upgrade

// Shared Helper: Idempotently fulfills a completed Stripe Checkout Session
async function fulfillCheckoutSession(session) {
  if (session.payment_status !== "paid") return;

  const db = getDB();
  const metadata = session.metadata || {};

  if (metadata.paymentType === "order_payment" && ObjectId.isValid(metadata.orderId)) {
    await db.collection("orders").updateOne(
      { _id: new ObjectId(metadata.orderId), paymentStatus: { $ne: "paid" } },
      {
        $set: {
          paymentStatus: "paid",
          stripeSessionId: session.id,
          paidAt: new Date(),
          updatedAt: new Date(),
        },
      }
    );
  }

  if (metadata.paymentType === "vendor_premium" && ObjectId.isValid(metadata.vendorId)) {
    await db.collection("users").updateOne(
      { _id: new ObjectId(metadata.vendorId) },
      {
        $set: {
          subscriptionPlan: "premium",
          stripeSessionId: session.id,
          upgradedAt: new Date(),
          updatedAt: new Date(),
        },
      }
    );

    // Promote all existing pizzas from this vendor to Featured status
    await db.collection("menuItems").updateMany(
      { vendorId: metadata.vendorId },
      { $set: { isFeatured: true, updatedAt: new Date() } }
    );
  }
}

// 1. CUSTOMER: Create Stripe Checkout Session for a Pizza Order (POST /api/payments/create-order-checkout)
export async function createOrderCheckoutSession(req, res, next) {
  try {
    const { orderId } = req.body;

    if (!ObjectId.isValid(orderId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid order ID format",
      });
    }

    const db = getDB();
    const order = await db
      .collection("orders")
      .findOne({ _id: new ObjectId(orderId) });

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
        message: "Forbidden: You can only pay for your own orders",
      });
    }

    if (order.status === "cancelled") {
      return res.status(400).json({
        success: false,
        message: "Cannot pay for a cancelled order",
      });
    }

    if (order.paymentStatus === "paid") {
      return res.status(400).json({
        success: false,
        message: "This order has already been paid",
      });
    }

    const unitAmountCents = Math.round(Number(order.unitPrice) * 100);

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer_email: req.user.email,
      line_items: [
        {
          price_data: {
            currency: "usd",
            product_data: {
              name: `${order.pizzaName} (${order.sizeLabel})`,
              description: `Prepared by ${order.vendorName}`,
            },
            unit_amount: unitAmountCents,
          },
          quantity: Number(order.quantity),
        },
      ],
      metadata: {
        paymentType: "order_payment",
        orderId: order._id.toString(),
        customerId: req.user.id,
      },
      success_url: `${process.env.CLIENT_URL}/dashboard/payment-success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${process.env.CLIENT_URL}/dashboard/customer?payment=cancelled`,
    });

    res.status(200).json({
      success: true,
      url: session.url,
    });
  } catch (error) {
    next(error);
  }
}

// 2. VENDOR: Create Stripe Checkout Session for Premium Upgrade (POST /api/payments/create-vendor-subscription)
export async function createVendorSubscriptionSession(req, res, next) {
  try {
    if (req.user.subscriptionPlan === "premium") {
      return res.status(400).json({
        success: false,
        message: "Your store is already on the Vendor Premium plan",
      });
    }

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer_email: req.user.email,
      line_items: [
        {
          price_data: {
            currency: "usd",
            product_data: {
              name: "PizzaHub Vendor Premium Plan",
              description:
                "Unlimited pizza menu items + Featured priority placement on /menu",
            },
            unit_amount: VENDOR_PREMIUM_PRICE_CENTS,
          },
          quantity: 1,
        },
      ],
      metadata: {
        paymentType: "vendor_premium",
        vendorId: req.user.id,
      },
      success_url: `${process.env.CLIENT_URL}/dashboard/payment-success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${process.env.CLIENT_URL}/dashboard/vendor?payment=cancelled`,
    });

    res.status(200).json({
      success: true,
      url: session.url,
    });
  } catch (error) {
    next(error);
  }
}

// 3. AUTHENTICATED FALLBACK: Verify Session on Success Redirect (POST /api/payments/verify-session)
export async function verifyCheckoutSession(req, res, next) {
  try {
    const { sessionId } = req.body;

    if (!sessionId || typeof sessionId !== "string" || !sessionId.startsWith("cs_")) {
      return res.status(400).json({
        success: false,
        message: "Invalid Stripe session ID",
      });
    }

    const session = await stripe.checkout.sessions.retrieve(sessionId);

    // Ensure the session belongs to the logged-in user
    const meta = session.metadata || {};
    const belongsToUser =
      meta.customerId === req.user.id || meta.vendorId === req.user.id;

    if (!belongsToUser) {
      return res.status(403).json({
        success: false,
        message: "Forbidden: Session does not belong to current user",
      });
    }

    if (session.payment_status !== "paid") {
      return res.status(400).json({
        success: false,
        message: "Payment has not been completed yet",
      });
    }

    await fulfillCheckoutSession(session);

    res.status(200).json({
      success: true,
      paymentType: meta.paymentType || "payment",
      message: "Payment verified and applied successfully",
    });
  } catch (error) {
    next(error);
  }
}

// 4. STRIPE WEBHOOK: Cryptographically Verified Server-to-Server Event Handler
export async function handleStripeWebhook(req, res) {
  const signature = req.headers["stripe-signature"];

  if (!signature) {
    return res.status(400).send("Missing stripe-signature header");
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    console.error("Stripe Webhook Signature Error:", err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  try {
    if (event.type === "checkout.session.completed") {
      const session = event.data.object;
      await fulfillCheckoutSession(session);
    }

    res.status(200).json({ received: true });
  } catch (err) {
    console.error("Stripe Webhook Fulfillment Error:", err.message);
    res.status(500).json({ error: "Failed to process webhook event" });
  }
}