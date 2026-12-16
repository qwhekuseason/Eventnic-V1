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

  return (
    <footer className="w-full relative bg-surface-container-low border-t border-outline-variant">

      <div className="max-w-container-max mx-auto px-margin pt-xxl pb-lg">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-xl mb-xxl">
          
          <div className="col-span-1 md:col-span-4 lg:col-span-5 flex flex-col gap-lg">
            <div>
              <Logo variant="primary" />
              <p className="text-secondary font-body-md mt-md max-w-[384px] leading-relaxed">
                Your ultimate platform for seamless event management. From ticket sales and RSVPs to live voting and check-ins, we provide everything you need to make your event a success.
              </p>
            </div>
            
            {/* Social links: add <a href> icons here once the real profiles exist */}
          </div>
          
          <div className="col-span-1 md:col-span-2 lg:col-span-2">
            <h4 className="text-[13px] font-semibold text-on-surface mb-md">Product</h4>
            <ul className="space-y-sm">
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/explore">Explore Events</Link></li>
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/ticketing">Ticketing</Link></li>
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/marketplace">Marketplace</Link></li>
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/pricing">Pricing</Link></li>
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/about">About Us</Link></li>
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/contact">Contact Sales</Link></li>
            </ul>
          </div>
          
          <div className="col-span-1 md:col-span-2 lg:col-span-2">
            <h4 className="text-[13px] font-semibold text-on-surface mb-md">Support</h4>
            <ul className="space-y-sm">
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/ticket-lookup">Find My Tickets</Link></li>
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/help">Help Center</Link></li>
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/privacy-policy">Privacy Policy</Link></li>
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/terms-of-service">Terms of Service</Link></li>
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/refund-policy">Refund Policy</Link></li>
            </ul>
          </div>
          
          <div className="col-span-1 md:col-span-4 lg:col-span-3">
            <h4 className="text-[13px] font-semibold text-on-surface mb-md">Stay Updated</h4>
            <p className="text-secondary font-body-sm mb-sm">Get the latest news and event tips right in your inbox.</p>
            <form onSubmit={handleSubscribe} className="flex gap-2">
              <input 
                type="email" 
                required 
                placeholder="Enter your email" 
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full min-w-0 h-11 font-body-sm"
              />
              <button 
                type="submit" 
                disabled={subscribing}
                className="btn-primary shrink-0 disabled:opacity-60"
              >
                Subscribe
              </button>
            </form>
          </div>
          
        </div>
        
        <div className="border-t border-outline-variant pt-lg flex flex-col md:flex-row justify-between items-center gap-md">
          <p className="text-secondary font-body-sm text-body-sm">© {new Date().getFullYear()} Eventnic Inc. All rights reserved.</p>
          <p className="text-secondary font-body-sm flex items-center gap-xs">
            <span className="material-symbols-outlined text-[18px]">location_on</span> Kumasi, Ghana · Prices in GH₵
          </p>
        </div>
      </div>
    </footer>
  );
});

export default Footer;
