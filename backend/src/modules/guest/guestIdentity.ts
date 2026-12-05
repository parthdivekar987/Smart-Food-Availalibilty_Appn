import { promises as dns } from "dns";
import prisma from "../../shared/config/prisma.client";
import { logSessionEventAsync } from "../session/session.service";

export interface GuestIdentity {
    email: string;
    name?: string | null;
    marketingOptIn?: boolean;
}

const badRequest = (message: string) => Object.assign(new Error(message), { status: 400 });

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Frequent typos of big providers → suggestion */
const DOMAIN_TYPOS: Record<string, string> = {
    "gmial.com": "gmail.com", "gamil.com": "gmail.com", "gmai.com": "gmail.com", "gmail.co": "gmail.com",
    "gmail.con": "gmail.com", "gnail.com": "gmail.com", "gmaill.com": "gmail.com",
    "yaho.com": "yahoo.com", "yahoo.co": "yahoo.com", "yahooo.com": "yahoo.com",
    "hotmal.com": "hotmail.com", "hotmial.com": "hotmail.com", "outlok.com": "outlook.com", "outlook.co": "outlook.com",
    "rediffmal.com": "rediffmail.com",
};

// Domain deliverability results are cached for an hour (domains rarely change)
const domainCache = new Map<string, { ok: boolean; at: number }>();
const DOMAIN_TTL_MS = 60 * 60 * 1000;

const withTimeout = <T>(p: Promise<T>, ms: number) =>
    Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "ETIMEOUT" })), ms))]);

/**
 * Can this domain receive email? MX records (or, per RFC 5321, an A/AAAA fallback).
 * Network problems never block a guest: only a definite "no such domain / no mail server" fails.
 */
const domainAcceptsMail = async (domain: string): Promise<boolean> => {
    const cached = domainCache.get(domain);
    if (cached && Date.now() - cached.at < DOMAIN_TTL_MS) return cached.ok;
    let ok = true;
    try {
        const mx = await withTimeout(dns.resolveMx(domain), 3000);
        ok = mx.length > 0;
    } catch (err: any) {
        if (err.code === "ENOTFOUND") ok = false;
        else if (err.code === "ENODATA") {
            try {
                const a = await withTimeout(dns.resolve4(domain), 3000);
                ok = a.length > 0;
            } catch (e: any) {
                ok = !(e.code === "ENOTFOUND" || e.code === "ENODATA");
            }
        } // ETIMEOUT / ESERVFAIL / offline DNS → give the guest the benefit of the doubt
    }
    domainCache.set(domain, { ok, at: Date.now() });
    return ok;
};

/** Validate and normalise what the guest typed. Throws 400 with a friendly message. */
export const validateGuestIdentity = async (input: unknown): Promise<GuestIdentity> => {
    const raw = (input ?? {}) as Record<string, unknown>;
    const email = String(raw.email ?? "").trim().toLowerCase();
    if (!email) throw badRequest("Please enter your email address to get a table.");
    if (email.length > 254 || !EMAIL_RE.test(email)) throw badRequest("Please enter a valid email address, e.g. name@gmail.com.");

    const domain = email.split("@")[1];
    const suggestion = DOMAIN_TYPOS[domain];
    if (suggestion) throw badRequest(`Did you mean ${email.split("@")[0]}@${suggestion}? Please check your email.`);
    if (!(await domainAcceptsMail(domain))) {
        throw badRequest(`"${domain}" can't receive email. Please use a working email address.`);
    }

    const name = typeof raw.name === "string" ? raw.name.trim().replace(/\s+/g, " ").slice(0, 80) : "";
    return { email, name: name || null, marketingOptIn: raw.marketingOptIn === true };
};

/**
 * Remember who is at the table: upsert the contact, link it to the session (once), count the visit.
 * Opt-in is only ever turned ON here (by the guest's own tick); turning it off happens via unsubscribe.
 */
export const recordGuestVisit = async (tableSessionId: string, identity: GuestIdentity) => {
    const now = new Date();
    const session = await prisma.tableSession.findUnique({ where: { id: tableSessionId }, select: { table: { select: { name: true } } } });
    const tableName = session?.table.name || "the table";
    const contact = await prisma.guestContact.upsert({
        where: { email: identity.email },
        create: {
            email: identity.email,
            name: identity.name ?? null,
            marketingOptIn: !!identity.marketingOptIn,
            optInAt: identity.marketingOptIn ? now : null,
        },
        update: {
            ...(identity.name ? { name: identity.name } : {}),
            ...(identity.marketingOptIn ? { marketingOptIn: true, optInAt: now, optOutAt: null } : {}),
        },
    });

    const existing = await prisma.tableSessionGuest.findUnique({
        where: { tableSessionId_guestContactId: { tableSessionId, guestContactId: contact.id } },
    });
    if (!existing) {
        await prisma.$transaction([
            prisma.tableSessionGuest.create({ data: { tableSessionId, guestContactId: contact.id } }),
            prisma.guestContact.update({
                where: { id: contact.id },
                data: { visitCount: { increment: 1 }, lastVisitAt: now },
            }),
        ]);
        logSessionEventAsync({
            tableSessionId,
            type: "GUEST_CHECKED_IN",
            actor: "GUEST",
            actorName: contact.name || null,
            message: `${contact.name || "Guest"} (${contact.email}) checked in at ${tableName}${contact.visitCount > 0 ? ` · visit #${contact.visitCount + 1}` : " · first visit"}`,
            data: { email: contact.email, name: contact.name, returning: contact.visitCount > 0, marketingOptIn: contact.marketingOptIn },
        });
    }
    return contact;
};

/** Identity from a logged-in customer account (skips the email form) */
export const identityFromUser = (user: any): GuestIdentity | null =>
    user?.email ? { email: String(user.email).toLowerCase(), name: user.fullName || null, marketingOptIn: false } : null;
