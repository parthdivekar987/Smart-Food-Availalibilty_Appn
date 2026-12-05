import { Router, Request, Response } from "express";
import { Role } from "@prisma/client";
import { authMiddleware, roleGuard } from "../auth/auth.middleware";
import * as marketing from "./marketing.service";

const router = Router();
const admins = [Role.ADMIN, Role.SUPER_ADMIN];

/** Public URL of this API, used in unsubscribe links (respects the proxy in front of Render) */
const apiBaseUrl = (req: Request) =>
    (process.env.PUBLIC_API_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");

const fail = (res: Response, error: any, fallback: string) => {
    if (!error.status) console.error(`[guests] ${fallback}:`, error);
    res.status(error.status || 500).json({ message: error.status ? error.message : fallback });
};

// ── Public: unsubscribe (GET shows a confirm button so link scanners can't unsubscribe people;
//    POST performs it and also serves RFC 8058 one-click unsubscribe from mail apps)
router.get("/unsubscribe/:token", async (req, res) => {
    const name = process.env.APP_NAME || "Tablely";
    if (req.params.token === "preview") {
        return res.send(marketing.unsubscribePage("Unsubscribe (preview)", "This is a test email, so there is nothing to unsubscribe."));
    }
    res.send(
        marketing.unsubscribePage(
            "Stop receiving offers?",
            `You will no longer get offer emails from ${marketing.escapeHtml(name)}.`,
            `<form method="post"><button type="submit">Unsubscribe</button></form>`
        )
    );
});

router.post("/unsubscribe/:token", async (req, res) => {
    try {
        const email = await marketing.unsubscribe(req.params.token);
        if (!email) return res.status(404).send(marketing.unsubscribePage("Link not valid", "This unsubscribe link is not valid or has expired."));
        res.send(marketing.unsubscribePage("You're unsubscribed", `${marketing.escapeHtml(email)} will not receive offer emails any more.`));
    } catch (error) {
        console.error("[guests] unsubscribe failed:", error);
        res.status(500).send(marketing.unsubscribePage("Something went wrong", "Please try again in a moment."));
    }
});

// ── Admin
router.get("/", authMiddleware, roleGuard(admins), async (req, res) => {
    try {
        res.json(await marketing.listGuests(req.query as any));
    } catch (error) {
        fail(res, error, "Failed to load guests");
    }
});

router.get("/export", authMiddleware, roleGuard(admins), async (_req, res) => {
    try {
        const csv = await marketing.exportGuestsCsv();
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="guests-${new Date().toISOString().slice(0, 10)}.csv"`);
        res.send("﻿" + csv); // BOM so Excel reads UTF-8 names correctly
    } catch (error) {
        fail(res, error, "Failed to export guests");
    }
});

router.post("/offers", authMiddleware, roleGuard(admins), async (req, res) => {
    try {
        res.json(await marketing.sendOffer(req.body || {}, apiBaseUrl(req)));
    } catch (error) {
        fail(res, error, "Failed to send the offer");
    }
});

export default router;
