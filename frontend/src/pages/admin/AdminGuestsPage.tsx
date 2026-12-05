import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Mail, Download, Search, Send, Users, BellRing, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react';
import { guestsApi, GuestListResponse, OfferResult } from '../../api/guestsApi';
import { getApiErrorMessage } from '../../api/axiosClient';
import { useAuthStore } from '../../store/useAuthStore';
import { useDebounce } from '../../hooks/useDebounce';
import { LOCALE } from '../../utils/formatCurrency';

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

/**
 * Guests who checked in with their email, and offer emails to the ones who opted in.
 */
export default function AdminGuestsPage() {
  const adminEmail = useAuthStore((s) => s.user?.email) || '';
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 350);
  const [filter, setFilter] = useState<'all' | 'true' | 'false'>('all');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<GuestListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // Offer composer
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [testTo, setTestTo] = useState(adminEmail);
  const [sending, setSending] = useState<'test' | 'all' | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [sendResult, setSendResult] = useState<OfferResult | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await guestsApi.list({
        search: debouncedSearch || undefined,
        optIn: filter === 'all' ? undefined : filter,
        page,
        limit: 25,
      });
      setResult(res);
      setError(null);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not load guests'));
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, filter, page]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => setPage(1), [debouncedSearch, filter]);

  const optedIn = result?.summary.optedIn ?? 0;
  const formValid = subject.trim().length >= 3 && message.trim().length >= 10;

  const exportCsv = async () => {
    setExporting(true);
    try {
      await guestsApi.exportCsv();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Export failed'));
    } finally {
      setExporting(false);
    }
  };

  const send = async (mode: 'test' | 'all') => {
    if (!formValid) return;
    if (mode === 'all' && !confirmAll) {
      setConfirmAll(true);
      return;
    }
    setSending(mode);
    setSendResult(null);
    setSendError(null);
    try {
      const res = await guestsApi.sendOffer({ subject: subject.trim(), message: message.trim(), testTo: mode === 'test' ? testTo : undefined });
      setSendResult(res);
      toast.success(mode === 'test' ? `Test sent to ${testTo}` : `Offer sent to ${res.sent} guest${res.sent === 1 ? '' : 's'}`);
    } catch (err) {
      setSendError(getApiErrorMessage(err, 'Could not send the offer'));
    } finally {
      setSending(null);
      setConfirmAll(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-gray-800 tracking-tight flex items-center gap-2">
            <Users className="text-orange-500" size={24} /> Guests &amp; Offers
          </h1>
          <p className="text-sm text-gray-500 font-medium mt-1">Everyone who checked in with their email, and offers for those who asked for them.</p>
        </div>
        <button onClick={exportCsv} disabled={exporting} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-gray-200 bg-white text-sm font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-60">
          {exporting ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />} Export CSV
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        <div className="p-4 rounded-2xl border border-gray-100 bg-white">
          <p className="text-xs font-semibold text-gray-500 flex items-center gap-1.5"><Users size={14} /> Guests</p>
          <p className="mt-1 text-2xl font-black text-gray-900">{result?.summary.total ?? '—'}</p>
        </div>
        <div className="p-4 rounded-2xl border border-gray-100 bg-white">
          <p className="text-xs font-semibold text-gray-500 flex items-center gap-1.5"><BellRing size={14} /> Opted in to offers</p>
          <p className="mt-1 text-2xl font-black text-gray-900">{result ? optedIn : '—'}</p>
        </div>
        <div className="p-4 rounded-2xl border border-gray-100 bg-white col-span-2 lg:col-span-1">
          <p className="text-xs font-semibold text-gray-500">Opt-in rate</p>
          <p className="mt-1 text-2xl font-black text-gray-900">
            {result && result.summary.total > 0 ? `${Math.round((optedIn / result.summary.total) * 100)}%` : '—'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_380px] gap-6 items-start">
        {/* Guest list */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-gray-50 flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or email" className="w-full pl-9 pr-3 py-2 rounded-xl bg-gray-50 border border-gray-100 text-sm outline-none focus:border-orange-300" />
            </div>
            <select value={filter} onChange={(e) => setFilter(e.target.value as any)} className="px-3 py-2 rounded-xl bg-gray-50 border border-gray-100 text-sm font-semibold text-gray-700">
              <option value="all">All guests</option>
              <option value="true">Opted in</option>
              <option value="false">Not opted in</option>
            </select>
          </div>

          {loading && !result ? (
            <div className="py-16 flex justify-center text-gray-400"><Loader2 className="animate-spin" /></div>
          ) : error ? (
            <div className="py-12 text-center">
              <p className="text-red-600 font-semibold text-sm">{error}</p>
              <button onClick={load} className="mt-2 text-sm font-bold text-orange-600">Try again</button>
            </div>
          ) : result && result.data.length === 0 ? (
            <div className="py-14 text-center">
              <Mail className="mx-auto text-gray-300" size={36} />
              <p className="mt-2 font-bold text-gray-700">{debouncedSearch || filter !== 'all' ? 'No guests match' : 'No guests yet'}</p>
              <p className="text-sm text-gray-500">Guests appear here when they check in with their email.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-[11px] uppercase tracking-wider text-gray-500">
                  <tr>
                    <th className="text-left px-4 py-2.5">Guest</th>
                    <th className="text-left px-4 py-2.5">Visits</th>
                    <th className="text-left px-4 py-2.5">Last visit</th>
                    <th className="text-left px-4 py-2.5">Offers</th>
                  </tr>
                </thead>
                <tbody>
                  {result?.data.map((g) => (
                    <tr key={g.id} className="border-t border-gray-50">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-gray-900">{g.name || '—'}</p>
                        <p className="text-xs text-gray-500">{g.email}</p>
                      </td>
                      <td className="px-4 py-3 font-semibold">{g.visitCount}</td>
                      <td className="px-4 py-3 text-gray-600">{fmtDate(g.lastVisitAt)}</td>
                      <td className="px-4 py-3">
                        {g.marketingOptIn ? (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">Subscribed</span>
                        ) : g.optOutAt ? (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">Unsubscribed</span>
                        ) : (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-gray-50 text-gray-400">No</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {result && result.pagination.totalPages > 1 && (
            <div className="px-4 py-3 border-t border-gray-50 flex items-center justify-between text-sm">
              <span className="text-gray-500">Page {result.pagination.page} of {result.pagination.totalPages}</span>
              <div className="flex gap-2">
                <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="px-3 py-1.5 rounded-lg border border-gray-200 font-semibold disabled:opacity-40">Previous</button>
                <button disabled={page >= result.pagination.totalPages} onClick={() => setPage((p) => p + 1)} className="px-3 py-1.5 rounded-lg border border-gray-200 font-semibold disabled:opacity-40">Next</button>
              </div>
            </div>
          )}
        </div>

        {/* Offer composer */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 xl:sticky xl:top-4">
          <h2 className="font-black text-gray-900 flex items-center gap-2"><Send size={18} className="text-orange-500" /> Send an offer</h2>
          <p className="text-xs text-gray-500 mt-1">Goes only to the {optedIn} guest{optedIn === 1 ? '' : 's'} who opted in. Every email includes an unsubscribe link.</p>

          <label className="block mt-4">
            <span className="text-xs font-semibold text-gray-700">Subject</span>
            <input value={subject} maxLength={150} onChange={(e) => { setSubject(e.target.value); setConfirmAll(false); }} placeholder="Weekend special: 20% off all biryanis" className="mt-1 w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm outline-none focus:border-orange-400" />
          </label>
          <label className="block mt-3">
            <span className="text-xs font-semibold text-gray-700">Message</span>
            <textarea value={message} maxLength={5000} rows={7} onChange={(e) => { setMessage(e.target.value); setConfirmAll(false); }} placeholder={'Show this email at the table this Saturday and Sunday to get 20% off any biryani.\n\nSee you soon!'} className="mt-1 w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm outline-none focus:border-orange-400 resize-y" />
            <span className="text-[11px] text-gray-400">{message.length}/5000</span>
          </label>

          <div className="mt-3 p-3 rounded-xl bg-gray-50 border border-gray-100">
            <span className="text-xs font-semibold text-gray-700">Send a test first</span>
            <div className="mt-1.5 flex gap-2">
              <input value={testTo} onChange={(e) => setTestTo(e.target.value)} type="email" placeholder="you@restaurant.com" className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-gray-200 text-sm bg-white" />
              <button onClick={() => send('test')} disabled={!formValid || !testTo || !!sending} className="px-3 py-2 rounded-lg border border-gray-300 bg-white text-sm font-bold text-gray-700 hover:bg-gray-100 disabled:opacity-50 flex items-center gap-1.5">
                {sending === 'test' && <Loader2 size={14} className="animate-spin" />} Test
              </button>
            </div>
          </div>

          <button
            onClick={() => send('all')}
            disabled={!formValid || optedIn === 0 || !!sending}
            className={`mt-4 w-full py-3 rounded-xl text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-50 ${confirmAll ? 'bg-orange-600 hover:bg-orange-700 text-white' : 'bg-gray-900 hover:bg-black text-white'}`}
          >
            {sending === 'all' ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
            {confirmAll ? `Confirm: send to ${optedIn} guest${optedIn === 1 ? '' : 's'}` : `Send to ${optedIn} opted-in guest${optedIn === 1 ? '' : 's'}`}
          </button>
          {confirmAll && <button onClick={() => setConfirmAll(false)} className="mt-2 w-full text-xs text-gray-500 font-semibold">Cancel</button>}

          {sendResult && (
            <p className="mt-3 text-sm text-emerald-700 bg-emerald-50 rounded-xl px-3 py-2 flex items-start gap-2">
              <CheckCircle2 size={16} className="mt-0.5 flex-shrink-0" />
              {sendResult.mode === 'test' ? 'Test email sent. Check the inbox (and spam folder).' : `Sent ${sendResult.sent} of ${sendResult.recipients}${sendResult.failed ? `, ${sendResult.failed} failed` : ''}.`}
            </p>
          )}
          {sendError && (
            <p className="mt-3 text-sm text-red-700 bg-red-50 rounded-xl px-3 py-2 flex items-start gap-2">
              <AlertTriangle size={16} className="mt-0.5 flex-shrink-0" /> {sendError}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
