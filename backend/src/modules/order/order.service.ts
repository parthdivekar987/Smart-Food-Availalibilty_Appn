import { OrderStatus } from "@prisma/client";
import * as notificationService from "../notification/notification.service";
import prisma from "../../shared/config/prisma.client";
import { redisService } from "../../shared/services/redis.service";
import { amountDue } from "../payment/payment.service";
import { finalizeClosedSession, logSessionEventAsync } from "../session/session.service";

// Types for order creation
interface OrderItemInput {
    id: string;
    quantity: number;
    price: number;
    note?: string;
    selectedModifiers?: Record<string, { id: string; priceDelta: number }[]>;
}

interface CreateOrderInput {
    tableSessionId: string;
    items: OrderItemInput[];
    userId?: string;
    /** Set when a waiter/admin adds items on the guest's behalf */
    addedBy?: { id: string; name: string; role: string };
}

// Include configuration for order queries
const orderInclude = {
    tableSession: {
        include: {
            table: true,
            waiter: {
                select: {
                    id: true,
                    fullName: true,
                    email: true,
                }
            }
        }
    },
    items: {
        include: {
            menuItem: true,
            modifiers: { include: { modifierOption: true } },
        },
    },
};

/**
 * Create a new order or add items to existing order for a table session
 */
export const createOrder = async (data: CreateOrderInput) => {
    const { tableSessionId, items, userId, addedBy } = data;

    // 1. Session must exist and be open (sessions come from QR scan or walk-in seating)
    if (!tableSessionId) {
        const err: any = new Error("tableSessionId is required");
        err.status = 400;
        throw err;
    }
    const session = await prisma.tableSession.findUnique({
        where: { id: tableSessionId },
    });
    if (!session || session.status !== "OPEN") {
        const err: any = new Error("Your table session has ended. Please scan the table QR code again.");
        err.status = 409;
        throw err;
    }

    // 2. Validate cart and price everything from the database (never trust client prices)
    const badRequest = (message: string) => Object.assign(new Error(message), { status: 400 });
    if (!Array.isArray(items) || items.length === 0) throw badRequest("Your cart is empty");

    const menuItemIds = [...new Set(items.map((i) => i.id))];
    const menuItems = await prisma.menuItem.findMany({
        where: { id: { in: menuItemIds } },
        select: { id: true, name: true, price: true, status: true },
    });
    const menuById = new Map(menuItems.map((m) => [m.id, m]));

    const optionIds = items.flatMap((i) =>
        Object.values(i.selectedModifiers || {}).flat().map((o) => o.id)
    );
    const options = optionIds.length
        ? await prisma.modifierOption.findMany({
            where: { id: { in: optionIds } },
            select: { id: true, priceDelta: true, modifierGroup: { select: { menuItemId: true } } },
        })
        : [];
    const optionById = new Map(options.map((o) => [o.id, o]));

    for (const item of items) {
        const menuItem = menuById.get(item.id);
        if (!menuItem) throw badRequest("One of the dishes in your cart is no longer on the menu");
        if (menuItem.status !== "AVAILABLE") throw badRequest(`${menuItem.name} is currently unavailable`);
        if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 50) {
            throw badRequest(`Invalid quantity for ${menuItem.name}`);
        }
        item.price = menuItem.price;
        for (const groupId in item.selectedModifiers || {}) {
            for (const opt of item.selectedModifiers![groupId]) {
                const dbOpt = optionById.get(opt.id);
                if (!dbOpt || dbOpt.modifierGroup.menuItemId !== item.id) {
                    throw badRequest(`Invalid option selected for ${menuItem.name}`);
                }
                opt.priceDelta = dbOpt.priceDelta;
            }
        }
    }

    // 3. Use Transaction to ensure data integrity
    const result = await prisma.$transaction(async (tx) => {
        // Find or create Order for this session (1 table = 1 order)
        let order = await tx.order.findUnique({
            where: { tableSessionId: tableSessionId },
        });

        const isNewOrder = !order;

        if (!order) {
            order = await tx.order.create({
                data: {
                    tableSessionId: tableSessionId,
                    status: "RECEIVED",
                    totalAmount: 0,
                    userId: userId || null,
                },
            });

            // Auto-assign waiter to session if not already assigned
            const sessionWithWaiter = await tx.tableSession.findUnique({
                where: { id: tableSessionId },
                select: { waiterId: true }
            });

            if (!sessionWithWaiter?.waiterId) {
                // Find an available waiter (round-robin or least busy)
                const availableWaiter = await tx.user.findFirst({
                    where: {
                        role: "WAITER",
                        isActive: true,
                    },
                    orderBy: {
                        createdAt: 'asc' // Simple round-robin by creation order
                    }
                });

                if (availableWaiter) {
                    await tx.tableSession.update({
                        where: { id: tableSessionId },
                        data: { waiterId: availableWaiter.id }
                    });
                }
            }
        }

        let orderTotalDelta = 0;

        // 3. Loop through each item in the cart to save to OrderItem
        for (const item of items) {
            const orderItem = await tx.orderItem.create({
                data: {
                    orderId: order.id,
                    menuItemId: item.id,
                    quantity: item.quantity,
                    price: item.price,
                    note: item.note,
                    status: "RECEIVED", // New items always start as RECEIVED
                },
            });

            let itemModifiersTotal = 0;

            // 4. Save Modifiers (if any)
            if (item.selectedModifiers) {
                for (const groupId in item.selectedModifiers) {
                    for (const option of item.selectedModifiers[groupId]) {
                        await tx.orderItemModifier.create({
                            data: {
                                orderItemId: orderItem.id,
                                modifierOptionId: option.id,
                            },
                        });
                        itemModifiersTotal += option.priceDelta;
                    }
                }
            }
            orderTotalDelta += (item.price + itemModifiersTotal) * item.quantity;
        }

        // 5. Check if there are any RECEIVED items in the order
        const hasReceivedItems = await tx.orderItem.findFirst({
            where: {
                orderId: order.id,
                status: "RECEIVED"
            }
        });

        // 6. Update order total and status
        // Set order status to RECEIVED if there are any RECEIVED items
        // This ensures new items appear in Waiter page even if order was previously READY
        const updateData: any = {
            totalAmount: { increment: orderTotalDelta },
            // New dishes change the amount: a bill already sent is no longer valid
            ...(orderTotalDelta !== 0 ? { billSentAt: null, billSentBy: null } : {}),
        };

        // If there are RECEIVED items, set order status to RECEIVED
        // This makes the order appear in Waiter's NEW tab
        if (hasReceivedItems) {
            updateData.status = "RECEIVED";
        }

        const updatedOrder = await tx.order.update({
            where: { id: order.id },
            data: updateData,
            include: orderInclude,
        });

        // Calculate dynamic preparation time estimate
        const prepTimes = updatedOrder.items.map((it: any) => it.menuItem?.prepTime || 15);
        const maxPrepTime = Math.max(15, ...prepTimes);
        const activePreparingCount = await tx.order.count({ where: { status: "PREPARING" } });
        const estimatedPrepMinutes = maxPrepTime + Math.min(activePreparingCount * 2, 20);
        const estimatedReadyAt = new Date(Date.now() + estimatedPrepMinutes * 60000).toISOString();

        const estimateData = {
            orderId: updatedOrder.id,
            tableSessionId,
            estimatedPrepMinutes,
            estimatedReadyAt,
            updatedAt: new Date().toISOString(),
        };

        // Cache in Redis
        await redisService.set(`order:estimate:${updatedOrder.id}`, estimateData, 86400);
        const enrichedOrder = { ...updatedOrder, ...estimateData };
        await redisService.set(`order:session:${tableSessionId}`, enrichedOrder, 86400);
        await redisService.set(`order:id:${updatedOrder.id}`, enrichedOrder, 86400);

        // Emit notification for new order
        const tableData = updatedOrder.tableSession?.table;
        notificationService.notifyNewOrder({
            orderId: updatedOrder.id,
            tableId: tableData?.id || '',
            tableName: tableData?.name || 'Unknown Table',
            tableSessionId: tableSessionId,
            items: updatedOrder.items.map(item => ({
                id: item.id,
                name: item.menuItem.name,
                quantity: item.quantity,
                status: item.status,
            })),
            totalAmount: updatedOrder.totalAmount,
        });

        return enrichedOrder;
    });

    // Activity trail + guest notification (after commit; never blocks the response on failure)
    const lines = items.map((i) => {
        const name = menuById.get(i.id)?.name || "Item";
        return { name, quantity: i.quantity, price: i.price };
    });
    const summary = lines.map((l) => `${l.quantity} × ${l.name}`).join(", ");
    if (addedBy) {
        notificationService.notifyItemsAddedByStaff({
            tableSessionId,
            orderId: result.id,
            addedBy: { name: addedBy.name, role: addedBy.role },
            items: lines,
            totalAmount: result.totalAmount,
        });
        logSessionEventAsync({
            tableSessionId,
            type: "STAFF_ADDED_ITEMS",
            actor: "STAFF",
            actorName: `${addedBy.name} (${addedBy.role.toLowerCase()})`,
            message: `Added ${summary} to the order`,
            data: { items: lines, orderTotal: result.totalAmount },
        });
    } else {
        logSessionEventAsync({
            tableSessionId,
            type: "ORDER_PLACED",
            actor: "GUEST",
            message: `Ordered ${summary}`,
            data: { items: lines, orderTotal: result.totalAmount },
        });
    }

    return result;
};

