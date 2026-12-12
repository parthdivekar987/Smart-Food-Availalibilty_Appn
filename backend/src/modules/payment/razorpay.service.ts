/**
 * Razorpay online payments: UPI (GPay, PhonePe, Paytm, any UPI app / QR), net banking,
 * cards and wallets in one hosted checkout.
 *
 * Security model
 *  - The amount is always computed here from the order in the database, never sent by the browser.
 *  - Success is accepted only with a valid HMAC-SHA256 signature made with our secret key
 *    (checkout callback) or webhook secret (webhook), compared in constant time.
 *  - The payment is then re-fetched from Razorpay to confirm it belongs to our order, is for the
 *    right amount and is captured. Recording is idempotent, so the callback and webhook can both arrive.
 *  - Card / bank details never touch our servers (Razorpay is PCI-DSS compliant).
 */
import crypto from "crypto";
import { PaymentMethod, PaymentStatus } from "@prisma/client";
import prisma from "../../shared/config/prisma.client";
import { amountDue, billNotSentMessage, processSuccessPayment } from "./payment.service";

const API = "https://api.razorpay.com/v1";
const KEY_ID = () => process.env.RAZORPAY_KEY_ID || "";
const KEY_SECRET = () => process.env.RAZORPAY_KEY_SECRET || "";
const WEBHOOK_SECRET = () => process.env.RAZORPAY_WEBHOOK_SECRET || "";
// Razorpay settles Indian merchants in INR; amounts are in paise
const CURRENCY = "INR";
const toPaise = (rupees: number) => Math.round(rupees * 100);

export const isRazorpayConfigured = () => Boolean(KEY_ID() && KEY_SECRET());

class PaymentError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
export { PaymentError };

const razorpay = async <T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> => {
  const auth = Buffer.from(`${KEY_ID()}:${KEY_SECRET()}`).toString("base64");
  const res = await fetch(`${API}${path}`, {
    method: init.method || "GET",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = data?.error?.description || `Razorpay request failed (${res.status})`;
    throw new PaymentError(reason, res.status >= 500 ? 502 : 400);
  }
  return data as T;
};

/** Constant-time comparison of two hex HMAC digests */
const safeEqualHex = (a: string, b: string) => {
  const ab = Buffer.from(a || "", "utf8");
  const bb = Buffer.from(b || "", "utf8");
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
};

const hmac = (secret: string, payload: string | Buffer) => crypto.createHmac("sha256", secret).update(payload).digest("hex");

type RzpOrder = { id: string; amount: number; currency: string; status: string; notes?: Record<string, string> };
type RzpPayment = {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: "created" | "authorized" | "captured" | "refunded" | "failed";
  method?: string;
  notes?: Record<string, string>;
};

/**
 * Create (or reuse) a Razorpay order for a restaurant order.
 * Returns everything the browser needs to open Razorpay Checkout.
 */
export const createCheckout = async (orderId: string) => {
  if (!isRazorpayConfigured()) {
    throw new PaymentError("Online payments are not set up yet. Please pay your server at the table.", 503);
  }

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      tableSession: { include: { table: true, guests: { include: { guestContact: true }, orderBy: { joinedAt: "asc" }, take: 1 } } },
      payment: true,
    },
  });
  if (!order) throw new PaymentError("Order not found", 404);
  if (order.status === "CANCELLED") throw new PaymentError("This order was cancelled");
  if (order.payment?.status === PaymentStatus.PAID || order.status === "COMPLETED") {
    throw new PaymentError("This order has already been paid", 409);
  }

  if (!order.billSentAt) {
    throw new PaymentError(billNotSentMessage(order.billRequested), 409);
  }
  const due = amountDue(order.totalAmount);
  if (due < 1) throw new PaymentError("Nothing to pay on this order");
  const amount = toPaise(due);

  // Reuse an open Razorpay order for the same amount (guest closed the popup and tried again)
  let rzpOrder: RzpOrder | null = null;
  const existingId = order.payment?.gatewayOrderId;
  if (existingId) {
    const prev = await razorpay<RzpOrder>(`/orders/${existingId}`).catch(() => null);
    if (prev && prev.status !== "paid" && prev.amount === amount) rzpOrder = prev;
  }
  if (!rzpOrder) {
    rzpOrder = await razorpay<RzpOrder>("/orders", {
      method: "POST",
      body: {
        amount,
        currency: CURRENCY,
        receipt: `ord_${order.id.replace(/-/g, "").slice(0, 32)}`,
        notes: { orderId: order.id, table: order.tableSession?.table?.name || "" },
      },
    });
  }

  await prisma.payment.upsert({
    where: { orderId: order.id },
    create: {
      orderId: order.id,
      amount: order.totalAmount,
      method: PaymentMethod.RAZORPAY,
      status: PaymentStatus.PENDING,
      gatewayOrderId: rzpOrder.id,
    },
    update: { method: PaymentMethod.RAZORPAY, gatewayOrderId: rzpOrder.id, status: PaymentStatus.PENDING },
  });

  return {
    keyId: KEY_ID(),
    razorpayOrderId: rzpOrder.id,
    amount: rzpOrder.amount,
    currency: rzpOrder.currency,
    businessName: process.env.APP_NAME || "Tablely",
    description: `Bill for ${order.tableSession?.table?.name || "your table"}`,
    // Pre-fill from the guest's email check-in (they can still edit it in the checkout)
    prefill: {
      name: order.tableSession?.guests[0]?.guestContact.name || "",
      email: order.tableSession?.guests[0]?.guestContact.email || "",
    },
  };
};

