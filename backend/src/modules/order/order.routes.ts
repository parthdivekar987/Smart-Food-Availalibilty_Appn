import { Router } from "express";
import * as OrderController from "./order.controller";
import { authMiddleware, roleGuard } from "../auth/auth.middleware";
import { Role } from "@prisma/client";

const router = Router();

// ==================== ORDER ROUTES ====================

// Guest: Create new order
router.post("/", OrderController.createOrder);

// Guest/Staff: Get order by session
router.get("/session/:sessionId", OrderController.getOrderBySession);


// ==================== STAFF/ADMIN ONLY ====================
router.use(authMiddleware);

// Get All Orders (Filtered) - Manager/Waiter/Kitchen
router.get(
    "/",
    roleGuard([Role.ADMIN, Role.SUPER_ADMIN, Role.WAITER, Role.KITCHEN]),
    OrderController.getOrders
);

// Update Status - Manager/Waiter/Kitchen
router.patch(
    "/:id/status",
    roleGuard([Role.ADMIN, Role.SUPER_ADMIN, Role.WAITER, Role.KITCHEN]),
    OrderController.updateOrderStatus
);

// Update Estimated Preparation Time - Manager/Waiter/Kitchen
router.patch(
    "/:id/estimate",
    roleGuard([Role.ADMIN, Role.SUPER_ADMIN, Role.WAITER, Role.KITCHEN]),
    OrderController.updateOrderEstimate
);

// Update Order Items Status - Waiter
router.patch(
    "/:id/items",
    roleGuard([Role.WAITER, Role.ADMIN, Role.SUPER_ADMIN]),
    OrderController.updateOrderItems
);

// Complete Order and Close Session - Waiter (Simple payment confirmation)
// Staff adds items to a seated table (guest is notified in real time)
router.post(
    "/session/:sessionId/items",
    roleGuard([Role.WAITER, Role.ADMIN, Role.SUPER_ADMIN]),
    OrderController.addItemsByStaff
);
// Confirm a requested bill and send it to that table's devices only
router.post(
    "/:id/send-bill",
    roleGuard([Role.WAITER, Role.ADMIN, Role.SUPER_ADMIN]),
    OrderController.sendBill
);
router.post(
    "/:id/complete",
    roleGuard([Role.WAITER, Role.ADMIN, Role.SUPER_ADMIN]),
    OrderController.completeOrder
);

export default router;