/**
 * Get all orders with optional status filter
 */
/**
 * Get all orders with optional filters and pagination
 */
export const getOrders = async (params: {
    page?: number;
    limit?: number;
    status?: OrderStatus;
    sortBy?: string;
    sortOrder?: "asc" | "desc";
    startDate?: Date; // Optional: Filter by date range
    endDate?: Date;
}) => {
    const {
        page = 1,
        limit = 10,
        status,
        sortBy = "createdAt",
        sortOrder = "desc",
        startDate,
        endDate
    } = params;

    const skip = (page - 1) * limit;
    const where: any = {};

    if (status) {
        where.status = status;
    }

    if (startDate && endDate) {
        where.createdAt = {
            gte: startDate,
            lte: endDate,
        };
    }

    const [orders, total] = await Promise.all([
        prisma.order.findMany({
            where,
            include: orderInclude,
            orderBy: { [sortBy]: sortOrder },
            skip,
            take: Number(limit),
        }),
        prisma.order.count({ where }),
    ]);

    return {
        data: orders,
        pagination: {
            total,
            page: Number(page),
            limit: Number(limit),
            totalPages: Math.ceil(total / limit),
        },
    };
};

/**
 * Get a single order by ID
 */
export const getOrderById = async (id: string) => {
    return await prisma.order.findUnique({
        where: { id },
        include: orderInclude,
    });
};

