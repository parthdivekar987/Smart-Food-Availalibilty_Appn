import React, { useEffect, useRef, useState } from 'react';
import { Mail, User, Loader2, ShieldCheck, X } from 'lucide-react';
import { GuestIdentity, useGuestProfileStore } from '../../store/useGuestProfileStore';

interface Props {
  /** What happens after the details are confirmed (e.g. open scanner, start session) */
  onConfirm: (identity: GuestIdentity) => Promise<void> | void;
  onCancel?: () => void;
  /** Error from the server (e.g. email domain can't receive mail) */
  serverError?: string | null;
  title?: string;
  actionLabel?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Step 1 of dining: the guest gives a working email (required) and optionally opts in to offers.
 * Remembers details on this phone so returning guests only tap Continue.
 */
export const GuestCheckInModal: React.FC<Props> = ({ onConfirm, onCancel, serverError, title, actionLabel }) => {
  const saved = useGuestProfileStore();
  const [email, setEmail] = useState(saved.email || '');
  const [name, setName] = useState(saved.name || '');
  const [optIn, setOptIn] = useState(!!saved.marketingOptIn);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => setError(serverError || null), [serverError]);
  useEffect(() => {
    if (!saved.email) emailRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!EMAIL_RE.test(cleanEmail)) {
      setError('Please enter a valid email address, e.g. name@gmail.com.');
      emailRef.current?.focus();
      return;
    }
    const identity: GuestIdentity = { email: cleanEmail, name: name.trim() || undefined, marketingOptIn: optIn };
    setError(null);
    setBusy(true);
    try {
      saved.saveIdentity(identity);
      await onConfirm(identity);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <form
        onSubmit={submit}
        role="dialog"
        aria-modal="true"
        aria-labelledby="checkin-title"
        className="w-full sm:max-w-md bg-white text-gray-900 rounded-t-3xl sm:rounded-3xl shadow-2xl p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-orange-600">Welcome</p>
            <h2 id="checkin-title" className="text-xl font-bold mt-0.5">{title || 'Check in to your table'}</h2>
            <p className="text-sm text-gray-500 mt-1">Enter your email to get a table and start ordering.</p>
          </div>
          {onCancel && (
            <button type="button" onClick={onCancel} aria-label="Close" className="p-2 -mr-2 rounded-full hover:bg-gray-100 text-gray-500">
              <X size={18} />
            </button>
          )}
        </div>

        <label className="block mt-5">
          <span className="text-xs font-semibold text-gray-700">Email address *</span>
          <div className="mt-1 relative">
            <Mail size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              ref={emailRef}
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@gmail.com"
              aria-invalid={!!error}
              className="w-full pl-9 pr-3 py-3 rounded-xl border border-gray-200 text-[15px] outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
            />
          </div>
        </label>

        <label className="block mt-3">
          <span className="text-xs font-semibold text-gray-700">Name (optional)</span>
          <div className="mt-1 relative">
            <User size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              autoComplete="given-name"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
              placeholder="So we can greet you"
              className="w-full pl-9 pr-3 py-3 rounded-xl border border-gray-200 text-[15px] outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
            />
          </div>
        </label>

        <label className="mt-4 flex items-start gap-3 p-3 rounded-xl bg-orange-50/70 border border-orange-100 cursor-pointer">
          <input
            type="checkbox"
            checked={optIn}
            onChange={(e) => setOptIn(e.target.checked)}
            className="mt-0.5 w-4 h-4 accent-orange-600 flex-shrink-0"
          />
          <span className="text-sm text-gray-700">
            <b>Send me offers and discounts</b> by email. You can unsubscribe at any time.
          </span>
        </label>

        {error && (
          <p role="alert" className="mt-3 text-sm text-red-600 bg-red-50 border border-red-100 rounded-xl px-3 py-2">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="mt-5 w-full py-3.5 rounded-xl bg-gray-900 hover:bg-black disabled:bg-gray-400 text-white font-semibold flex items-center justify-center gap-2"
        >
          {busy && <Loader2 size={16} className="animate-spin" />}
          {actionLabel || 'Continue'}
        </button>

        <p className="mt-3 text-[11px] text-gray-400 flex items-center justify-center gap-1.5">
          <ShieldCheck size={12} /> We never share your email. Offers only if you tick the box.
        </p>
      </form>
    </div>
  );
};

export default GuestCheckInModal;
