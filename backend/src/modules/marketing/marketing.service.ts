import { Prisma } from "@prisma/client";
import prisma from "../../shared/config/prisma.client";
import { emailService } from "../../shared/services/email.service";

const RESTAURANT_NAME = () => process.env.APP_NAME || "Tablely";
const MAX_RECIPIENTS = 2000;
const SEND_CONCURRENCY = 4;

const escapeHtml = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const badRequest = (message: string, status = 400) => Object.assign(new Error(message), { status });

export const listGuests = async (params: { search?: string; optIn?: string; page?: number; limit?: number }) => {
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(params.limit) || 25));
    const where: Prisma.GuestContactWhereInput = {};
    if (params.search?.trim()) {
        const q = params.search.trim();
        where.OR = [{ email: { contains: q, mode: "insensitive" } }, { name: { contains: q, mode: "insensitive" } }];
    }
    if (params.optIn === "true") where.marketingOptIn = true;
    if (params.optIn === "false") where.marketingOptIn = false;

    const [total, optedIn, everyone, rows] = await prisma.$transaction([
        prisma.guestContact.count({ where }),
        prisma.guestContact.count({ where: { marketingOptIn: true } }),
        prisma.guestContact.count(),
        prisma.guestContact.findMany({
            where,
            orderBy: [{ lastVisitAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
            skip: (page - 1) * limit,
            take: limit,
            select: {
                id: true, email: true, name: true, marketingOptIn: true, optInAt: true, optOutAt: true,
                visitCount: true, lastVisitAt: true, createdAt: true,
            },
        }),
    ]);
    return {
        data: rows,
        summary: { total: everyone, optedIn },
        pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
};

const csvCell = (v: unknown) => {
    const s = v == null ? "" : v instanceof Date ? v.toISOString() : String(v);
    // Quote, and neutralise spreadsheet formula injection (=, +, -, @ at the start)
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return `"${safe.replace(/"/g, '""')}"`;
};

export const exportGuestsCsv = async () => {
    const rows = await prisma.guestContact.findMany({ orderBy: { createdAt: "asc" } });
    const header = ["email", "name", "offers_opt_in", "opt_in_at", "opt_out_at", "visits", "last_visit", "first_seen"];
    const lines = rows.map((r) =>
        [r.email, r.name, r.marketingOptIn ? "yes" : "no", r.optInAt, r.optOutAt, r.visitCount, r.lastVisitAt, r.createdAt].map(csvCell).join(",")
    );
    return [header.join(","), ...lines].join("\r\n");
};

const offerHtml = (opts: { name?: string | null; subject: string; message: string; unsubscribeUrl: string }) => {
    const greeting = opts.name ? `Hi ${escapeHtml(opts.name.split(" ")[0])},` : "Hi there,";
    const body = escapeHtml(opts.message).replace(/\r?\n/g, "<br>");
    return `<!doctype html><html><body style="margin:0;background:#f6f5f2;font-family:Arial,Helvetica,sans-serif;color:#1c1917">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td style="background:#c2560c;color:#fff;padding:18px 24px;font-size:18px;font-weight:bold">${escapeHtml(RESTAURANT_NAME())}</td></tr>
<tr><td style="padding:24px;font-size:15px;line-height:1.6">
<h1 style="font-size:20px;margin:0 0 12px">${escapeHtml(opts.subject)}</h1>
<p style="margin:0 0 12px">${greeting}</p>
<p style="margin:0">${body}</p>
</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #eee;font-size:12px;color:#78716c">
You are receiving this because you asked for offers when you dined with us.
<a href="${opts.unsubscribeUrl}" style="color:#78716c">Unsubscribe</a>
</td></tr></table></td></tr></table></body></html>`;
};

/**
 * Send an offer email. With testTo, sends only one preview to that address.
 * Otherwise sends to every opted-in guest (never to guests who did not opt in).
 */
export const sendOffer = async (input: { subject?: string; message?: string; testTo?: string }, apiBaseUrl: string) => {
    const subject = String(input.subject ?? "").trim();
    const message = String(input.message ?? "").trim();
    if (subject.length < 3 || subject.length > 150) throw badRequest("Subject must be 3–150 characters.");
    if (message.length < 10 || message.length > 5000) throw badRequest("Message must be 10–5000 characters.");
    if (!emailService.isConfigured()) {
        throw badRequest("Email is not set up on the server yet. Add SMTP_HOST, SMTP_USER and SMTP_PASS to the backend environment.", 503);
    }

    const unsubscribeUrl = (token: string) => `${apiBaseUrl}/api/v1/guests/unsubscribe/${token}`;
    const deliver = (to: string, name: string | null, token: string | null) => {
        const url = token ? unsubscribeUrl(token) : `${apiBaseUrl}/api/v1/guests/unsubscribe/preview`;
        return emailService.sendEmail(to, subject, offerHtml({ name, subject, message, unsubscribeUrl: url }), {
            "List-Unsubscribe": `<${url}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        });
    };

    if (input.testTo) {
        const to = String(input.testTo).trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) throw badRequest("Enter a valid email for the test.");
        await deliver(to, null, null);
        return { mode: "test", sent: 1, failed: 0, recipients: 1 };
    }

    const recipients = await prisma.guestContact.findMany({
        where: { marketingOptIn: true },
        select: { email: true, name: true, unsubscribeToken: true },
        take: MAX_RECIPIENTS,
    });
    if (recipients.length === 0) throw badRequest("No guests have opted in to offers yet.");

    let sent = 0;
    let failed = 0;
    for (let i = 0; i < recipients.length; i += SEND_CONCURRENCY) {
        const batch = recipients.slice(i, i + SEND_CONCURRENCY);
        const results = await Promise.allSettled(batch.map((r) => deliver(r.email, r.name, r.unsubscribeToken)));
        results.forEach((r) => (r.status === "fulfilled" ? sent++ : failed++));
    }
    return { mode: "all", sent, failed, recipients: recipients.length };
};

/** Unsubscribe by secret token (idempotent). Returns the email, or null for an unknown token. */
export const unsubscribe = async (token: string) => {
    if (!/^[0-9a-f-]{36}$/i.test(token)) return null;
    const contact = await prisma.guestContact.findUnique({ where: { unsubscribeToken: token } });
    if (!contact) return null;
    if (contact.marketingOptIn) {
        await prisma.guestContact.update({ where: { id: contact.id }, data: { marketingOptIn: false, optOutAt: new Date() } });
    }
    return contact.email;
};

export const unsubscribePage = (title: string, body: string, form?: string) => `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{margin:0;font-family:system-ui,Arial,sans-serif;background:#f6f5f2;color:#1c1917;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:16px}
.c{background:#fff;border-radius:16px;padding:28px;max-width:420px;width:100%;box-shadow:0 10px 30px rgba(0,0,0,.08);text-align:center}
h1{font-size:20px;margin:0 0 8px}p{color:#57534e;margin:0 0 16px}button{background:#1c1917;color:#fff;border:0;border-radius:10px;padding:12px 18px;font-size:15px;cursor:pointer}</style>
</head><body><div class="c"><h1>${escapeHtml(title)}</h1><p>${body}</p>${form || ""}</div></body></html>`;

export { escapeHtml };
