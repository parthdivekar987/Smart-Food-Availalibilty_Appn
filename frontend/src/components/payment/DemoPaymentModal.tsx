import { useState } from 'react';
import { motion } from 'framer-motion';
import { QRCodeSVG } from 'qrcode.react';
import { X, Smartphone, CreditCard, Landmark, ShieldCheck, Loader2, CheckCircle2, AlertCircle, FlaskConical } from 'lucide-react';
import { paymentApi } from '../../api/paymentApi';
import { getApiErrorMessage } from '../../api/axiosClient';
import { formatCurrency } from '../../utils/formatCurrency';
import { BRAND, BrandMark } from '../brand/BrandLogo';

type Method = 'UPI' | 'CARD' | 'NETBANKING';
type Stage = 'form' | 'processing' | 'success' | 'failed';

interface DemoPaymentModalProps {
  orderId: string;
  amount: number;
  tableName?: string;
  onClose: () => void;
  onSuccess: () => void;
}

const BANKS = ['State Bank of India', 'HDFC Bank', 'ICICI Bank', 'Axis Bank', 'Kotak Mahindra Bank'];
const UPI_APPS = ['GPay', 'PhonePe', 'Paytm', 'BHIM'];
const isValidUpi = (v: string) => /^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(v.trim());

/**
 * Demo checkout (DEMO_PAYMENTS=true on the server). Looks and behaves like a real gateway
 * checkout but no money moves: the server marks the bill paid with method DEMO.
 * Type a UPI ID starting with "fail" (e.g. failure@upi) to try the failure screen.
 */
