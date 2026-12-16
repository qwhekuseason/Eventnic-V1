// @ts-nocheck
import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { getFirestore, doc, getDoc, setDoc, updateDoc, addDoc, collection, query, where, orderBy, getDocs } from 'firebase/firestore';
import { app } from '../config/firebase';
import { motion } from 'framer-motion';

const defaultSettings = {
  deductionFeePercent: 2.5,
  baseVotePrice: 50,
  vendorListingFee: 50,
};

const formatCurrency = (value) => `GH₵ ${Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const GHANA_BANKS = [
  'GCB Bank',
  'Ecobank Ghana',
  'Stanbic Bank',
  'Absa Bank Ghana',
  'Fidelity Bank Ghana',
  'Zenith Bank Ghana',
  'Standard Chartered',
  'CalBank',
  'Access Bank Ghana',
  'Agricultural Development Bank (ADB)',
];

export default function PayoutSettingsEventnic() {
  const { user, login } = useAuth();
  const [activeTab, setActiveTab] = useState<'methods' | 'withdraw' | 'history' | 'platform'>('methods');
  const [platformSettings, setPlatformSettings] = useState(defaultSettings);
  const [, setSettingsLoading] = useState(true);
  const [savingPlatform, setSavingPlatform] = useState(false);
  const [platformMessage, setPlatformMessage] = useState('');
  
  // Payout Method form
  const [payoutType, setPayoutType] = useState(user?.payoutSettings?.type || 'momo');
  const [momoProvider, setMomoProvider] = useState(user?.payoutSettings?.momoProvider || 'MTN');
  const [accountNumber, setAccountNumber] = useState(user?.payoutSettings?.accountNumber || '');
  const [accountName, setAccountName] = useState(user?.payoutSettings?.accountName || '');
  const [bankName, setBankName] = useState(user?.payoutSettings?.bankName || GHANA_BANKS[0]);
  const [savingPayoutMethod, setSavingPayoutMethod] = useState(false);
  const [payoutMethodMessage, setPayoutMethodMessage] = useState('');

  // Withdrawal form
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawMessage, setWithdrawMessage] = useState('');
  const [requests, setRequests] = useState([]);
  const [, setRequestsLoading] = useState(true);
  const [processingRequest, setProcessingRequest] = useState(false);
  const [adminRequests, setAdminRequests] = useState([]);
  const db = getFirestore(app);

  useEffect(() => {
    const loadSettings = async () => {
      try {
        const docRef = doc(db, 'platformSettings', 'finance');
        const snap = await getDoc(docRef);
        if (snap.exists()) {
          const data = snap.data();
          setPlatformSettings({
            deductionFeePercent: Number(data.deductionFeePercent) || defaultSettings.deductionFeePercent,
            baseVotePrice: Number(data.baseVotePrice) || defaultSettings.baseVotePrice,
            // 0 is a valid choice here (free listings), so don't fall back on falsy values.
            vendorListingFee: Number.isFinite(Number(data.vendorListingFee)) && data.vendorListingFee !== undefined ? Number(data.vendorListingFee) : defaultSettings.vendorListingFee,
          });
        }
      } catch (err) {
        console.error('Failed to load platform settings:', err);
      } finally {
        setSettingsLoading(false);
      }
    };

    loadSettings();
  }, [db]);

  useEffect(() => {
    if (user?.payoutSettings) {
      setPayoutType(user.payoutSettings.type || 'momo');
      setMomoProvider(user.payoutSettings.momoProvider || 'MTN');
      setAccountNumber(user.payoutSettings.accountNumber || '');
      setAccountName(user.payoutSettings.accountName || '');
      setBankName(user.payoutSettings.bankName || GHANA_BANKS[0]);
    }
  }, [user]);

  useEffect(() => {
    const loadRequests = async () => {
      if (!user) return;
      try {
        const requestsRef = collection(db, 'withdrawalRequests');
        const q = user.role === 'ADMIN'
          ? query(requestsRef, orderBy('requestedAt', 'desc'))
          : query(requestsRef, where('userId', '==', user.id), orderBy('requestedAt', 'desc'));
        const snap = await getDocs(q);
        const rows = snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }));
        if (user.role === 'ADMIN') {
          setAdminRequests(rows);
        } else {
          setRequests(rows);
        }
      } catch (err) {
        console.error('Failed to load withdrawal requests:', err);
      } finally {
        setRequestsLoading(false);
      }
    };

    loadRequests();
  }, [db, user]);

  const savePayoutMethod = async (e) => {
    e.preventDefault();
    if (!user) return;
    if (!accountNumber.trim() || !accountName.trim()) {
      setPayoutMethodMessage('Please fill in both account number and account name.');
      return;
    }

    setSavingPayoutMethod(true);
    setPayoutMethodMessage('');
    try {
      const payoutSettings = {
        type: payoutType,
        momoProvider: payoutType === 'momo' ? momoProvider : null,
        bankName: payoutType === 'bank' ? bankName : null,
        accountNumber: accountNumber.trim(),
        accountName: accountName.trim(),
        updatedAt: Date.now(),
      };

      const userRef = doc(db, 'users', user.id);
      await updateDoc(userRef, { payoutSettings });
      login({ ...user, payoutSettings });
      setPayoutMethodMessage('Payout destination saved successfully!');
      setTimeout(() => setPayoutMethodMessage(''), 4000);
    } catch (err) {
      console.error('Failed to save payout method:', err);
      setPayoutMethodMessage('Failed to save payout destination. Please try again.');
    } finally {
      setSavingPayoutMethod(false);
    }
  };

  const savePlatform = async (event) => {
    event.preventDefault();
    if (!user || user.role !== 'ADMIN') return;

    setSavingPlatform(true);
    setPlatformMessage('');
    try {
      const docRef = doc(db, 'platformSettings', 'finance');
      await setDoc(docRef, {
        deductionFeePercent: Number(platformSettings.deductionFeePercent),
        baseVotePrice: Number(platformSettings.baseVotePrice),
        vendorListingFee: Math.max(0, Number(platformSettings.vendorListingFee) || 0),
      }, { merge: true });
      setPlatformMessage('Platform finance settings updated successfully.');
      setTimeout(() => setPlatformMessage(''), 4000);
    } catch (err) {
      console.error('Failed to save platform settings:', err);
      setPlatformMessage('Unable to save settings.');
    } finally {
      setSavingPlatform(false);
    }
  };

  const submitWithdrawal = async (event) => {
    event.preventDefault();
    if (!user) return;

    if (!user.payoutSettings?.accountNumber) {
      setWithdrawMessage('Please configure your Payout Method first.');
      setActiveTab('methods');
      return;
    }

    const amount = Number(withdrawAmount);
    if (!amount || amount <= 0) {
      setWithdrawMessage('Enter a valid withdrawal amount.');
      return;
    }
    if (amount > (user.balance || 0)) {
      setWithdrawMessage('Withdrawal amount cannot exceed your available balance.');
      return;
    }

    setProcessingRequest(true);
    setWithdrawMessage('');
    try {
      await addDoc(collection(db, 'withdrawalRequests'), {
        userId: user.id,
        organizerName: user.name || user.email,
        amount,
        payoutMethod: user.payoutSettings,
        status: 'PENDING',
        requestedAt: Date.now(),
      });
      setWithdrawMessage('Withdrawal request submitted! Administration will review shortly.');
      setWithdrawAmount('');
      const snap = await getDocs(query(collection(db, 'withdrawalRequests'), where('userId', '==', user.id), orderBy('requestedAt', 'desc')));
      setRequests(snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() })));
    } catch (err) {
      console.error('Failed to create withdrawal request:', err);
      setWithdrawMessage('Unable to create withdrawal request.');
    } finally {
      setProcessingRequest(false);
    }
  };

  const updateRequestStatus = async (requestId, status) => {
    if (!user || user.role !== 'ADMIN') return;
    setProcessingRequest(true);
    try {
      const reqRef = doc(db, 'withdrawalRequests', requestId);
      await updateDoc(reqRef, { status, processedAt: Date.now() });

      if (status === 'APPROVED') {
        const reqSnap = await getDoc(reqRef);
        const reqData = reqSnap.data();
        if (reqData?.userId) {
          const userRef = doc(db, 'users', reqData.userId);
          const userSnap = await getDoc(userRef);
          if (userSnap.exists()) {
            const currentBalance = Number(userSnap.data().balance || 0);
            const newBalance = Math.max(0, currentBalance - Number(reqData.amount || 0));
            await updateDoc(userRef, { balance: newBalance });
          }
        }
      }

      const snap = await getDocs(query(collection(db, 'withdrawalRequests'), orderBy('requestedAt', 'desc')));
      setAdminRequests(snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() })));
    } catch (err) {
      console.error('Failed to update withdrawal request:', err);
    } finally {
      setProcessingRequest(false);
    }
  };

  if (!user) {
    return (
      <main className="max-w-container-max mx-auto px-margin pt-lg md:pt-xl pb-xxl text-center min-h-[60vh] flex flex-col items-center justify-center">
        <h1 className="text-[26px] sm:text-[30px] font-bold text-on-surface leading-tight mb-sm">Not Signed In</h1>
        <p className="text-secondary max-w-[28rem] mx-auto mb-xl">Please sign in to access your financial and payout settings.</p>
        <Link to="/login" className="bg-primary text-white px-xl py-md rounded-xl font-bold">Sign In</Link>
      </main>
    );
  }

  const hasPayoutConfigured = Boolean(user?.payoutSettings?.accountNumber);

  return (
    <main className="pt-lg md:pt-xl pb-xxl">
      <div className="max-w-container-max mx-auto px-margin">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-md mb-xl">
          <div>
            <div className="flex items-center gap-xs">
              <span className="material-symbols-outlined text-primary text-[28px]">account_balance_wallet</span>
              <h1 className="text-[26px] sm:text-[30px] font-bold text-on-surface leading-tight">Financial &amp; Payouts</h1>
            </div>
            <p className="font-body-md text-secondary mt-1">
              Configure settlement channels (MoMo / Bank), submit payouts, and track disbursements.
            </p>
          </div>

          {/* Balance Pill */}
          <div className="bg-surface border border-outline-variant p-md rounded-2xl shadow-sm flex items-center gap-md shrink-0">
            <div className="w-12 h-12 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center">
              <span className="material-symbols-outlined text-[24px]">payments</span>
            </div>
            <div>
              <span className="text-xs uppercase tracking-wider font-bold text-secondary block">Available Balance</span>
              <span className="text-[18px] font-bold text-on-surface">{formatCurrency(user.balance || 0)}</span>
            </div>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex items-center gap-xs border-b border-outline-variant mb-xl overflow-x-auto pb-1 no-scrollbar">
          <button
            onClick={() => setActiveTab('methods')}
            className={`flex items-center gap-1.5 px-lg py-3 rounded-t-xl text-sm font-bold border-b-2 transition-all whitespace-nowrap ${
              activeTab === 'methods'
                ? 'border-primary text-primary bg-primary/5'
                : 'border-transparent text-secondary hover:text-on-surface'
            }`}
          >
            <span className="material-symbols-outlined text-[18px]">credit_card</span>
            Payout Destination
            {hasPayoutConfigured && <span className="w-2 h-2 rounded-full bg-emerald-500"></span>}
          </button>

          <button
            onClick={() => setActiveTab('withdraw')}
            className={`flex items-center gap-1.5 px-lg py-3 rounded-t-xl text-sm font-bold border-b-2 transition-all whitespace-nowrap ${
              activeTab === 'withdraw'
                ? 'border-primary text-primary bg-primary/5'
                : 'border-transparent text-secondary hover:text-on-surface'
            }`}
          >
            <span className="material-symbols-outlined text-[18px]">currency_exchange</span>
            Request Withdrawal
          </button>

          <button
            onClick={() => setActiveTab('history')}
            className={`flex items-center gap-1.5 px-lg py-3 rounded-t-xl text-sm font-bold border-b-2 transition-all whitespace-nowrap ${
              activeTab === 'history'
                ? 'border-primary text-primary bg-primary/5'
                : 'border-transparent text-secondary hover:text-on-surface'
            }`}
          >
            <span className="material-symbols-outlined text-[18px]">receipt_long</span>
            Payout History ({user.role === 'ADMIN' ? adminRequests.length : requests.length})
          </button>

          {user.role === 'ADMIN' && (
            <button
              onClick={() => setActiveTab('platform')}
              className={`flex items-center gap-1.5 px-lg py-3 rounded-t-xl text-sm font-bold border-b-2 transition-all whitespace-nowrap ${
                activeTab === 'platform'
                  ? 'border-primary text-primary bg-primary/5'
                  : 'border-transparent text-secondary hover:text-on-surface'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">admin_panel_settings</span>
              Platform Settings
            </button>
          )}
        </div>

        {/* Tab 1: Payout Destination (MoMo / Bank) */}
        {activeTab === 'methods' && (
          <motion.div initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} className="max-w-3xl">
            <div className="bg-surface border border-outline-variant rounded-2xl p-lg md:p-xl shadow-sm mb-lg">
              <div className="flex items-center justify-between mb-lg pb-md border-b border-outline-variant">
                <div>
                  <h2 className="text-[18px] font-bold text-on-surface">Payout Method Settings</h2>
                  <p className="text-secondary text-sm">Where should Eventnic transfer your ticket &amp; vote revenues?</p>
                </div>
                {hasPayoutConfigured ? (
                  <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 flex items-center gap-1">
                    <span className="material-symbols-outlined text-[14px]">check_circle</span> Active
                  </span>
                ) : (
                  <span className="px-3 py-1 rounded-full text-xs font-bold bg-amber-500/10 text-amber-600 border border-amber-500/20 flex items-center gap-1">
                    <span className="material-symbols-outlined text-[14px]">warning</span> Not Configured
                  </span>
                )}
              </div>

              <form onSubmit={savePayoutMethod} className="space-y-lg">
                {/* Method selector */}
                <div>
                  <label className="block text-xs font-bold text-secondary uppercase tracking-wider mb-sm">Select Payout Channel</label>
                  <div className="grid grid-cols-2 gap-md">
                    <button
                      type="button"
                      onClick={() => setPayoutType('momo')}
                      className={`p-md rounded-2xl border-2 text-left flex items-center gap-md transition-all ${
                        payoutType === 'momo'
                          ? 'border-primary bg-primary/5 shadow-sm'
                          : 'border-outline-variant bg-surface hover:border-outline'
                      }`}
                    >
                      <span className="material-symbols-outlined text-primary text-[28px]">phone_android</span>
                      <div>
                        <div className="font-bold text-sm text-on-surface">Mobile Money</div>
                        <div className="text-xs text-secondary">MTN, Telecel, AT Money</div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPayoutType('bank')}
                      className={`p-md rounded-2xl border-2 text-left flex items-center gap-md transition-all ${
                        payoutType === 'bank'
                          ? 'border-primary bg-primary/5 shadow-sm'
                          : 'border-outline-variant bg-surface hover:border-outline'
                      }`}
                    >
                      <span className="material-symbols-outlined text-primary text-[28px]">account_balance</span>
                      <div>
                        <div className="font-bold text-sm text-on-surface">Bank Transfer</div>
                        <div className="text-xs text-secondary">All Ghanaian Banks</div>
                      </div>
                    </button>
                  </div>
                </div>

                {/* MoMo Provider */}
                {payoutType === 'momo' && (
                  <div>
                    <label className="block text-xs font-bold text-secondary uppercase tracking-wider mb-sm">MoMo Network</label>
                    <div className="grid grid-cols-3 gap-sm">
                      {['MTN', 'Telecel', 'AT'].map((net) => (
                        <button
                          key={net}
                          type="button"
                          onClick={() => setMomoProvider(net)}
                          className={`py-2.5 px-md rounded-xl text-xs font-bold border transition-all ${
                            momoProvider === net
                              ? 'border-primary bg-primary text-white shadow-sm'
                              : 'border-outline-variant bg-surface-container-lowest text-secondary hover:text-on-surface'
                          }`}
                        >
                          {net === 'MTN' ? 'MTN MoMo' : net === 'Telecel' ? 'Telecel Cash' : 'AT Money'}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Bank Selector */}
                {payoutType === 'bank' && (
                  <div>
                    <label className="block text-xs font-bold text-secondary uppercase tracking-wider mb-xs">Bank Name</label>
                    <select
                      value={bankName}
                      onChange={(e) => setBankName(e.target.value)}
                      className="w-full h-12 px-md rounded-xl border border-outline-variant bg-surface-container-lowest text-on-surface focus:outline-none focus:ring-2 focus:ring-primary font-medium text-sm"
                    >
                      {GHANA_BANKS.map((b) => (
                        <option key={b} value={b}>{b}</option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Account Number */}
                <div>
                  <label className="block text-xs font-bold text-secondary uppercase tracking-wider mb-xs">
                    {payoutType === 'momo' ? 'Mobile Money Number' : 'Bank Account Number'}
                  </label>
                  <input
                    type="text"
                    required
                    placeholder={payoutType === 'momo' ? 'e.g. 0244123456' : 'e.g. 1441001234567'}
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value)}
                    className="w-full h-12 px-md rounded-xl border border-outline-variant bg-surface-container-lowest text-on-surface focus:outline-none focus:ring-2 focus:ring-primary font-medium text-sm"
                  />
                </div>

                {/* Account Name */}
                <div>
                  <label className="block text-xs font-bold text-secondary uppercase tracking-wider mb-xs">
                    Account Holder Name (Official Registered Name)
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Kwame Mensah"
                    value={accountName}
                    onChange={(e) => setAccountName(e.target.value)}
                    className="w-full h-12 px-md rounded-xl border border-outline-variant bg-surface-container-lowest text-on-surface focus:outline-none focus:ring-2 focus:ring-primary font-medium text-sm"
                  />
                  <p className="text-xs text-secondary mt-1">
                    Must match the registered name on your mobile money or bank account to avoid transfer delays.
                  </p>
                </div>

                {payoutMethodMessage && (
                  <div className={`p-md rounded-xl text-xs font-bold ${payoutMethodMessage.includes('success') ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-error/10 text-error'}`}>
                    {payoutMethodMessage}
                  </div>
                )}

                <div className="pt-md border-t border-outline-variant flex justify-end">
                  <button
                    type="submit"
                    disabled={savingPayoutMethod}
                    className="px-xl py-3 bg-primary text-white rounded-xl font-bold font-label-md text-sm shadow-md hover:shadow-lg transition-all disabled:opacity-50 flex items-center gap-xs"
                  >
                    <span className="material-symbols-outlined text-[18px]">save</span>
                    {savingPayoutMethod ? 'Saving...' : 'Save Payout Destination'}
                  </button>
                </div>
              </form>
            </div>
          </motion.div>
        )}

        {/* Tab 2: Request Withdrawal */}
        {activeTab === 'withdraw' && (
          <motion.div initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} className="max-w-2xl">
            <div className="bg-surface border border-outline-variant rounded-2xl p-lg md:p-xl shadow-sm">
              <div className="mb-lg pb-md border-b border-outline-variant">
                <h2 className="text-[18px] font-bold text-on-surface">Request Payout</h2>
                <p className="text-secondary text-sm">Disburse funds directly to your verified payout destination.</p>
              </div>

              {!hasPayoutConfigured ? (
                <div className="p-xl bg-amber-500/10 border border-amber-500/30 rounded-2xl text-center">
                  <span className="material-symbols-outlined text-amber-600 text-[36px] mb-xs">account_balance_wallet</span>
                  <h3 className="font-bold text-on-surface text-base">No Payout Destination Set</h3>
                  <p className="text-secondary text-sm max-w-[24rem] mx-auto my-sm">
                    You need to save your Mobile Money or Bank details before you can request a withdrawal.
                  </p>
                  <button onClick={() => setActiveTab('methods')} className="btn-primary mt-xs text-xs">
                    Configure Payout Method &rarr;
                  </button>
                </div>
              ) : (
                <form onSubmit={submitWithdrawal} className="space-y-lg">
                  {/* Destination summary */}
                  <div className="p-md rounded-2xl bg-surface border border-outline-variant flex items-center justify-between">
                    <div className="flex items-center gap-md">
                      <span className="material-symbols-outlined text-primary text-[24px]">verified</span>
                      <div>
                        <div className="text-xs text-secondary">Payout Destination:</div>
                        <div className="font-bold text-sm text-on-surface">
                          {user.payoutSettings.type === 'momo' ? `${user.payoutSettings.momoProvider} MoMo` : user.payoutSettings.bankName} — {user.payoutSettings.accountNumber}
                        </div>
                        <div className="text-xs text-secondary font-medium">{user.payoutSettings.accountName}</div>
                      </div>
                    </div>
                    <button type="button" onClick={() => setActiveTab('methods')} className="text-xs text-primary font-bold hover:underline">
                      Edit
                    </button>
                  </div>

                  {/* Amount Input */}
                  <div>
                    <label className="block text-xs font-bold text-secondary uppercase tracking-wider mb-xs">
                      Withdrawal Amount (GH₵)
                    </label>
                    <div className="relative">
                      <span className="absolute left-4 top-1/2 -translate-y-1/2 font-bold text-secondary text-base">GH₵</span>
                      <input
                        type="number"
                        min="1"
                        step="0.01"
                        required
                        placeholder="0.00"
                        value={withdrawAmount}
                        onChange={(e) => setWithdrawAmount(e.target.value)}
                        className="w-full h-14 pl-14 pr-4 rounded-xl border border-outline-variant bg-surface-container-lowest text-on-surface focus:outline-none focus:ring-2 focus:ring-primary text-[16px] font-bold"
                      />
                    </div>
                    <div className="flex items-center justify-between text-xs text-secondary mt-1.5">
                      <span>Available: {formatCurrency(user.balance || 0)}</span>
                      <button
                        type="button"
                        onClick={() => setWithdrawAmount(String(user.balance || 0))}
                        className="text-primary font-bold hover:underline"
                      >
                        Withdraw Full Balance
                      </button>
                    </div>
                  </div>

                  {withdrawMessage && (
                    <div className={`p-md rounded-xl text-xs font-bold ${withdrawMessage.includes('submitted') ? 'bg-emerald-500/10 text-emerald-700' : 'bg-error/10 text-error'}`}>
                      {withdrawMessage}
                    </div>
                  )}

                  <div className="pt-md border-t border-outline-variant flex justify-end">
                    <button
                      type="submit"
                      disabled={processingRequest || !Number(withdrawAmount)}
                      className="px-xl py-3 bg-gradient-premium text-white rounded-xl font-bold font-label-md text-sm shadow-md hover:shadow-lg transition-all disabled:opacity-50 flex items-center gap-xs"
                    >
                      <span className="material-symbols-outlined text-[18px]">send</span>
                      {processingRequest ? 'Submitting...' : 'Submit Withdrawal Request'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </motion.div>
        )}

        {/* Tab 3: Withdrawal History */}
        {activeTab === 'history' && (
          <motion.div initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }}>
            <div className="bg-surface border border-outline-variant rounded-2xl shadow-sm overflow-hidden">
              <div className="p-lg border-b border-outline-variant flex items-center justify-between">
                <div>
                  <h2 className="text-[18px] font-bold text-on-surface">Withdrawal Requests</h2>
                  <p className="text-secondary text-sm">Review transaction statuses and approval timestamps.</p>
                </div>
              </div>

              {user.role === 'ADMIN' ? (
                adminRequests.length === 0 ? (
                  <div className="p-xxl text-center text-secondary">No withdrawal requests found.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-surface text-secondary uppercase font-label-sm text-xs border-b border-outline-variant">
                          <th className="px-lg py-md">Date</th>
                          <th className="px-lg py-md">Organizer</th>
                          <th className="px-lg py-md">Amount</th>
                          <th className="px-lg py-md">Destination</th>
                          <th className="px-lg py-md">Status</th>
                          <th className="px-lg py-md text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-outline-variant">
                        {adminRequests.map((req) => (
                          <tr key={req.id} className="hover:bg-surface-container-lowest/50 transition-colors">
                            <td className="px-lg py-md text-xs text-secondary">{new Date(req.requestedAt).toLocaleString()}</td>
                            <td className="px-lg py-md font-bold text-sm text-on-surface">{req.organizerName}</td>
                            <td className="px-lg py-md font-bold text-sm text-primary">{formatCurrency(req.amount)}</td>
                            <td className="px-lg py-md text-xs text-secondary">
                              {req.payoutMethod ? `${req.payoutMethod.type === 'momo' ? req.payoutMethod.momoProvider : req.payoutMethod.bankName} - ${req.payoutMethod.accountNumber}` : 'Standard Account'}
                            </td>
                            <td className="px-lg py-md">
                              <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                                req.status === 'APPROVED' ? 'bg-emerald-500/10 text-emerald-600' : req.status === 'REJECTED' ? 'bg-error/10 text-error' : 'bg-amber-500/10 text-amber-600'
                              }`}>
                                {req.status}
                              </span>
                            </td>
                            <td className="px-lg py-md text-right space-x-2">
                              {req.status === 'PENDING' && (
                                <>
                                  <button onClick={() => updateRequestStatus(req.id, 'APPROVED')} className="text-emerald-600 hover:underline font-bold text-xs">Approve</button>
                                  <button onClick={() => updateRequestStatus(req.id, 'REJECTED')} className="text-error hover:underline font-bold text-xs">Reject</button>
                                </>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : (
                requests.length === 0 ? (
                  <div className="p-xxl text-center text-secondary">No withdrawal requests yet.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-surface text-secondary uppercase font-label-sm text-xs border-b border-outline-variant">
                          <th className="px-lg py-md">Date</th>
                          <th className="px-lg py-md">Amount</th>
                          <th className="px-lg py-md">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-outline-variant">
                        {requests.map((req) => (
                          <tr key={req.id} className="hover:bg-surface-container-lowest/50 transition-colors">
                            <td className="px-lg py-md text-xs text-secondary">{new Date(req.requestedAt).toLocaleString()}</td>
                            <td className="px-lg py-md font-bold text-sm text-on-surface">{formatCurrency(req.amount)}</td>
                            <td className="px-lg py-md">
                              <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                                req.status === 'APPROVED' ? 'bg-emerald-500/10 text-emerald-600' : req.status === 'REJECTED' ? 'bg-error/10 text-error' : 'bg-amber-500/10 text-amber-600'
                              }`}>
                                {req.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              )}
            </div>
          </motion.div>
        )}

        {/* Tab 4: Platform Finance Settings (Admin Only) */}
        {activeTab === 'platform' && user.role === 'ADMIN' && (
          <motion.div initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} className="max-w-2xl">
            <div className="bg-surface border border-outline-variant rounded-2xl p-lg md:p-xl shadow-sm">
              <div className="mb-lg pb-md border-b border-outline-variant">
                <h2 className="text-[18px] font-bold text-on-surface">Platform Fee Settings</h2>
                <p className="text-secondary text-sm">Configure default platform deduction percentage and base rates.</p>
              </div>

              <form onSubmit={savePlatform} className="space-y-lg">
                <div>
                  <label className="block text-xs font-bold text-secondary uppercase tracking-wider mb-xs">
                    Ticket Platform Fee (%)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.1"
                    value={platformSettings.deductionFeePercent}
                    onChange={(e) => setPlatformSettings((prev) => ({ ...prev, deductionFeePercent: Number(e.target.value) }))}
                    className="w-full h-12 px-md rounded-xl border border-outline-variant bg-surface-container-lowest text-on-surface focus:outline-none focus:ring-2 focus:ring-primary font-bold text-sm"
                  />
                  <p className="text-xs text-secondary mt-1">Default is 2.5% on ticket sales.</p>
                </div>

                <div>
                  <label htmlFor="vendorListingFee" className="block text-xs font-bold text-secondary uppercase tracking-wider mb-xs">
                    Vendor Listing Fee (GH₵, one-time)
                  </label>
                  <input
                    id="vendorListingFee"
                    type="number"
                    min="0"
                    step="1"
                    value={platformSettings.vendorListingFee}
                    onChange={(e) => setPlatformSettings((prev) => ({ ...prev, vendorListingFee: Number(e.target.value) }))}
                    className="w-full h-12 px-md rounded-xl border border-outline-variant bg-surface-container-lowest text-on-surface focus:outline-none focus:ring-2 focus:ring-primary font-bold text-sm"
                  />
                  <p className="text-xs text-secondary mt-1">Paid once per marketplace listing to submit it for review. Set 0 to make listing free.</p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-secondary uppercase tracking-wider mb-xs">
                    Base Vote Price (GH₵)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={platformSettings.baseVotePrice}
                    onChange={(e) => setPlatformSettings((prev) => ({ ...prev, baseVotePrice: Number(e.target.value) }))}
                    className="w-full h-12 px-md rounded-xl border border-outline-variant bg-surface-container-lowest text-on-surface focus:outline-none focus:ring-2 focus:ring-primary font-bold text-sm"
                  />
                </div>

                {platformMessage && (
                  <div className="p-md rounded-xl text-xs font-bold bg-emerald-500/10 text-emerald-700">
                    {platformMessage}
                  </div>
                )}

                <div className="pt-md border-t border-outline-variant flex justify-end">
                  <button
                    type="submit"
                    disabled={savingPlatform}
                    className="px-xl py-3 bg-primary text-white rounded-xl font-bold font-label-md text-sm shadow-md hover:shadow-lg transition-all"
                  >
                    {savingPlatform ? 'Saving...' : 'Save Platform Settings'}
                  </button>
                </div>
              </form>
            </div>
          </motion.div>
        )}
      </div>
    </main>
  );
}