/**
 * Update order status
 */
export const updateOrderStatus = async (id: string, status: OrderStatus) => {
    // When order becomes READY, update all items to READY as well
    if (status === 'READY') {
        await prisma.$transaction(async (tx) => {
            // Update all items to READY
            await tx.orderItem.updateMany({
                where: {
                    orderId: id,
                    status: { not: 'CANCELLED' } // Don't update cancelled items
                },
                data: { status: 'READY' }
            });

            // Update order status
            await tx.order.update({
                where: { id },
                data: { status }
            });
        });
    }

    // For other statuses, just update the order
    const updatedOrder = await prisma.order.update({
        where: { id },
        data: { status },
        include: orderInclude,
    });

    // Emit notifications based on status
    const tableSessionId = updatedOrder.tableSessionId;
    
    if (status === 'PREPARING') {
        notificationService.notifyOrderAccepted({
            orderId: id,
            tableId: updatedOrder.tableSession?.table?.id || '',
            tableName: updatedOrder.tableSession?.table?.name || '',
            tableSessionId,
            items: updatedOrder.items.map(item => ({
                id: item.id,
                name: item.menuItem.name,
                quantity: item.quantity,
                status: item.status,
            })),
        });
    } else if (status === 'READY') {
        notificationService.notifyOrderReady({
            orderId: id,
            tableSessionId,
            items: updatedOrder.items.map(item => ({
                id: item.id,
                name: item.menuItem.name,
                quantity: item.quantity,
            })),
        });
    } else if (status === 'SERVED') {
        notificationService.notifyOrderServed({
            orderId: id,
            tableSessionId,
        });
    } else {
        notificationService.notifyOrderStatusChange({
            orderId: id,
            tableSessionId,
            status,
        });
    }

    // Update Redis cache with updated status & estimate
    const isCompletedOrReady = ['READY', 'SERVED', 'COMPLETED'].includes(status);
    const existingEstimate = await redisService.get(`order:estimate:${id}`) || {
        estimatedPrepMinutes: isCompletedOrReady ? 0 : 15,
        estimatedReadyAt: new Date().toISOString(),
    };
    if (isCompletedOrReady) {
        existingEstimate.estimatedPrepMinutes = 0;
    }
    await redisService.set(`order:estimate:${id}`, existingEstimate, 86400);

    const enrichedOrder = { ...updatedOrder, ...existingEstimate };
    await redisService.set(`order:session:${tableSessionId}`, enrichedOrder, 86400);
    await redisService.set(`order:id:${id}`, enrichedOrder, 86400);

    return enrichedOrder;
};

