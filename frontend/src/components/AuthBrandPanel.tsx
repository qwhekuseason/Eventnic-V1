const ORGANIZER_POINTS = [
  { icon: 'local_activity', text: 'Sell tickets with Mobile Money and cards' },
  { icon: 'how_to_vote', text: 'Run nominations and paid voting, online and by USSD' },
  { icon: 'qr_code_scanner', text: 'Check guests in with your phone' },
  { icon: 'payments', text: 'Withdraw earnings to MoMo or your bank' },
];

const VENDOR_POINTS = [
  { icon: 'storefront', text: 'Show your services to event organizers across Ghana' },
  { icon: 'chat', text: 'Get enquiries straight to your WhatsApp and email' },
  { icon: 'photo_library', text: 'Showcase your best work with photos' },
  { icon: 'verified', text: 'A reviewed listing organizers can trust — one-time fee' },
];

/** Side panel for the sign-in / sign-up screens (desktop only). */
export default function AuthBrandPanel({ title, subtitle, audience = 'organizer' }: { title: string; subtitle: string; audience?: 'organizer' | 'vendor' }) {
  const points = audience === 'vendor' ? VENDOR_POINTS : ORGANIZER_POINTS;
  return (
    <div className="relative hidden lg:flex flex-1 bg-night text-white overflow-hidden">
      <img
        src={audience === 'vendor' ? '/images/home/vendor-decor.webp' : '/images/home/hero-concert-singer.webp'}
        alt=""
        className="absolute inset-0 w-full h-full object-cover"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-night via-night/85 to-night/40" aria-hidden />
      <div className="relative z-10 mt-auto mb-xxl mx-auto max-w-[440px] px-xl">
        <h2 className="text-[36px] font-extrabold leading-tight">{title}</h2>
        <p className="text-white/80 text-[17px] mt-sm">{subtitle}</p>
        <ul className="mt-xl space-y-md">
          {points.map((p) => (
            <li key={p.icon} className="flex items-center gap-md">
              <span className="w-10 h-10 rounded-xl bg-white/12 border border-white/15 backdrop-blur flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined !text-[20px] text-gold">{p.icon}</span>
              </span>
              <span className="text-[15px] text-white/90">{p.text}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
