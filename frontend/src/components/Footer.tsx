import { Link } from 'react-router-dom';
import { memo, useState } from 'react';
import toast from 'react-hot-toast';
import Logo from './Logo';
import { errorMessage } from '../lib/api';
import { siteApi } from '../lib/platformApi';

const Footer = memo(function Footer() {
  const [email, setEmail] = useState('');
  
  const [subscribing, setSubscribing] = useState(false);

  const handleSubscribe = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) {
      toast.error('Enter a valid email address, like you@example.com.');
      return;
    }
    setSubscribing(true);
    try {
      await siteApi.subscribe(value);
      setEmail('');
      toast.success('Subscribed');
    } catch (err) {
      toast.error(errorMessage(err, 'Couldn\'t subscribe right now. Try again in a minute.'));
    } finally {
      setSubscribing(false);
    }
  };

  return (
    <footer className="w-full relative band-night on-night">

      <div className="max-w-container-max mx-auto px-margin pt-xxl pb-lg">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-xl mb-xxl">
          
          <div className="col-span-1 md:col-span-4 lg:col-span-5 flex flex-col gap-lg">
            <div>
              <Logo variant="white" />
              <p className="text-secondary font-body-md mt-md max-w-[384px] leading-relaxed">
                Tickets, nominations, paid voting and payouts for events across Ghana. Pay with Mobile Money or card, vote online or by USSD.
              </p>
            </div>
            
            {/* Social links: add <a href> icons here once the real profiles exist */}
          </div>
          
          <div className="col-span-1 md:col-span-2 lg:col-span-2">
            <h4 className="text-[13px] font-semibold text-on-surface mb-md">Product</h4>
            <ul className="space-y-sm">
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/explore">Explore events</Link></li>
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/ticketing">Ticketing</Link></li>
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/marketplace">Marketplace</Link></li>
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/pricing">Pricing</Link></li>
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/about">About us</Link></li>
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/contact">Contact sales</Link></li>
            </ul>
          </div>
          
          <div className="col-span-1 md:col-span-2 lg:col-span-2">
            <h4 className="text-[13px] font-semibold text-on-surface mb-md">Support</h4>
            <ul className="space-y-sm">
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/ticket-lookup">Find my tickets</Link></li>
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/help">Help center</Link></li>
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/privacy-policy">Privacy policy</Link></li>
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/terms-of-service">Terms of service</Link></li>
              <li><Link className="text-secondary text-[14px] hover:text-on-surface" to="/refund-policy">Refund policy</Link></li>
            </ul>
          </div>
          
          <div className="col-span-1 md:col-span-4 lg:col-span-3">
            <h4 className="text-[13px] font-semibold text-on-surface mb-md">Stay updated</h4>
            <p className="text-secondary font-body-sm mb-sm">Get the latest news and event tips right in your inbox.</p>
            <form onSubmit={handleSubscribe} className="flex gap-2">
              <input 
                type="email" 
                required 
                placeholder="you@example.com"
                aria-label="Email address" 
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full min-w-0 h-11 font-body-sm"
              />
              <button 
                type="submit" 
                disabled={subscribing}
                className="btn-sun shrink-0 disabled:opacity-60"
              >
                Subscribe
              </button>
            </form>
          </div>
          
        </div>
        
        <div className="border-t border-outline-variant pt-lg flex flex-col md:flex-row justify-between items-center gap-md">
          <p className="text-secondary font-body-sm text-body-sm">© {new Date().getFullYear()} Eventnic Inc. All rights reserved.</p>
          <p className="text-secondary font-body-sm flex items-center gap-xs">
            <span className="material-symbols-outlined text-[18px]">location_on</span> Kumasi, Ghana. Prices in GH₵
          </p>
        </div>
      </div>
    </footer>
  );
});

export default Footer;
