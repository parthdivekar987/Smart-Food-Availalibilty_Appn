import { redisService } from "../../shared/services/redis.service";
import prisma from "../../shared/config/prisma.client";
import { logSessionEventAsync } from "../session/session.service";
import { notifyTablesChanged } from "../notification/notification.service";

import * as tableService from "../table/table.service";

/**
 * Start or get existing table session
 * Now requires secure token verification
 */
export const startOrGetSession = async (tableId: string, token: string) => {
    // 1. Verify token first
    // This will throw error if token is invalid, expired, or version mismatch
    try {
        await tableService.verifyQRToken(tableId, token);
    } catch (error: any) {
        throw new Error("Invalid or expired QR code. Please scan the latest QR code.");
    }

    // 2. Check if table exists and is active
    const table = await prisma.table.findUnique({
        where: { id: tableId },
    });

    if (!table || !table.isActive) {
        throw new Error("Table not found or inactive");
    }

    // Check if there's already an open session for this table
    const existingSession = await prisma.tableSession.findFirst({
        where: {
            tableId,
            status: "OPEN",
        },
    });

    if (existingSession) {
        return {
            session: existingSession,
            isNew: false,
        };
    }

    // Create new session
    const session = await prisma.tableSession.create({
        data: {
            tableId,
            status: "OPEN",
            startedAt: new Date(),
        },
    });
    logSessionEventAsync({
        tableSessionId: session.id,
        type: "SESSION_STARTED",
        actor: "GUEST",
        message: `Guest scanned the QR code at ${table.name}`,
    });
    // A booked party scanning their table's QR has arrived: the booking becomes a seated table
    if (table.isReserved) {
        await prisma.table.update({ where: { id: tableId }, data: { isReserved: false, reservedAt: null } });
    }
    notifyTablesChanged({ tableId, reason: "SEATED" });

    return {
        session,
        isNew: true,
    };
};

/**
 * Get all categories (Public)
 */
export const getCategories = async () => {
    return await redisService.getOrSet("cache:guest:categories", async () => {
        return await prisma.category.findMany({
            include: {
                _count: {
                    select: { menuItems: true },
                },
            },
            orderBy: { name: "asc" },
        });
    }, 3600); // 1-hour cache
};

/**
 * Get menu items with filters (Public)
 */
export const getMenuItems = async (params: {
    page: number;
    limit: number;
    search?: string;
    categoryId?: string;
    isChefRecommended?: boolean;
    sortBy?: string;
}) => {
    const { page = 1, limit = 20, search, categoryId, isChefRecommended, sortBy = "name" } = params;

    const skip = (page - 1) * limit;
    const take = limit;

    // Build filter - Show all items regardless of status so customers can see availability
    const where: any = {};

    if (search) {
        where.OR = [
            { name: { contains: search, mode: "insensitive" } },
            { description: { contains: search, mode: "insensitive" } },
        ];
    }

    if (categoryId) {
        where.categoryId = categoryId;
    }

    if (isChefRecommended) {
        where.isChefRecommended = true;
    }

    // Build orderBy based on sortBy parameter
    let orderBy: any;

    if (sortBy === "popular") {
        // For popular sorting, we need to aggregate order counts
        // This requires a more complex query
        const itemsWithCounts = await prisma.menuItem.findMany({
            where,
            include: {
                category: true,
                photos: {
                    orderBy: { isPrimary: "desc" },
                },
                modifierGroups: {
                    include: {
                        options: true,
                    },
                },
                _count: {
                    select: {
                        orderItems: true, // Count how many times this item was ordered
                    },
                },
            },
        });

        // Sort by order count in memory
        const sortedItems = itemsWithCounts.sort((a, b) =>
            b._count.orderItems - a._count.orderItems
        );

        // Apply pagination
        const paginatedItems = sortedItems.slice(skip, skip + take);
        const total = sortedItems.length;

        return {
            items: paginatedItems,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit),
            },
        };
    } else {
        // Default sorting (name, price, etc.)
        const orderByField = sortBy === "price" || sortBy === "name" ? sortBy : "name";
        orderBy = {};
        orderBy[orderByField] = "asc";

        // Get items
        const [items, total] = await Promise.all([
            prisma.menuItem.findMany({
                where,
                skip,
                take,
                include: {
                    category: true,
                    photos: {
                        orderBy: { isPrimary: "desc" },
                    },
                    modifierGroups: {
                        include: {
                            options: true,
                        },
                    },
                },
                orderBy,
            }),
            prisma.menuItem.count({ where }),
        ]);

        return {
            items,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit),
            },
        };
    }
};

