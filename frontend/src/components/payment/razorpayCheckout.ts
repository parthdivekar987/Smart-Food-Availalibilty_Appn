/**
 * Razorpay Checkout (UPI apps / UPI QR, net banking, cards, wallets).
 * The hosted checkout collects the payment details, so they never touch our servers;
 * our backend verifies the signed result and the payment with Razorpay before marking the bill paid.
 */
import { paymentApi } from '../../api/paymentApi';
import { BRAND_LOGO_SRC } from '../brand/BrandLogo';

const SCRIPT_SRC = 'https://checkout.razorpay.com/v1/checkout.js';
let scriptPromise: Promise<void> | null = null;

const loadScript = () => {
  if ((window as any).Razorpay) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise<void>((resolve, reject) => {
      const el = document.createElement('script');
      el.src = SCRIPT_SRC;
      el.async = true;
      el.onload = () => resolve();
      el.onerror = () => {
        scriptPromise = null;
        reject(new Error('Could not load the payment window. Check your internet connection and try again.'));
      };
      document.body.appendChild(el);
    });
  }
  return scriptPromise;
};

export type RazorpayOutcome = { status: 'paid'; orderId: string } | { status: 'dismissed' };

/**
 * Opens Razorpay Checkout for a restaurant order. Resolves when the payment is verified
 * server-side ('paid') or the guest closes the window ('dismissed'); rejects on failure.
 */
export async function payWithRazorpay(orderId: string): Promise<RazorpayOutcome> {
  const [checkout] = await Promise.all([paymentApi.createRazorpayOrder(orderId), loadScript()]);

  return new Promise<RazorpayOutcome>((resolve, reject) => {
    let settled = false;
    const rzp = new (window as any).Razorpay({
      key: checkout.keyId,
      order_id: checkout.razorpayOrderId,
      amount: checkout.amount,
      currency: checkout.currency,
      name: checkout.businessName,
      description: checkout.description,
      image: new URL(BRAND_LOGO_SRC, window.location.origin).href,
      prefill: checkout.prefill,
      theme: { color: '#f97316' },
      // UPI first: it is what most diners in India pay with
      config: {
        display: {
          preferences: { show_default_blocks: true },
          sequence: ['block.upi'],
          blocks: { upi: { name: 'Pay with UPI', instruments: [{ method: 'upi' }] } },
        },
      },
      retry: { enabled: true, max_count: 3 },
      handler: async (response: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => {
        settled = true;
        try {
          const result = await paymentApi.verifyRazorpayPayment(response);
          resolve({ status: 'paid', orderId: result.orderId });
        } catch (err) {
          reject(err);
        }
      },
      modal: {
        confirm_close: true,
        ondismiss: () => {
          if (!settled) resolve({ status: 'dismissed' });
        },
      },
    });
    rzp.on('payment.failed', () => {
      // Razorpay shows the reason and lets the guest retry inside the same window
    });
    rzp.open();
  });
}
