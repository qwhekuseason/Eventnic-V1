import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AuthBrandPanel from '../components/AuthBrandPanel';
import Logo from '../components/Logo';
import { useAuth, roleHomePath } from '../contexts/AuthContext';
import type { User, Role } from '../contexts/AuthContext';
import { getAuth, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { getFirestore, doc, getDoc } from 'firebase/firestore';
import { app } from '../config/firebase';

export default function LoginEventnic() {
  const navigate = useNavigate();
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const auth = getAuth(app);
      const userCredential = await signInWithEmailAndPassword(auth, email, password);
      
      // Fetch role from Firestore
      const db = getFirestore(app);
      const userDoc = await getDoc(doc(db, 'users', userCredential.user.uid));
      
      let role: Role = 'VOTER';
      let name = email.split('@')[0];
      
      if (userDoc.exists()) {
        const data = userDoc.data();
        role = (data.role as Role) || 'VOTER';
        name = data.name || name;
      }
      
      const userData: User = {
        id: userCredential.user.uid,
        name: name,
        email: email,
        role: role,
        status: (userDoc.exists() ? (userDoc.data().status as 'active' | 'suspended' | 'pending') : 'active') || 'active',
        verificationStatus: userDoc.exists() ? userDoc.data().verificationStatus : undefined,
        companyName: userDoc.exists() ? userDoc.data().companyName : undefined,
        registrationNumber: userDoc.exists() ? userDoc.data().registrationNumber : undefined,
        phone: userDoc.exists() ? userDoc.data().phone : undefined,
        ghanaCardNumber: userDoc.exists() ? userDoc.data().ghanaCardNumber : undefined,
        verificationDocumentUrl: userDoc.exists() ? userDoc.data().verificationDocumentUrl : undefined,
        votePrice: userDoc.exists() ? userDoc.data().votePrice : undefined,
        balance: userDoc.exists() ? userDoc.data().balance : undefined,
      };

      if (userData.status === 'suspended') {
        await signOut(getAuth(app));
        setError('This account is suspended. Contact support for help.');
        setLoading(false);
        return;
      }

      login(userData);
      navigate(roleHomePath(role));
    } catch (err: any) {
      console.error(err);
      setError('Failed to sign in. Please check your email and password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex bg-background">
      {/* Left side - Form */}
      <div className="flex-1 flex flex-col justify-center px-4 sm:px-6 lg:flex-none lg:w-1/2 lg:px-20 xl:px-[96px]">
        <div className="mx-auto w-full max-w-[420px] lg:w-[420px]">
          <div className="mb-8 flex items-center justify-between">
            <Link to="/">
              <Logo />
            </Link>
            <Link to="/" className="flex items-center gap-1 text-sm font-medium text-secondary hover:text-primary transition-colors">
              <span className="material-symbols-outlined !text-[18px]">arrow_back</span>
              Home
            </Link>
          </div>
          <h1 className="mt-6 text-[30px] font-bold text-on-surface">Sign in to your account</h1>
          <p className="mt-2 text-sm text-secondary">
            Or{' '}
            <Link to="/signup" className="font-medium text-primary hover:text-primary-container transition-colors">
              create a new account for free
            </Link>
          </p>

          <div className="mt-8">
            {error && (
              <div className="mb-4 rounded-lg bg-error-container p-4 border border-error/30">
                <p className="text-sm text-on-error-container">{error}</p>
              </div>
            )}
            <form className="space-y-5" onSubmit={handleSubmit}>

              <div>
                <label htmlFor="email" className="block text-sm font-medium text-on-surface">Email address</label>
                <div className="mt-1">
                  <input id="email" name="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="you@example.com" className="block w-full h-11" />
                </div>
              </div>

              <div>
                <label htmlFor="password" className="block text-sm font-medium text-on-surface">Password</label>
                <div className="mt-1">
                  <input id="password" name="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required placeholder="••••••••" className="block w-full h-11" />
                </div>
              </div>

              <div className="flex justify-end text-sm -mt-2">
                <Link to="/forgot-password" className="font-medium text-primary hover:text-primary-container transition-colors">Forgot password?</Link>
              </div>

              <div>
                <button type="submit" disabled={loading} className="btn-primary w-full !min-h-12 text-[16px]">
                  {loading ? 'Signing in...' : 'Sign in'}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      <AuthBrandPanel title="Welcome back" subtitle="Pick up where you left off — your events, sales and votes are waiting." />
    </div>
  );
}