/**
 * Get order details by table session ID (Public)
 */
export const getOrderBySession = async (sessionId: string) => {
    // 1. Try Redis cache first for instantaneous response
    const cachedOrder = await redisService.get(`order:session:${sessionId}`);
    if (cachedOrder) {
        return cachedOrder;
    }

    // 2. Query Prisma database
    let order = await prisma.order.findFirst({
        where: { tableSessionId: sessionId },
        include: {
            items: {
                include: {
                    menuItem: {
                        include: {
                            photos: {
                                where: { isPrimary: true },
                            },
                        },
                    },
                    modifiers: {
                        include: {
                            modifierOption: true,
                        },
                    },
                },
            },
            tableSession: {
                include: {
                    table: true,
                },
            },
        },
    });

    // 3. Fallback: If session not found by direct ID (e.g. demo session or direct order ID lookup)
    if (!order) {
        // Try searching by order ID directly
        order = await prisma.order.findUnique({
            where: { id: sessionId },
            include: {
                items: {
                    include: {
                        menuItem: {
                            include: {
                                photos: {
                                    where: { isPrimary: true },
                                },
                            },
                        },
                        modifiers: {
                            include: {
                                modifierOption: true,
                            },
                        },
                    },
                },
                tableSession: {
                    include: {
                        table: true,
                    },
                },
            },
        });
    }

    if (!order) {
        return null;
    }

    // 4. Retrieve or compute dynamic preparation time estimate
    const estimate = await redisService.get(`order:estimate:${order.id}`) || {
        estimatedPrepMinutes: 18,
        estimatedReadyAt: new Date(Date.now() + 18 * 60000).toISOString(),
    };

    const result = {
        ...order,
        estimatedPrepMinutes: estimate.estimatedPrepMinutes || 18,
        estimatedReadyAt: estimate.estimatedReadyAt || new Date(Date.now() + 18 * 60000).toISOString(),
    };

    // Cache in Redis for quick subsequent retrieval
    await redisService.set(`order:session:${sessionId}`, result, 3600);
    await redisService.set(`order:id:${order.id}`, result, 3600);

    return result;
};

/**
 * Request bill for an order (Public)
 */
export const requestBill = async (orderId: string) => {
    const order = await prisma.order.findUnique({
        where: { id: orderId },
        include: {
            items: {
                include: {
                    menuItem: true,
                    modifiers: { include: { modifierOption: true } },
                },
            },
            tableSession: {
                include: {
                    table: true,
                },
            },
        },
    });

    if (!order) {
        throw new Error("Order not found");
    }

    // Idempotent: If bill is already requested, return the current order directly without error
    if (order.billRequested) {
        return order;
    }

    // Update order to request bill (keep current status, just mark as bill requested)
    const updatedOrder = await prisma.order.update({
        where: { id: orderId },
        data: {
            billRequested: true,
            billRequestedAt: new Date(),
        },
        include: {
            items: {
                include: {
                    menuItem: true,
                    modifiers: { include: { modifierOption: true } },
                },
            },
            tableSession: {
                include: {
                    table: true,
                },
            },
        },
    });

    // Invalidate & refresh Redis cache so customer and staff get live updated bill data
    try {
        if (updatedOrder.tableSessionId) {
            await redisService.del(`order:session:${updatedOrder.tableSessionId}`);
            await redisService.set(`order:session:${updatedOrder.tableSessionId}`, updatedOrder, 3600);
        }
        await redisService.del(`order:id:${updatedOrder.id}`);
        await redisService.set(`order:id:${updatedOrder.id}`, updatedOrder, 3600);
    } catch (cacheErr) {
        console.warn("Redis cache update warning on requestBill:", cacheErr);
    }

    return updatedOrder;
};

/**
 * Get reviews for a menu item
 */
export const getReviews = async (
    menuItemId: string,
    params: { page: number; limit: number }
) => {
    const { page = 1, limit = 5 } = params;
    const skip = (page - 1) * limit;

    const [reviews, total] = await Promise.all([
        prisma.review.findMany({
            where: { menuItemId },
            skip,
            take: limit,
            orderBy: { createdAt: "desc" },
            include: {
                user: {
                    select: {
                        id: true,
                        fullName: true,
                        avatarUrl: true,
                    },
                },
            },
        }),
        prisma.review.count({ where: { menuItemId } }),
    ]);

    return {
        data: reviews,
        pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
        },
    };
};

