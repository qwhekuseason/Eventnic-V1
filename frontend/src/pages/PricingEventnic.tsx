import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';

export default function PricingEventnic() {
  return (
    <div className="min-h-screen bg-background pb-xxl">
      <section className="hero-section relative overflow-hidden pt-[140px] pb-[80px] mb-xxl">
        <div className="max-w-container-max mx-auto px-margin">
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-center max-w-3xl mx-auto"
        >
          <span className="inline-block py-1 px-4 rounded-full bg-white/10 text-gold border border-white/15 text-sm font-bold uppercase tracking-wider mb-sm">
            Fair & Transparent
          </span>
          <h1 className="font-display text-[44px] md:text-[60px] leading-[1.1] text-on-surface tracking-tight mb-md">
            Simple, Transparent Pricing
          </h1>
          <p className="font-body-lg text-[18px] text-secondary">
            Free events are always 100% free. For paid events and live voting, pay only when you make sales with <span className="text-primary font-bold">Instant Withdrawals</span>. Organizers can also choose whether to absorb the fee or pass it to attendees.
          </p>
        </motion.div>
        </div>
      </section>
      <div className="max-w-container-max mx-auto px-margin">


        <div className="grid grid-cols-1 md:grid-cols-3 gap-xl max-w-6xl mx-auto">
          {/* Free Events */}
          <div className="bg-surface border border-outline-variant rounded-3xl p-xl flex flex-col h-full card-hover">
            <div className="w-12 h-12 rounded-2xl bg-surface-container flex items-center justify-center text-primary mb-md">
              <span className="material-symbols-outlined text-[28px]">redeem</span>
            </div>
            <h3 className="font-headline-sm text-on-surface mb-xs">Free Events</h3>
            <p className="text-secondary text-sm mb-md">Community gatherings, free workshops & RSVPs</p>
            <div className="text-[44px] font-display text-on-surface mb-lg">GH₵ 0</div>
            
            <ul className="space-y-sm text-secondary font-body-md mb-xl flex-grow">
              <li className="flex items-center gap-xs"><span className="material-symbols-outlined text-primary text-[20px]">check</span> Unlimited Free Tickets</li>
              <li className="flex items-center gap-xs"><span className="material-symbols-outlined text-primary text-[20px]">check</span> QR Code Check-In Scanner</li>
              <li className="flex items-center gap-xs"><span className="material-symbols-outlined text-primary text-[20px]">check</span> Custom Event Page & Links</li>
              <li className="flex items-center gap-xs"><span className="material-symbols-outlined text-primary text-[20px]">check</span> Multi-Admin Team Access</li>
              <li className="flex items-center gap-xs"><span className="material-symbols-outlined text-primary text-[20px]">check</span> Basic Attendance Analytics</li>
            </ul>
            <Link to="/signup" className="w-full py-3 rounded-full bg-surface-container-high text-on-surface font-semibold hover:bg-surface-container-highest transition-colors text-center">
              Get Started Free
            </Link>
          </div>

          {/* Ticket Sales */}
          <div className="bg-surface border-2 border-primary rounded-3xl p-xl flex flex-col h-full relative shadow-xl card-hover">
            <div className="absolute top-0 right-8 -translate-y-1/2 bg-primary text-on-primary text-xs font-bold uppercase tracking-widest px-3 py-1 rounded-full shadow-md">
              Most Popular
            </div>
            <div className="w-12 h-12 rounded-2xl bg-primary/10 flex items-center justify-center text-primary mb-md">
              <span className="material-symbols-outlined text-[28px]">local_activity</span>
            </div>
            <h3 className="font-headline-sm text-on-surface mb-xs">Ticket Sales</h3>
            <p className="text-secondary text-sm mb-md">Paid conferences, concerts, dinners & weddings</p>
            <div className="text-[44px] font-display text-primary mb-lg">
              2.5% <span className="text-base text-secondary font-normal font-body-md">of Revenue</span>
            </div>
            
            <ul className="space-y-sm text-secondary font-body-md mb-xl flex-grow">
              <li className="flex items-center gap-xs"><span className="material-symbols-outlined text-primary text-[20px]">check</span> <strong className="text-on-surface">Option to pass fee to customer or absorb</strong></li>
              <li className="flex items-center gap-xs"><span className="material-symbols-outlined text-primary text-[20px]">check</span> <strong className="text-on-surface">Instant Withdrawals</strong> into MoMo / Bank</li>
              <li className="flex items-center gap-xs"><span className="material-symbols-outlined text-primary text-[20px]">check</span> Real-time Daily Revenue Tracker</li>
              <li className="flex items-center gap-xs"><span className="material-symbols-outlined text-primary text-[20px]">check</span> Broadcast via WhatsApp, SMS & Email</li>
              <li className="flex items-center gap-xs"><span className="material-symbols-outlined text-primary text-[20px]">check</span> Add Sub-Admins with role permissions</li>
              <li className="flex items-center gap-xs"><span className="material-symbols-outlined text-primary text-[20px]">check</span> Fast Check-In QR Scanner</li>
            </ul>
            <Link to="/signup" className="w-full py-3 rounded-full bg-primary text-on-primary font-semibold hover:brightness-110 shadow-md hover:shadow-lg transition-all text-center">
              Start Selling Tickets
            </Link>
          </div>

          {/* Voting & Awards */}
          <div className="bg-surface border border-outline-variant rounded-3xl p-xl flex flex-col h-full card-hover">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 flex items-center justify-center text-emerald-600 mb-md">
              <span className="material-symbols-outlined text-[28px]">how_to_vote</span>
            </div>
            <h3 className="font-headline-sm text-on-surface mb-xs">Voting & Awards</h3>
            <p className="text-secondary text-sm mb-md">Paid nominee voting, pageants, campus elections</p>
            <div className="text-[44px] font-display text-emerald-600 mb-lg">
              10% <span className="text-base text-secondary font-normal font-body-md">of Revenue</span>
            </div>
            
            <ul className="space-y-sm text-secondary font-body-md mb-xl flex-grow">
              <li className="flex items-center gap-xs"><span className="material-symbols-outlined text-emerald-600 text-[20px]">check</span> Live tamper-proof votes tally</li>
              <li className="flex items-center gap-xs"><span className="material-symbols-outlined text-emerald-600 text-[20px]">check</span> Public & USSD Voting Channels</li>
              <li className="flex items-center gap-xs"><span className="material-symbols-outlined text-emerald-600 text-[20px]">check</span> Automated Nominee Portal Accounts</li>
              <li className="flex items-center gap-xs"><span className="material-symbols-outlined text-emerald-600 text-[20px]">check</span> Vote Revenue split & analytics</li>
              <li className="flex items-center gap-xs"><span className="material-symbols-outlined text-emerald-600 text-[20px]">check</span> Automated Public Nomination Form</li>
            </ul>
            <Link to="/signup" className="w-full py-3 rounded-full bg-surface-container-high text-on-surface font-semibold hover:bg-surface-container-highest transition-colors text-center">
              Create Voting Event
            </Link>
          </div>
        </div>

        {/* Feature comparison banner */}
        <div className="mt-xxl max-w-4xl mx-auto p-xl rounded-3xl bg-surface border border-outline-variant flex flex-col sm:flex-row items-center justify-between gap-lg">
          <div>
            <h3 className="font-headline-sm text-on-surface mb-xs">Zero Hidden Fees. 100% Transparency.</h3>
            <p className="text-secondary font-body-sm">You control how service fees are handled on each event. Absorb it so your customers pay exact face value, or pass it on during checkout.</p>
          </div>
          <Link to="/create-event/basic-info" className="shrink-0 bg-primary text-white px-xl py-md rounded-full font-bold shadow-md hover:brightness-110 transition-all">
            Host An Event
          </Link>
        </div>
      </div>
    </div>
  );
}
