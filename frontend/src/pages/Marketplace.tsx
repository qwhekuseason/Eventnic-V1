import { motion, useReducedMotion } from 'framer-motion';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import ListingCard from '../components/ListingCard';
import { fetchApprovedListings, VENDOR_CATEGORIES, type VendorListing } from '../utils/marketplace';

export default function Marketplace() {
  const reduce = useReducedMotion();
  const [params, setParams] = useSearchParams();
  const category = params.get('category') || 'all';
  const [search, setSearch] = useState(params.get('q') || '');
  const [listings, setListings] = useState<VendorListing[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    fetchApprovedListings()
      .then(setListings)
      .catch(() => {
        setFailed(true);
        setListings([]);
      });
  }, []);

  const setCategory = (c: string) => {
    const next = new URLSearchParams(params);
    if (c === 'all') next.delete('category');
    else next.set('category', c);
    setParams(next, { replace: true });
  };

  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    (listings || []).forEach((l) => { m[l.category] = (m[l.category] || 0) + 1; });
    return m;
  }, [listings]);

  const q = search.trim().toLowerCase();
  const visible = (listings || []).filter(
    (l) =>
      (category === 'all' || l.category === category) &&
      (!q || [l.title, l.businessName, l.location, l.description].some((f) => (f || '').toLowerCase().includes(q))),
  );

  return (
    <main className="bg-background">
      <section className="hero-section pt-[112px] pb-xl md:pt-[128px]">
        <div className="max-w-container-max mx-auto px-margin">
          <div className="max-w-[44rem]">
            <h1 className="text-[34px] sm:text-[44px] font-extrabold text-on-surface leading-tight">Find trusted vendors for your event</h1>
            <p className="text-on-surface-variant text-[17px] mt-sm">
              Venues, photographers, caterers, decorators, MCs and more across Ghana. Every vendor is reviewed by our team before they appear here.
            </p>
          </div>
          <div className="relative mt-lg max-w-[36rem]">
            <span className="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-on-surface-variant">search</span>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by service, business or town"
              aria-label="Search vendors"
              className="w-full h-12 !pl-11 shadow-sm"
            />
          </div>
        </div>
      </section>

      <div className="sticky top-16 z-20 bg-surface/90 backdrop-blur border-b border-outline-variant">
        <div className="max-w-container-max mx-auto px-margin py-3 flex gap-2 overflow-x-auto [scrollbar-width:none]">
          {[{ id: 'all', label: 'All vendors', icon: 'apps' }, ...VENDOR_CATEGORIES].map((c) => (
            <button
              key={c.id}
              onClick={() => setCategory(c.id)}
              aria-pressed={category === c.id}
              className={`shrink-0 h-9 px-3.5 rounded-lg text-[14px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap ${category === c.id ? 'bg-on-surface text-surface' : 'text-on-surface-variant hover:bg-surface-container'}`}
            >
              <span className="material-symbols-outlined !text-[18px]">{c.icon}</span>
              {c.label}
              {c.id !== 'all' && counts[c.id] ? <span className="text-[12px] opacity-70">{counts[c.id]}</span> : null}
            </button>
          ))}
        </div>
      </div>

      <section className="max-w-container-max mx-auto px-margin py-xl">
        {listings === null ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-lg">
            {[0, 1, 2].map((i) => <div key={i} className="skeleton aspect-[4/3] !rounded-2xl" />)}
          </div>
        ) : visible.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-outline-variant bg-surface-container-low px-lg py-xxl text-center">
            <span className="material-symbols-outlined text-on-surface-variant">storefront</span>
            <h2 className="text-[18px] font-bold text-on-surface mt-1">
              {failed ? 'The marketplace could not load' : listings.length === 0 ? 'Vendors are joining soon' : 'No vendors match your search'}
            </h2>
            <p className="text-on-surface-variant mt-1 mb-lg">
              {failed ? 'Please refresh the page.' : listings.length === 0 ? 'Be one of the first vendors organizers see.' : 'Try another category or search term.'}
            </p>
            {!failed && <Link to="/signup?type=vendor" className="btn-primary inline-flex">List your business</Link>}
          </div>
        ) : (
          <>
            <p className="text-[14px] text-on-surface-variant mb-md">{visible.length} {visible.length === 1 ? 'vendor' : 'vendors'}</p>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-lg">
              {visible.map((l, i) => (
                <motion.div key={l.id} initial={reduce ? false : { opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, delay: Math.min(i, 8) * 0.06, ease: 'easeOut' }}>
                  <ListingCard listing={l} />
                </motion.div>
              ))}
            </div>
          </>
        )}
      </section>

      <section className="max-w-container-max mx-auto px-margin pb-xxl">
        <div className="rounded-3xl bg-surface-container-low border border-outline-variant p-lg sm:p-xl flex flex-col md:flex-row md:items-center justify-between gap-lg">
          <div>
            <h2 className="text-[22px] font-bold text-on-surface">Do you provide event services?</h2>
            <p className="text-on-surface-variant mt-1">List your business once and get enquiries from organizers by WhatsApp and email.</p>
          </div>
          <Link to="/signup?type=vendor" className="btn-primary shrink-0">List your business</Link>
        </div>
      </section>
    </main>
  );
}
