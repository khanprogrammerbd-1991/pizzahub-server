import { getDB } from "../config/db.js";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// PUBLIC: Submit a Contact / Support Inquiry (POST /api/contact)
export async function submitContactMessage(req, res, next) {
  try {
    const { name, email, subject, message } = req.body;

    const cleanName = String(name || "").trim();
    const cleanEmail = String(email || "").trim().toLowerCase();
    const cleanSubject = String(subject || "General Inquiry").trim();
    const cleanMessage = String(message || "").trim();

    if (cleanName.length < 2 || cleanName.length > 80) {
      return res.status(400).json({
        success: false,
        message: "Name must be between 2 and 80 characters.",
      });
    }

    if (!EMAIL_REGEX.test(cleanEmail) || cleanEmail.length > 120) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid email address.",
      });
    }

    if (cleanSubject.length < 3 || cleanSubject.length > 120) {
      return res.status(400).json({
        success: false,
        message: "Subject must be between 3 and 120 characters.",
      });
    }

    if (cleanMessage.length < 10 || cleanMessage.length > 1500) {
      return res.status(400).json({
        success: false,
        message: "Message must be between 10 and 1,500 characters.",
      });
    }

    const db = getDB();
    const newInquiry = {
      name: cleanName,
      email: cleanEmail,
      subject: cleanSubject,
      message: cleanMessage,
      status: "unread",
      createdAt: new Date(),
    };

    await db.collection("contactMessages").insertOne(newInquiry);

    res.status(201).json({
      success: true,
      message: "Message received! Our PizzaHub support team will reply soon.",
    });
  } catch (error) {
    next(error);
  }
}