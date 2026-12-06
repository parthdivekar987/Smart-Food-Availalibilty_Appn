import axiosClient from './axiosClient';

export type StaffPaymentMethod = 'CASH' | 'CARD' | 'MOMO' | 'VNPAY' | 'ZALOPAY';

export type RazorpayCheckout = {
  keyId: string;
  razorpayOrderId: string;
  amount: number;
  currency: string;
  businessName: string;
  description: string;
  prefill: { name?: string; email?: string };
};

export const paymentApi = {
  /** Which online payment options are switched on server-side */
  getConfig: () => axiosClient.get('/payment/config') as unknown as Promise<{ razorpay: boolean; stripe: boolean; demo?: boolean }>,

  /** Demo checkout (server DEMO_PAYMENTS=true): marks the bill paid, no money moves */
  payDemo: (data: { orderId: string; method: 'UPI' | 'CARD' | 'NETBANKING'; upiId?: string }) =>
    axiosClient.post('/payment/demo/pay', data) as unknown as Promise<{ message: string; orderId: string }>,

  /** Razorpay: create the gateway order (amount is computed by the server from the bill) */
  createRazorpayOrder: (orderId: string) =>
    axiosClient.post('/payment/razorpay/order', { orderId }) as unknown as Promise<RazorpayCheckout>,

  /** Razorpay: send the signed checkout result to the server for verification */
  verifyRazorpayPayment: (data: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) =>
    axiosClient.post('/payment/razorpay/verify', data) as unknown as Promise<{ message: string; orderId: string }>,

  /** Create a Stripe PaymentIntent for an order; returns { clientSecret, paymentId } */
  createStripeIntent: (orderId: string) =>
    axiosClient.post('/payment/create-intent', { orderId }) as unknown as Promise<{ clientSecret: string; paymentId: string }>,

  /** Ask the backend to verify a succeeded PaymentIntent with Stripe and record it */
  verifyStripePayment: (paymentIntentId: string) =>
    axiosClient.post('/payment/stripe/verify', { paymentIntentId }),

  /** Staff records a payment taken at the table (cash, card terminal, wallet). Closes the session. */
  confirmPayment: (data: {
    orderId: string;
    paymentMethod: StaffPaymentMethod;
    discountAmount?: number;
    discountType?: 'PERCENTAGE' | 'FIXED' | null;
    finalAmount?: number;
  }) => axiosClient.post('/payment/confirm-cash', data),
};