export default function DemoPaymentModal({ orderId, amount, tableName, onClose, onSuccess }: DemoPaymentModalProps) {
  const [method, setMethod] = useState<Method>('UPI');
  const [upiId, setUpiId] = useState('success@upi');
  const [showQr, setShowQr] = useState(false);
  const [card, setCard] = useState({ number: '4111 1111 1111 1111', expiry: '12/30', cvv: '123' });
  const [bank, setBank] = useState(BANKS[0]);
  const [stage, setStage] = useState<Stage>('form');
  const [error, setError] = useState('');
  const [reference, setReference] = useState('');

  const canPay =
    method === 'UPI' ? showQr || isValidUpi(upiId) : method === 'CARD' ? card.number.replace(/\s/g, '').length >= 12 && card.cvv.length >= 3 : !!bank;

  const pay = async () => {
    if (!canPay) return;
    setStage('processing');
    setError('');
    // Feel of a real approval step ("approve in your UPI app")
    await new Promise((r) => setTimeout(r, method === 'UPI' ? 2200 : 1500));
    try {
      await paymentApi.payDemo({ orderId, method, upiId: method === 'UPI' && !showQr ? upiId : undefined });
      setReference(`DEMO${Date.now().toString(36).toUpperCase()}`);
      setStage('success');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Payment failed. Please try again.'));
      setStage('failed');
    }
  };

  const tabs: { id: Method; label: string; icon: React.ReactNode }[] = [
    { id: 'UPI', label: 'UPI', icon: <Smartphone size={15} /> },
    { id: 'CARD', label: 'Card', icon: <CreditCard size={15} /> },
    { id: 'NETBANKING', label: 'Net banking', icon: <Landmark size={15} /> },
  ];

  return (
    <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <motion.div
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-[#0b0d14] to-[#1a1206] text-white px-5 py-4 flex items-center gap-3">
          <BrandMark size={34} />
          <div className="flex-1 min-w-0">
            <p className="font-black leading-tight">{BRAND.name}</p>
            <p className="text-[11px] text-white/60 truncate">Bill for {tableName || 'your table'}</p>
          </div>
          <div className="text-right">
            <p className="text-[10px] uppercase tracking-wider text-white/50">Amount</p>
            <p className="text-lg font-black text-amber-300">{formatCurrency(amount)}</p>
          </div>
          {stage !== 'processing' && (
            <button onClick={onClose} aria-label="Close" className="ml-1 p-1.5 rounded-full bg-white/10 hover:bg-white/20">
              <X size={16} />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 bg-amber-50 border-b border-amber-100 px-5 py-2 text-[11px] font-semibold text-amber-800">
          <FlaskConical size={13} /> Demo mode: no real money is charged.
        </div>

        <div className="p-5 overflow-y-auto">
          {stage === 'form' && (
            <>
              <div className="grid grid-cols-3 gap-2 mb-5">
                {tabs.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setMethod(t.id)}
                    className={`py-2.5 rounded-xl text-xs font-bold flex flex-col items-center gap-1 border transition-all ${
                      method === t.id ? 'border-orange-500 bg-orange-50 text-orange-700' : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    {t.icon}
                    {t.label}
                  </button>
                ))}
              </div>

              {method === 'UPI' && (
                <div className="space-y-4">
                  <div className="flex gap-2">
                    {UPI_APPS.map((app) => (
                      <button
                        key={app}
                        onClick={() => { setShowQr(false); setUpiId(`success@${app.toLowerCase()}`); }}
                        className="flex-1 py-2 rounded-xl border border-gray-200 text-[11px] font-bold text-gray-700 hover:border-orange-300 hover:bg-orange-50"
                      >
                        {app}
                      </button>
                    ))}
                  </div>
                  {!showQr ? (
                    <label className="block">
                      <span className="text-xs font-bold text-gray-600">UPI ID</span>
                      <input
                        value={upiId}
                        onChange={(e) => setUpiId(e.target.value)}
                        placeholder="name@bank"
                        className="mt-1 w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:ring-2 focus:ring-orange-500 outline-none"
                      />
                      <span className="mt-1 block text-[11px] text-gray-400">Tip: an ID starting with "fail" (e.g. failure@upi) shows a failed payment.</span>
                    </label>
                  ) : (
                    <div className="flex flex-col items-center gap-2 py-2">
                      <div className="p-3 bg-white border border-gray-200 rounded-2xl">
                        <QRCodeSVG value={`upi://pay?pa=demo@tablely&pn=${encodeURIComponent(BRAND.name)}&am=${amount}&cu=INR&tn=DEMO`} size={150} />
                      </div>
                      <p className="text-[11px] text-gray-500 text-center">Demo QR: scanning it won't charge anything. Tap Pay to simulate the approval.</p>
                    </div>
                  )}
                  <button onClick={() => setShowQr((v) => !v)} className="text-xs font-bold text-orange-600 hover:underline">
                    {showQr ? 'Enter a UPI ID instead' : 'Show UPI QR code instead'}
                  </button>
                </div>
              )}

              {method === 'CARD' && (
                <div className="space-y-3">
                  <label className="block">
                    <span className="text-xs font-bold text-gray-600">Card number</span>
                    <input
                      inputMode="numeric"
                      value={card.number}
                      onChange={(e) => setCard({ ...card, number: e.target.value.replace(/[^\d ]/g, '').slice(0, 23) })}
                      className="mt-1 w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm tracking-wider focus:ring-2 focus:ring-orange-500 outline-none"
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="text-xs font-bold text-gray-600">Expiry</span>
                      <input
                        value={card.expiry}
                        onChange={(e) => setCard({ ...card, expiry: e.target.value.slice(0, 5) })}
                        placeholder="MM/YY"
                        className="mt-1 w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:ring-2 focus:ring-orange-500 outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs font-bold text-gray-600">CVV</span>
                      <input
                        type="password"
                        inputMode="numeric"
                        value={card.cvv}
                        onChange={(e) => setCard({ ...card, cvv: e.target.value.replace(/\D/g, '').slice(0, 4) })}
                        className="mt-1 w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:ring-2 focus:ring-orange-500 outline-none"
                      />
                    </label>
                  </div>
                  <p className="text-[11px] text-gray-400">Pre-filled with a demo card. Don't enter a real card here.</p>
                </div>
              )}

              {method === 'NETBANKING' && (
                <div className="grid grid-cols-1 gap-2">
                  {BANKS.map((b) => (
                    <button
                      key={b}
                      onClick={() => setBank(b)}
                      className={`text-left px-3 py-2.5 rounded-xl border text-sm font-semibold ${
                        bank === b ? 'border-orange-500 bg-orange-50 text-orange-700' : 'border-gray-200 text-gray-700 hover:bg-gray-50'
                      }`}
                    >
                      {b}
                    </button>
                  ))}
                </div>
              )}

              <button
                onClick={pay}
                disabled={!canPay}
                className="mt-6 w-full py-3.5 rounded-2xl bg-gradient-to-r from-orange-500 to-red-500 text-white font-black shadow-lg shadow-orange-500/25 active:scale-[0.98] transition disabled:opacity-50"
              >
                Pay {formatCurrency(amount)}
              </button>
              <p className="mt-3 flex items-center justify-center gap-1.5 text-[11px] text-gray-400">
                <ShieldCheck size={13} /> Secure checkout (demo)
              </p>
            </>
          )}

          {stage === 'processing' && (
            <div className="py-12 flex flex-col items-center text-center gap-3">
              <Loader2 size={40} className="text-orange-500 animate-spin" />
              <p className="font-black text-gray-900">{method === 'UPI' ? 'Waiting for approval in your UPI app…' : 'Processing payment…'}</p>
              <p className="text-xs text-gray-500">Please don't close this window.</p>
            </div>
          )}

          {stage === 'success' && (
            <div className="py-8 flex flex-col items-center text-center gap-3">
              <motion.div initial={{ scale: 0.5 }} animate={{ scale: 1 }} className="w-16 h-16 rounded-full bg-emerald-100 flex items-center justify-center">
                <CheckCircle2 size={38} className="text-emerald-600" />
              </motion.div>
              <p className="text-lg font-black text-gray-900">Payment successful</p>
              <p className="text-sm text-gray-600">{formatCurrency(amount)} paid by {method === 'NETBANKING' ? bank : method === 'CARD' ? 'card' : 'UPI'}</p>
              <p className="text-[11px] text-gray-400">Reference: {reference}</p>
              <button onClick={onSuccess} className="mt-3 w-full py-3 rounded-2xl bg-gray-900 text-white font-black">
                Done
              </button>
            </div>
          )}

          {stage === 'failed' && (
            <div className="py-8 flex flex-col items-center text-center gap-3">
              <div className="w-16 h-16 rounded-full bg-red-100 flex items-center justify-center">
                <AlertCircle size={36} className="text-red-600" />
              </div>
              <p className="text-lg font-black text-gray-900">Payment failed</p>
              <p className="text-sm text-gray-600">{error}</p>
              <button
                onClick={() => { setStage('form'); if (/^fail/i.test(upiId)) setUpiId('success@upi'); }}
                className="mt-3 w-full py-3 rounded-2xl bg-orange-500 text-white font-black"
              >
                Try again
              </button>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}
