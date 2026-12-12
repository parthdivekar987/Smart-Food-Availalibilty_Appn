/**
 * Demo payments: a simulated online checkout (UPI / card / net banking) for development
 * and demos, before a real gateway (Razorpay) is connected. No money moves.
 *
 * Only active when DEMO_PAYMENTS=true. Turn it OFF in production, otherwise anyone could
 * mark a bill as paid without paying.
 */
import { PaymentMethod, PaymentStatus } from "@prisma/client";
import prisma from "../../shared/config/prisma.client";
import { amountDue, billNotSentMessage, processSuccessPayment } from "./payment.service";
import { PaymentError } from "./razorpay.service";

export const isDemoPaymentsEnabled = () => process.env.DEMO_PAYMENTS === "true";

type DemoMethod = "UPI" | "CARD" | "NETBANKING";
const METHODS: DemoMethod[] = ["UPI", "CARD", "NETBANKING"];

export const payDemo = async (input: { orderId?: string; method?: string; upiId?: string; outcome?: string }) => {
  if (!isDemoPaymentsEnabled()) throw new PaymentError("Demo payments are turned off", 403);
  const { orderId } = input;
  const method = String(input.method || "").toUpperCase() as DemoMethod;
  if (!orderId) throw new PaymentError("orderId is required");
  if (!METHODS.includes(method)) throw new PaymentError("Choose UPI, card or net banking");

  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { payment: true } });
  if (!order) throw new PaymentError("Order not found", 404);
  if (order.status === "CANCELLED") throw new PaymentError("This order was cancelled");
  if (order.payment?.status === PaymentStatus.PAID || order.status === "COMPLETED") {
    throw new PaymentError("This order has already been paid", 409);
  }

  // Let testers try the failure path: a UPI ID starting with "fail" or an explicit outcome
  if (!order.billSentAt) {
    throw new PaymentError(billNotSentMessage(order.billRequested), 409);
  }

  const wantsFailure = input.outcome === "failure" || (method === "UPI" && /^fail/i.test(String(input.upiId || "")));
  if (wantsFailure) throw new PaymentError("Payment declined by the bank (demo). Try again with another method.", 402);

  const amount = amountDue(order.totalAmount);
  await processSuccessPayment(order.id, PaymentMethod.DEMO);
  await prisma.payment.update({
    where: { orderId: order.id },
    data: { gatewayPaymentId: `demo_${method.toLowerCase()}_${Date.now().toString(36)}` },
  });
  return { orderId: order.id, amount, method };
};