/**
 * Create a review for a menu item
 * Verifies that the customer has ordered this item in their session
 */
export const createReview = async (
    menuItemId: string,
    data: {
        rating: number;
        comment?: string;
        customerName?: string;
        userId?: string | null;
        tableSessionId: string;
    }
) => {
    // Check if menu item exists
    const menuItem = await prisma.menuItem.findUnique({
        where: { id: menuItemId },
    });

    if (!menuItem) {
        throw new Error("Menu item not found");
    }

    // Verify that the customer has ordered this item in their session
    const order = await prisma.order.findFirst({
        where: {
            tableSessionId: data.tableSessionId,
        },
        include: {
            items: {
                where: {
                    menuItemId: menuItemId,
                },
            },
        },
    });

    if (!order || order.items.length === 0) {
        throw new Error("You can only review items you have ordered");
    }

    // Check if user already reviewed this item in this session
    const existingReview = await prisma.review.findFirst({
        where: {
            menuItemId,
            OR: [
                { userId: data.userId || undefined },
                { customerName: data.customerName || undefined },
            ],
        },
    });

    if (existingReview && data.userId) {
        throw new Error("You have already reviewed this item");
    }

    // Create review with userId if logged in
    const review = await prisma.review.create({
        data: {
            menuItemId,
            rating: data.rating,
            comment: data.comment || "",
            customerName: data.customerName || (data.userId ? undefined : "Guest"),
            userId: data.userId || undefined,
        },
        include: {
            user: {
                select: {
                    id: true,
                    fullName: true,
                    avatarUrl: true,
                },
            },
        },
    });

    return review;
};

/**
 * Public floor-plan listing: active tables with live occupancy.
 * Exposes no QR secrets.
 */
export const getPublicTables = async () => {
    const tables = await prisma.table.findMany({
        where: { isActive: true },
        orderBy: { name: "asc" },
        select: {
            id: true,
            name: true,
            capacity: true,
            isActive: true,
            restaurantId: true,
            isReserved: true,
            sessions: { where: { status: "OPEN" }, select: { id: true }, take: 1 },
        },
    });
    // status: OCCUPIED (guests seated) > BOOKED (admin reservation) > AVAILABLE
    return tables.map(({ sessions, ...t }) => {
        const seated = sessions.length > 0;
        const status = seated ? "OCCUPIED" : t.isReserved ? "BOOKED" : "AVAILABLE";
        return { ...t, status, isOccupied: status !== "AVAILABLE" };
    });
};

/**
 * Walk-in session: lets a guest open a session without scanning a QR code
 * (e.g. host seats them, or for demos). Disable with ALLOW_WALK_IN=false.
 * If tableId is omitted, the first free active table is used.
 */
export const startWalkInSession = async (tableId?: string) => {
    if (process.env.ALLOW_WALK_IN === "false") {
        const err: any = new Error("Walk-in sessions are disabled. Please scan the QR code on your table.");
        err.status = 403;
        throw err;
    }

    let table;
    if (tableId) {
        table = await prisma.table.findFirst({ where: { id: tableId, isActive: true } });
        if (!table) {
            const err: any = new Error("Table not found or inactive");
            err.status = 404;
            throw err;
        }
        if (table.isReserved) {
            const err: any = new Error(`${table.name} is booked. Please pick another table or ask our staff.`);
            err.status = 409;
            throw err;
        }
    } else {
        table = await prisma.table.findFirst({
            where: { isActive: true, isReserved: false, sessions: { none: { status: "OPEN" } } },
            orderBy: { name: "asc" },
        });
        if (!table) {
            const err: any = new Error("All tables are currently occupied. Please ask our staff for help.");
            err.status = 409;
            throw err;
        }
    }

    const existing = await prisma.tableSession.findFirst({
        where: { tableId: table.id, status: "OPEN" },
    });
    const session =
        existing ??
        (await prisma.tableSession.create({
            data: { tableId: table.id, status: "OPEN", startedAt: new Date() },
        }));
    if (!existing) {
        logSessionEventAsync({
            tableSessionId: session.id,
            type: "SESSION_STARTED",
            actor: "GUEST",
            message: `Walk-in guest seated at ${table.name}`,
        });
        notifyTablesChanged({ tableId: table.id, reason: "SEATED" });
    }

    return { session, table: { id: table.id, name: table.name, capacity: table.capacity }, isNew: !existing };
};
