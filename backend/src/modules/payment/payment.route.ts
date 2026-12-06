import { Router } from 'express';
import * as paymentController from './payment.controller';
import { authMiddleware, roleGuard } from '../auth/auth.middleware';
import { Role } from '@prisma/client';

const router = Router();

// Stripe
router.post('/create-intent', paymentController.createPaymentIntent);
router.post('/stripe/verify', paymentController.verifyStripePayment);

// Cash/Manual confirmation
router.post('/confirm-cash', authMiddleware, roleGuard([Role.ADMIN, Role.WAITER, Role.SUPER_ADMIN]), paymentController.confirmCashPayment);

// Razorpay: UPI, net banking, cards, wallets (webhook is mounted in app.ts with a raw body)
router.get('/config', paymentController.getPaymentConfig);
router.post('/razorpay/order', paymentController.createRazorpayOrder);
router.post('/razorpay/verify', paymentController.verifyRazorpayPayment);

// Demo checkout while the app is in development (only when DEMO_PAYMENTS=true)
router.post('/demo/pay', paymentController.payDemo);

// MoMo
router.post('/momo/create', paymentController.createMoMoPayment);
router.post('/momo/ipn', paymentController.momoIPN);
router.get('/momo/status/:orderId', paymentController.checkMoMoStatus);

export default router;