/**
 * Get orders by table session ID
 */
export const getOrderByTableSession = async (tableSessionId: string) => {
    // 1. Try Redis first
    const cached = await redisService.get(`order:session:${tableSessionId}`);
    if (cached) return cached;

    // 2. Query Prisma
    const order = await prisma.order.findUnique({
        where: { tableSessionId },
        include: orderInclude,
    });
    if (!order) return null;

    const estimate = await redisService.get(`order:estimate:${order.id}`) || {
        estimatedPrepMinutes: 15,
        estimatedReadyAt: new Date(Date.now() + 15 * 60000).toISOString(),
    };

    const enriched = { ...order, ...estimate };
    await redisService.set(`order:session:${tableSessionId}`, enriched, 86400);
    await redisService.set(`order:id:${order.id}`, enriched, 86400);
    return enriched;
};

/**
 * Update dynamic estimated preparation time (Super Admin or Waiter)
 */
export const updateOrderEstimate = async (id: string, estimatedMinutes: number, note?: string) => {
    const order = await prisma.order.findUnique({
        where: { id },
        include: orderInclude,
    });

    if (!order) {
        throw new Error("Order not found");
    }

    const estimatedReadyAt = new Date(Date.now() + estimatedMinutes * 60000).toISOString();
    const estimateData = {
        orderId: order.id,
        tableSessionId: order.tableSessionId,
        estimatedPrepMinutes: Math.max(0, estimatedMinutes),
        estimatedReadyAt,
        note: note || undefined,
        updatedAt: new Date().toISOString(),
    };

    // Store in Redis
    await redisService.set(`order:estimate:${order.id}`, estimateData, 86400);
    const enrichedOrder = { ...order, ...estimateData };
    await redisService.set(`order:session:${order.tableSessionId}`, enrichedOrder, 86400);
    await redisService.set(`order:id:${order.id}`, enrichedOrder, 86400);

    // Broadcast live to guest tracking page and staff dashboards
    notificationService.notifyOrderEstimateUpdated({
        orderId: order.id,
        tableSessionId: order.tableSessionId,
        estimatedPrepMinutes: Math.max(0, estimatedMinutes),
        estimatedReadyAt,
        note,
    });

    return enrichedOrder;
};

/**
 * Update status of multiple items in an order
 */
export const updateOrderItems = async (orderId: string, itemStatuses: { itemId: string, status: OrderStatus }[]) => {
    const result = await prisma.$transaction(async (tx) => {
        // 1. Update each item
        for (const { itemId, status } of itemStatuses) {
            await tx.orderItem.update({
                where: { id: itemId },
                data: { status }
            });
        }

        // 2. Get updated order with items and modifiers
        const order = await tx.order.findUnique({
            where: { id: orderId },
            include: {
                items: {
                    include: {
                        modifiers: {
                            include: { modifierOption: true }
                        }
                    }
                }
            }
        });

        if (!order) throw new Error("Order not found");

        // 3. Recalculate totalAmount (exclude CANCELLED items)
        let newTotalAmount = 0;
        for (const item of order.items) {
            if (item.status !== "CANCELLED") {
                let itemTotal = item.price * item.quantity;
                // Add modifier prices
                for (const mod of item.modifiers) {
                    itemTotal += (mod.modifierOption.priceDelta || 0) * item.quantity;
                }
                newTotalAmount += itemTotal;
            }
        }

        // 4. Determine new Order Status
        const allItems = order.items;
        let newOrderStatus = order.status;

        const allCancelled = allItems.every(i => i.status === "CANCELLED");
        const anyPreparing = allItems.some(i => i.status === "PREPARING");
        const allReady = allItems.every(i => i.status === "READY" || i.status === "CANCELLED" || i.status === "SERVED");

        if (allCancelled) {
            newOrderStatus = "CANCELLED";
        } else if (anyPreparing) {
            newOrderStatus = "PREPARING";
        } else if (allReady && order.status !== "SERVED" && order.status !== "COMPLETED") {
            newOrderStatus = "READY";
        }

        // 5. Update Order Status and TotalAmount
        await tx.order.update({
            where: { id: orderId },
            data: {
                status: newOrderStatus,
                totalAmount: newTotalAmount,
                // Items changed: the guest must get a fresh bill
                billSentAt: null,
                billSentBy: null,
            }
        });

        const updatedOrder = await tx.order.findUnique({
            where: { id: orderId },
            include: orderInclude
        });

        // 6. Return result
        return updatedOrder;
    });

    // 7. Notify changes
    if (result) {
        notificationService.notifyOrderStatusChange({
            orderId: result.id,
            tableSessionId: result.tableSessionId,
            status: result.status,
            items: result.items
        });

        // Also notify kitchen explicitly if needed, but OrderStatusChange covers it
    }

    return result;
};

