import { Request, Response } from "express";
import * as guestService from "./guest.service";
import * as notificationService from "../notification/notification.service";
import { logSessionEventAsync } from "../session/session.service";
import { GuestIdentity, identityFromUser, recordGuestVisit, validateGuestIdentity } from "./guestIdentity";

/**
 * Who is checking in. Logged-in customers use their account email; everyone else must
 * provide one (validated before any table session is opened). REQUIRE_GUEST_EMAIL=false disables.
 */
const resolveGuestIdentity = async (req: Request): Promise<GuestIdentity | null> => {
    const fromAccount = identityFromUser(req.user);
    const guest = req.body?.guest;
    if (guest?.email) {
        const identity = await validateGuestIdentity(guest);
        return fromAccount && fromAccount.email === identity.email ? { ...identity, name: identity.name || fromAccount.name } : identity;
    }
    if (fromAccount) return fromAccount;
    if (process.env.REQUIRE_GUEST_EMAIL === "false") return null;
    throw Object.assign(new Error("Please enter your email address to get a table."), { status: 400, code: "EMAIL_REQUIRED" });
};

const sendError = (res: Response, error: any, fallback: string) =>
    res.status(error.status || 400).json({ message: error.message || fallback, code: error.code });

/**
 * Start a table session (Guest scans QR code)
 * PUBLIC - No authentication required
 */
export const startSession = async (req: Request, res: Response) => {
    try {
        const { tableId, token } = req.body;

        if (!tableId || !token) {
            return res.status(400).json({ message: "Table ID and QR Token are required" });
        }

        const identity = await resolveGuestIdentity(req);
        const result = await guestService.startOrGetSession(tableId, token);
        if (identity) await recordGuestVisit(result.session.id, identity);

        const statusCode = result.isNew ? 201 : 200;
        const message = result.isNew ? "Session started successfully" : "Session already exists";

        res.status(statusCode).json({
            session: result.session,
            message,
        });
    } catch (error: any) {
        if (!error.status) console.error("Error starting session:", error);
        sendError(res, error, "Failed to start session");
    }
};

/**
 * Get all categories (Public)
 * PUBLIC - No authentication required
 */
export const getCategories = async (req: Request, res: Response) => {
    try {
        const categories = await guestService.getCategories();
        res.json({ data: categories });
    } catch (error: any) {
        console.error("Error fetching categories:", error);
        res.status(500).json({ error: "Failed to fetch categories" });
    }
};

/**
 * Get menu items with filters (Public)
 * PUBLIC - No authentication required
 */
export const getMenuItems = async (req: Request, res: Response) => {
    try {
        const {
            page = 1,
            limit = 20,
            search,
            categoryId,
            isChefRecommended,
            sortBy = "name",
        } = req.query;

        const result = await guestService.getMenuItems({
            page: Number(page),
            limit: Number(limit),
            search: search as string,
            categoryId: categoryId as string,
            isChefRecommended: isChefRecommended === "true",
            sortBy: sortBy as string,
        });

        res.json({
            data: result.items,
            pagination: result.pagination,
        });
    } catch (error: any) {
        console.error("Error fetching menu items:", error);
        res.status(500).json({ error: "Failed to fetch menu items" });
    }
};

/**
 * Get order details by table session ID (Public)
 * PUBLIC - No authentication required
 */
export const getOrderBySession = async (req: Request, res: Response) => {
    try {
        const { sessionId } = req.params;

        const order = await guestService.getOrderBySession(sessionId);

        if (!order) {
            return res.json(null);
        }

        // Return order directly for frontend compatibility
        res.json(order);
    } catch (error: any) {
        console.error("Error fetching order:", error);
        res.status(500).json({ error: error.message || "Failed to fetch order" });
    }
};

/**
 * Request bill for an order (Public)
 * PUBLIC - No authentication required
 */
export const requestBill = async (req: Request, res: Response) => {
    try {
        const { orderId } = req.params;

        const updatedOrder = await guestService.requestBill(orderId);

        // Realtime: staff + this table's devices only
        notificationService.notifyBillRequested(updatedOrder as any);
        if (updatedOrder.tableSessionId) {
            logSessionEventAsync({
                tableSessionId: updatedOrder.tableSessionId,
                type: "BILL_REQUESTED",
                actor: "GUEST",
                message: "Asked for the bill",
            });
        }

        res.json({
            message: "Bill requested successfully",
            order: updatedOrder,
        });
    } catch (error: any) {
        console.error("Error requesting bill:", error);
        const statusCode = error.message === "Order not found" ? 404 : 500;
        res.status(statusCode).json({ error: error.message || "Failed to request bill" });
    }
};

/**
 * Get reviews for a menu item (Public)
 * PUBLIC - No authentication required
 */
export const getReviews = async (req: Request, res: Response) => {
    try {
        const { menuItemId } = req.params;
        const { page = 1, limit = 5 } = req.query;

        const result = await guestService.getReviews(menuItemId, {
            page: Number(page),
            limit: Number(limit),
        });

        res.json(result);
    } catch (error: any) {
        console.error("Error fetching reviews:", error);
        res.status(500).json({ error: "Failed to fetch reviews" });
    }
};

/**
 * Create a review for a menu item
 * Requires tableSessionId to verify customer has ordered this item
 */
export const createReview = async (req: Request, res: Response) => {
    try {
        const { menuItemId } = req.params;
        const { rating, comment, customerName, tableSessionId } = req.body;

        if (!rating || rating < 1 || rating > 5) {
            return res.status(400).json({ error: "Rating must be between 1 and 5" });
        }

        if (!tableSessionId) {
            return res.status(400).json({ error: "tableSessionId is required to verify your order" });
        }

        // Get userId from JWT token if available
        const user = req.user as any;
        const userId = user?.id || null;

        const review = await guestService.createReview(menuItemId, {
            rating,
            comment,
            customerName,
            userId,
            tableSessionId,
        });

        res.status(201).json({ data: review });
    } catch (error: any) {
        const isValidationError =
            error.message.includes("not found") ||
            error.message.includes("have ordered") ||
            error.message.includes("already reviewed");

        if (!isValidationError) {
            console.error("Error creating review:", error);
        }

        const statusCode = isValidationError ? 400 : 500;
        res.status(statusCode).json({ error: error.message || "Failed to create review" });
    }
};

/**
 * List active tables with occupancy (Public, for floor plan)
 */
export const getPublicTables = async (_req: Request, res: Response) => {
    try {
        const tables = await guestService.getPublicTables();
        res.json({ data: tables });
    } catch (error: any) {
        console.error("Error fetching tables:", error);
        res.status(500).json({ message: "Failed to fetch tables" });
    }
};

/**
 * Start a walk-in session without a QR token (Public, can be disabled)
 */
export const startWalkInSession = async (req: Request, res: Response) => {
    try {
        const { tableId } = req.body || {};
        const identity = await resolveGuestIdentity(req);
        const result = await guestService.startWalkInSession(tableId);
        if (identity) await recordGuestVisit(result.session.id, identity);
        res.status(result.isNew ? 201 : 200).json(result);
    } catch (error: any) {
        if (!error.status) console.error("Error starting walk-in:", error);
        sendError(res, error, "Failed to start session");
    }
};
