import { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Receipt, Send, CheckCircle2, Clock, X, Loader2, Users, RefreshCcw } from 'lucide-react';
import type { LiveSession } from '../../api/sessionApi';
import { orderApi } from '../../api/orderApi';
import { getApiErrorMessage } from '../../api/axiosClient';
import { computeBill, formatCurrency, TAX_RATE } from '../../utils/formatCurrency';

const ago = (iso: string | null | undefined, now: number) => {
  if (!iso) return '';
  const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)}h ${m % 60}m ago`;
};
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * Live queue of tables that asked for the bill. Staff review the itemised bill and send it;
 * it is delivered only to the devices at that table, which can then pay.
 */
export default function BillRequestsPanel({ sessions, now, onChanged }: { sessions: LiveSession[]; now: number; onChanged: () => void }) {
  const [reviewing, setReviewing] = useState<LiveSession | null>(null);
  const [sending, setSending] = useState(false);

  const requests = useMemo(
    () =>
      sessions
        .filter((s) => s.order?.billRequested && s.order.status !== 'COMPLETED' && s.order.status !== 'CANCELLED')
        // Waiting ones first (oldest request first), then the ones already sent
        .sort((a, b) => {
          const sa = a.order!.billSentAt ? 1 : 0;
          const sb = b.order!.billSentAt ? 1 : 0;
          if (sa !== sb) return sa - sb;
          return +new Date(a.order!.billRequestedAt || a.startedAt) - +new Date(b.order!.billRequestedAt || b.startedAt);
        }),
    [sessions]
  );
  const waiting = requests.filter((s) => !s.order!.billSentAt).length;

  const send = async () => {
    if (!reviewing?.order) return;
    setSending(true);
    try {
      await orderApi.sendBill(reviewing.order.id);
      toast.success(`Bill sent to ${reviewing.table.name}`);
      setReviewing(null);
      onChanged();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not send the bill'));
    } finally {
      setSending(false);
    }
  };

  const review = reviewing?.order ? computeBill(reviewing.order.totalAmount) : null;

  return (
    <section className={`rounded-2xl border bg-white ${waiting > 0 ? 'border-violet-300 ring-2 ring-violet-100' : 'border-gray-100'}`}>
      <div className="px-4 py-3 border-b border-gray-50 flex items-center justify-between gap-2">
        <h2 className="text-sm font-black text-gray-800 flex items-center gap-2">
          <Receipt size={16} className="text-violet-600" /> Bill requests
          {waiting > 0 && <span className="px-2 py-0.5 rounded-full bg-violet-600 text-white text-[10px] font-black animate-pulse">{waiting} waiting</span>}
        </h2>
        <p className="text-[11px] text-gray-400 hidden sm:block">Only the table that asked receives its bill</p>
      </div>

      {requests.length === 0 ? (
        <p className="px-4 py-5 text-xs text-gray-400">No bill requests right now. They appear here the moment a table asks.</p>
      ) : (
        <ul className="divide-y divide-gray-50">
          {requests.map((s) => {
            const o = s.order!;
            const { total } = computeBill(o.totalAmount);
            const sent = !!o.billSentAt;
            const guest = s.guests?.[0];
            return (
              <li key={s.id} className="px-4 py-3 flex flex-wrap items-center gap-3">
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${sent ? 'bg-emerald-50 text-emerald-600' : 'bg-violet-50 text-violet-600'}`}>
                  {sent ? <CheckCircle2 size={18} /> : <Receipt size={18} />}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-black text-gray-900 text-sm">{s.table.name}</p>
                  <p className="text-[11px] text-gray-500 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                    <span className="flex items-center gap-1"><Clock size={11} /> asked {ago(o.billRequestedAt, now) || 'recently'}</span>
                    <span>{o.itemCount} item{o.itemCount === 1 ? '' : 's'}</span>
                    {guest && <span className="flex items-center gap-1 truncate"><Users size={11} /> {guest.name || guest.email}</span>}
                  </p>
                  {sent && (
                    <p className="text-[11px] font-semibold text-emerald-700 mt-0.5">
                      Sent at {clock(o.billSentAt!)}{o.billSentBy ? ` by ${o.billSentBy}` : ''} · waiting for payment
                    </p>
                  )}
                </div>
                <span className="text-base font-black text-gray-900">{formatCurrency(total)}</span>
                <button
                  onClick={() => setReviewing(s)}
                  className={`px-3 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 transition active:scale-95 ${
                    sent ? 'bg-gray-100 text-gray-700 hover:bg-gray-200' : 'bg-violet-600 text-white hover:bg-violet-700 shadow-md shadow-violet-500/25'
                  }`}
                >
                  {sent ? <><RefreshCcw size={13} /> Resend</> : <><Send size={13} /> Review & send</>}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {/* Review & send */}
      {reviewing?.order && review && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={() => !sending && setReviewing(null)}>
          <div role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 border-b flex items-center justify-between">
              <div>
                <h3 className="font-black text-gray-900">Bill for {reviewing.table.name}</h3>
                <p className="text-xs text-gray-500">Check the items, then send it to this table only.</p>
              </div>
              <button onClick={() => setReviewing(null)} disabled={sending} aria-label="Close" className="p-2 rounded-full hover:bg-gray-100"><X size={18} /></button>
            </div>
            <div className="p-5 overflow-y-auto">
              <ul className="space-y-2 text-sm">
                {reviewing.order.items.map((it) => (
                  <li key={it.id} className="flex justify-between gap-3">
                    <span className="text-gray-700">{it.quantity} × {it.menuItem.name}</span>
                    <span className="font-semibold text-gray-900">{formatCurrency(it.price * it.quantity)}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-4 pt-3 border-t border-dashed space-y-1.5 text-sm">
                <div className="flex justify-between text-gray-600"><span>Subtotal</span><span>{formatCurrency(review.subtotal)}</span></div>
                <div className="flex justify-between text-gray-600"><span>GST ({+(TAX_RATE * 100).toFixed(2)}%)</span><span>{formatCurrency(review.tax)}</span></div>
                <div className="flex justify-between text-lg font-black text-gray-900 pt-1"><span>Total</span><span>{formatCurrency(review.total)}</span></div>
              </div>
              <p className="mt-4 text-[11px] text-gray-500 bg-gray-50 rounded-xl p-3">
                The bill appears on the phones at {reviewing.table.name} straight away. They can then pay online or at the table. If more dishes are added, the bill is withdrawn and you send a fresh one.
              </p>
            </div>
            <div className="p-4 border-t">
              <button
                onClick={send}
                disabled={sending}
                className="w-full py-3.5 rounded-2xl bg-violet-600 hover:bg-violet-700 text-white font-black flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {sending ? <Loader2 size={18} className="animate-spin" /> : <Send size={16} />}
                {sending ? 'Sending…' : `Confirm & send ${formatCurrency(review.total)} to ${reviewing.table.name}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