/**
 * Complete order and close table session (Simple payment flow)
 */
export const completeOrderAndCloseSession = async (orderId: string) => {
    const outcome = await prisma.$transaction(async (tx) => {
        // 1. Get the order
        const order = await tx.order.findUnique({
            where: { id: orderId },
            include: { tableSession: true }
        });

        if (!order) throw new Error("Order not found");

        // 2. Update order status to COMPLETED
        await tx.order.update({
            where: { id: orderId },
            data: { status: "COMPLETED" }
        });

        // 3. Close the table session
        if (order.tableSessionId) {
            await tx.tableSession.update({
                where: { id: order.tableSessionId },
                data: {
                    status: "CLOSED",
                    endedAt: new Date()
                }
            });
        }

        if (order.tableSessionId) {
            await redisService.del(`order:session:${order.tableSessionId}`);
        }

        // 4. Notify real-time update
        notificationService.notifyOrderStatusChange({
            orderId: order.id,
            tableSessionId: order.tableSessionId || '',
            status: "COMPLETED"
        });

        return { success: true, message: "Order completed and session closed", tableSessionId: order.tableSessionId };
    });

    if (outcome.tableSessionId) {
        await finalizeClosedSession({ tableSessionId: outcome.tableSessionId, reason: "CLOSED_BY_STAFF" });
    }
    return { success: outcome.success, message: outcome.message };
};

/**
 * Staff confirms a requested bill and sends it to that table's devices only.
 * Online payment for the order unlocks once the bill has been sent.
 */
export const sendBill = async (orderId: string, sentBy: string | null) => {
    const order = await prisma.order.findUnique({
        where: { id: orderId },
        include: { tableSession: { include: { table: true } } },
    });
    if (!order) throw Object.assign(new Error("Order not found"), { status: 404 });
    if (order.status === "COMPLETED") throw Object.assign(new Error("This order is already paid"), { status: 409 });
    if (order.status === "CANCELLED") throw Object.assign(new Error("This order was cancelled"), { status: 409 });
    if (!order.billRequested) {
        throw Object.assign(new Error("This table has not asked for the bill yet"), { status: 409 });
    }
    if (order.totalAmount <= 0) throw Object.assign(new Error("Nothing to bill on this order"), { status: 409 });

    const sentAt = new Date();
    const updated = await prisma.order.update({
        where: { id: orderId },
        data: { billSentAt: sentAt, billSentBy: sentBy },
        include: orderInclude,
    });
    // Drop the cached guest copy so the table sees the sent bill straight away
    await redisService.del(`order:session:${updated.tableSessionId}`);

    const tableName = order.tableSession?.table?.name || "";
    const subtotal = updated.totalAmount;
    const total = amountDue(subtotal);
    notificationService.notifyBillSent({
        orderId,
        tableSessionId: updated.tableSessionId,
        tableName,
        subtotal,
        tax: Math.round((total - subtotal) * 100) / 100,
        total,
        sentAt: sentAt.toISOString(),
        sentBy,
    });
    logSessionEventAsync({
        tableSessionId: updated.tableSessionId,
        type: "BILL_SENT",
        actor: "STAFF",
        actorName: sentBy,
        message: `Bill of ${total} sent to ${tableName || "the table"}`,
    });
    return updated;
};
