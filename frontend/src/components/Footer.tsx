import { Link } from 'react-router-dom';
import { memo, useState } from 'react';
import toast from 'react-hot-toast';
import Logo from './Logo';
import { getFirestore, doc, setDoc } from 'firebase/firestore';
import { app } from '../config/firebase';

const Footer = memo(function Footer() {
  const [email, setEmail] = useState('');
  
  const [subscribing, setSubscribing] = useState(false);

  const handleSubscribe = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) {
      toast.error('Please enter a valid email address.');
      return;
    }
    setSubscribing(true);
    try {
      // One doc per address; the rules only allow creating it, so a repeat signup is rejected.
      await setDoc(doc(getFirestore(app), 'newsletterSubscribers', value), { email: value, createdAt: Date.now() });
      setEmail('');
      toast.success('Thanks for subscribing!');
    } catch (err) {
      if ((err as { code?: string })?.code === 'permission-denied') {
        setEmail('');
        toast.success("You're already subscribed.");
      } else {
        console.error('Newsletter signup failed:', err);
        toast.error('Could not subscribe right now. Please try again.');
      }
    } finally {
      setSubscribing(false);
    }
  };

  const cols: { title: string; links: [string, string][] }[] = [
    { title: 'Platform', links: [['Explore events', '/explore'], ['Ticketing', '/ticketing'], ['Vendor marketplace', '/marketplace'], ['Pricing', '/pricing']] },
    { title: 'Eventnic', links: [['About', '/about'], ['Contact', '/contact'], ['List your business', '/signup?type=vendor'], ['Find my tickets', '/ticket-lookup']] },
    { title: 'Help & policies', links: [['Help centre', '/help'], ['Privacy policy', '/privacy-policy'], ['Terms of service', '/terms-of-service'], ['Refund policy', '/refund-policy']] },
  ];

  return (
    <footer className="w-full bg-espresso text-on-espresso">
      <div className="max-w-container-max mx-auto px-margin pt-[72px] pb-lg">
        <div className="grid grid-cols-2 md:grid-cols-12 gap-x-lg gap-y-xl pb-xxl border-b border-white/10">
          <div className="col-span-2 md:col-span-4">
            <Link to="/" className="inline-flex items-center gap-2" aria-label="Eventnic home">
              <Logo variant="white" size={28} />
              <span className="text-[17px] font-bold tracking-[-0.03em]">Eventnic</span>
            </Link>
            <p className="mt-md text-[15px] font-semibold">Tickets, votes and payouts.</p>
            <p className="mt-1 text-[14px] text-on-espresso-muted max-w-[22rem]">Event management built in Kumasi for organizers across Ghana. Prices in GH₵.</p>
          </div>

          {cols.map((col) => (
            <div key={col.title} className="md:col-span-2">
              <h4 className="text-[11px] font-bold uppercase tracking-[0.18em] mb-md">{col.title}</h4>
              <ul className="space-y-2.5">
                {col.links.map(([label, to]) => (
                  <li key={to}><Link to={to} className="text-[14px] text-on-espresso-muted hover:text-on-espresso">{label}</Link></li>
                ))}
              </ul>
            </div>
          ))}

          <div className="col-span-2 md:col-span-2">
            <h4 className="text-[11px] font-bold uppercase tracking-[0.18em] mb-md">Event tips</h4>
            <form onSubmit={handleSubscribe} className="flex flex-col gap-2">
              <label htmlFor="footer-email" className="text-[13px] text-on-espresso-muted">News and organizer tips, now and then.</label>
              <input
                id="footer-email"
                type="email"
                required
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full min-w-0 h-10 !bg-transparent !border-white/25 !text-on-espresso placeholder:!text-on-espresso-muted focus:!border-on-espresso focus:!ring-on-espresso"
              />
              <button type="submit" disabled={subscribing} className="h-10 bg-on-espresso text-espresso text-[13px] font-semibold hover:bg-white disabled:opacity-60">
                {subscribing ? 'Subscribing…' : 'Subscribe'}
              </button>
            </form>
          </div>
        </div>

        <div className="pt-lg flex flex-col sm:flex-row justify-between gap-2 text-[12px] text-on-espresso-muted">
          <p>© {new Date().getFullYear()} Eventnic. All rights reserved.</p>
          <p>Made in Kumasi, Ghana.</p>
        </div>
      </div>
    </footer>
  );
});

export default Footer;