/** Confirm a payment with Razorpay and record it (idempotent). */
const settle = async (razorpayOrderId: string, razorpayPaymentId: string) => {
  const payment = await prisma.payment.findUnique({ where: { gatewayOrderId: razorpayOrderId } });
  if (!payment) throw new PaymentError("Payment is not linked to an order", 404);
  if (payment.status === PaymentStatus.PAID) return { orderId: payment.orderId, alreadyPaid: true };

  let rzpPayment = await razorpay<RzpPayment>(`/payments/${razorpayPaymentId}`);
  if (rzpPayment.order_id !== razorpayOrderId) throw new PaymentError("Payment does not match this order");

  const rzpOrder = await razorpay<RzpOrder>(`/orders/${razorpayOrderId}`);
  if (rzpPayment.amount !== rzpOrder.amount || rzpPayment.currency !== rzpOrder.currency) {
    throw new PaymentError("Payment amount does not match the bill");
  }

  // Accounts without auto-capture leave payments "authorized": capture them now
  if (rzpPayment.status === "authorized") {
    rzpPayment = await razorpay<RzpPayment>(`/payments/${razorpayPaymentId}/capture`, {
      method: "POST",
      body: { amount: rzpPayment.amount, currency: rzpPayment.currency },
    });
  }
  if (rzpPayment.status !== "captured") {
    throw new PaymentError(`Payment not completed (status: ${rzpPayment.status})`, 409);
  }

  // Re-check right before writing in case the webhook won the race
  const fresh = await prisma.payment.findUnique({ where: { id: payment.id } });
  if (fresh?.status === PaymentStatus.PAID) return { orderId: payment.orderId, alreadyPaid: true };

  await prisma.payment.update({ where: { id: payment.id }, data: { gatewayPaymentId: rzpPayment.id } });
  await processSuccessPayment(payment.orderId, PaymentMethod.RAZORPAY);
  return { orderId: payment.orderId, alreadyPaid: false, method: rzpPayment.method };
};

/** Checkout success callback from the browser: verify the signature, then settle. */
export const verifyCheckout = async (input: {
  razorpay_order_id?: string;
  razorpay_payment_id?: string;
  razorpay_signature?: string;
}) => {
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = input;
  if (!orderId || !paymentId || !signature) throw new PaymentError("Missing payment details");
  if (!isRazorpayConfigured()) throw new PaymentError("Online payments are not set up", 503);

  const expected = hmac(KEY_SECRET(), `${orderId}|${paymentId}`);
  if (!safeEqualHex(expected, signature)) throw new PaymentError("Payment signature is invalid");

  return settle(orderId, paymentId);
};

/**
 * Webhook from Razorpay (payment.captured / order.paid). Makes payments record even if the guest
 * closes the browser right after paying. `rawBody` must be the exact bytes Razorpay sent.
 */
export const handleWebhook = async (rawBody: Buffer, signature: string | undefined) => {
  const secret = WEBHOOK_SECRET();
  if (!secret) throw new PaymentError("Webhook secret not configured", 503);
  if (!signature || !safeEqualHex(hmac(secret, rawBody), signature)) {
    throw new PaymentError("Invalid webhook signature");
  }

  const event = JSON.parse(rawBody.toString("utf8"));
  const entity = event?.payload?.payment?.entity as RzpPayment | undefined;
  if ((event?.event === "payment.captured" || event?.event === "order.paid") && entity?.order_id) {
    try {
      await settle(entity.order_id, entity.id);
    } catch (err: any) {
      // Orders created outside this app are not ours: acknowledge so Razorpay stops retrying
      if (err instanceof PaymentError && err.status === 404) return { ignored: true };
      throw err;
    }
  }
  return { received: true };
};
