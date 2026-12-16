import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import AuthBrandPanel from '../components/AuthBrandPanel';
import Logo from '../components/Logo';
import { useAuth } from '../contexts/AuthContext';
import type { User, Role } from '../contexts/AuthContext';
import { getAuth, createUserWithEmailAndPassword } from 'firebase/auth';
import { getFirestore, doc, setDoc } from 'firebase/firestore';
import { app } from '../config/firebase';

export default function SignupEventnic() {
  const navigate = useNavigate();
  const { login } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [searchParams] = useSearchParams();
  // Organizers run events; vendors (photographers, caterers, venues…) list services in the marketplace.
  const [accountType, setAccountType] = useState<'ORGANIZER' | 'VENDOR'>(searchParams.get('type') === 'vendor' ? 'VENDOR' : 'ORGANIZER');

  const getPasswordStrength = (value: string) => {
    if (value.length >= 12 && /[A-Z]/.test(value) && /[0-9]/.test(value) && /[^A-Za-z0-9]/.test(value)) {
      return 'strong';
    }
    if (value.length >= 9 && /[A-Z]/.test(value) && /[0-9]/.test(value)) {
      return 'fair';
    }
    return 'weak';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      setLoading(false);
      return;
    }

    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      setLoading(false);
      return;
    }

    try {
      const auth = getAuth(app);
      const userCredential = await createUserWithEmailAndPassword(auth, email, password);
      
      const role: Role = accountType;
      const db = getFirestore(app);
      await setDoc(doc(db, 'users', userCredential.user.uid), {
        name: name || 'New User',
        email,
        role,
        status: 'pending',
        verificationStatus: 'PENDING',
        votePrice: 0,
        balance: 0,
        createdAt: new Date().toISOString()
      });

      const userData: User = {
        id: userCredential.user.uid,
        name: name || 'New User',
        email,
        role,
        status: 'pending',
        verificationStatus: 'PENDING'
      };

      login(userData);
      // Organizers verify their identity before creating events; vendors go straight to their listings.
      navigate(role === 'VENDOR' ? '/vendor/listings/new' : '/signup/verification');
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Failed to create an account.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex bg-background">
      {accountType === 'VENDOR' ? (
        <AuthBrandPanel audience="vendor" title="Get booked for more events" subtitle="List your business in the Eventnic marketplace and let organizers come to you." />
      ) : (
        <AuthBrandPanel title="Run your next event on Eventnic" subtitle="Free to start. You only pay a small fee when you sell." />
      )}

      {/* Right side - Form */}
      <div className="flex-1 flex flex-col justify-center px-4 sm:px-6 lg:flex-none lg:w-1/2 lg:px-20 xl:px-24">
        <div className="mx-auto w-full max-w-[384px] lg:w-96">
          <div className="mb-8 flex items-center justify-between">
            <Link to="/">
              <Logo />
            </Link>
            <Link to="/" className="flex items-center gap-1 text-sm font-medium text-secondary hover:text-primary transition-colors">
              <span className="material-symbols-outlined !text-[18px]">arrow_back</span>
              Home
            </Link>
          </div>
          <h1 className="mt-6 text-[30px] font-bold text-on-surface">Create an account</h1>
          <p className="mt-2 text-sm text-secondary">
            Already have an account?{' '}
            <Link to="/login" className="font-medium text-primary hover:text-primary-container transition-colors">
              Sign in
            </Link>
          </p>

          <div className="mt-8">
            {error && (
              <div className="mb-4 rounded-lg bg-error-container p-4 border border-error/30">
                <p className="text-sm text-on-error-container">{error}</p>
              </div>
            )}
            <form className="space-y-5" onSubmit={handleSubmit}>
              <fieldset>
                <legend className="block text-sm font-medium text-on-surface mb-2">I want to</legend>
                <div className="grid grid-cols-2 gap-2" role="radiogroup">
                  {([
                    ['ORGANIZER', 'event', 'Run events', 'Sell tickets & run voting'],
                    ['VENDOR', 'storefront', 'List my business', 'Get booked by organizers'],
                  ] as const).map(([value, icon, title, sub]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={accountType === value}
                      onClick={() => setAccountType(value)}
                      className={`text-left rounded-xl border p-3 ${accountType === value ? 'border-primary bg-primary/5 ring-2 ring-primary/20' : 'border-outline-variant hover:border-outline'}`}
                    >
                      <span className={`material-symbols-outlined !text-[22px] ${accountType === value ? 'text-primary' : 'text-on-surface-variant'}`}>{icon}</span>
                      <span className="block text-[14px] font-semibold text-on-surface mt-1">{title}</span>
                      <span className="block text-[12px] text-on-surface-variant">{sub}</span>
                    </button>
                  ))}
                </div>
              </fieldset>

              <div>
                <label htmlFor="name" className="block text-sm font-medium text-on-surface">{accountType === 'VENDOR' ? 'Your name' : 'Full Name'}</label>
                <div className="mt-1">
                  <input id="name" name="name" type="text" autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} className="block w-full h-11" placeholder="Jane Doe" />
                </div>
              </div>

              <div>
                <label htmlFor="email" className="block text-sm font-medium text-on-surface">Email address</label>
                <div className="mt-1">
                  <input id="email" name="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="block w-full h-11" placeholder="you@example.com" />
                </div>
              </div>

              <div>
                <label htmlFor="password" className="block text-sm font-medium text-on-surface">Password</label>
                <div className="mt-1">
                  <input id="password" name="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required className="block w-full h-11" />
                </div>
                <div className="mt-2 flex items-center justify-between gap-3 text-xs text-secondary">
                  <span>At least 8 characters; include uppercase, numbers, and a special symbol for strong protection.</span>
                  <span className={`font-semibold ${getPasswordStrength(password) === 'strong' ? 'text-emerald-600' : getPasswordStrength(password) === 'fair' ? 'text-amber-600' : 'text-error'}`}>
                    {password ? `${getPasswordStrength(password).toUpperCase()} strength` : 'Enter a password'}
                  </span>
                </div>
              </div>
              <div>
                <label htmlFor="confirmPassword" className="block text-sm font-medium text-on-surface">Confirm Password</label>
                <div className="mt-1">
                  <input id="confirmPassword" name="confirmPassword" type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="new-password" required className="block w-full h-11" />
                </div>
              </div>


              <div className="flex items-center">
                <input id="terms" name="terms" type="checkbox" required className="h-4 w-4 rounded border-outline-variant text-primary focus:ring-primary" />
                <label htmlFor="terms" className="ml-2 block text-sm text-secondary">I agree to the <Link to="/terms-of-service" className="text-primary hover:underline">Terms of Service</Link></label>
              </div>

              <div>
                <button type="submit" disabled={loading} className="btn-primary w-full !min-h-12 text-[16px]">
                  {loading ? 'Creating account...' : 'Create account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
