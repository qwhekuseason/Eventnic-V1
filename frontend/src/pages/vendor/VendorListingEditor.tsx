import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAuth } from '../../contexts/AuthContext';
import { PageHeader } from '../../components/DashboardShell';
import PageSkeleton from '../../components/PageSkeleton';
import { compressImage } from '../../utils/imageCompressor';
import { errorMessage } from '../../lib/api';
import { uploadImage } from '../../lib/platformApi';
import {
  createListing, fetchListing, updateListing, MAX_LISTING_IMAGES, VENDOR_CATEGORIES,
  type ListingDraft, type VendorListing,
} from '../../utils/marketplace';

/** Keep the whole listing well under Firestore's 1 MB document limit. */

const empty = (email = ''): ListingDraft => ({
  businessName: '', title: '', category: 'photography', description: '', priceFrom: null,
  location: '', email, whatsapp: '', phone: '', images: [],
});

const label = 'block text-[14px] font-medium text-on-surface mb-1.5';
const hint = 'text-[13px] text-on-surface-variant mt-1';

export default function VendorListingEditor() {
  const { id } = useParams();
  const isNew = !id;
  const navigate = useNavigate();
  const { user } = useAuth();
  const [listing, setListing] = useState<VendorListing | null>(null);
  const [draft, setDraft] = useState<ListingDraft>(() => empty(user?.email));
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isNew) return;
    fetchListing(id!)
      .then((l) => {
        if (!l || l.ownerId !== user?.id) {
          toast.error('Listing not found.');
          navigate('/vendor', { replace: true });
          return;
        }
        setListing(l);
        const { businessName, title, category, description, priceFrom, location, email, whatsapp, phone, images } = l;
        setDraft({ businessName, title, category, description, priceFrom, location, email, whatsapp, phone, images: images || [] });
      })
      .catch(() => navigate('/vendor', { replace: true }))
      .finally(() => setLoading(false));
  }, [id, isNew, navigate, user?.id]);

  const set = <K extends keyof ListingDraft>(key: K, value: ListingDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const addImages = async (files: FileList | null) => {
    if (!files?.length) return;
    const room = MAX_LISTING_IMAGES - draft.images.length;
    if (room <= 0) {
      toast.error(`You can add up to ${MAX_LISTING_IMAGES} photos.`);
      return;
    }
    setImageBusy(true);
    try {
      const picked = [...files].filter((f) => f.type.startsWith('image/')).slice(0, room);
      const compressed = await Promise.all(picked.map((f) => compressImage(f, 1600, 1200, 0.82)));
      // Shrink in the browser, then upload straight to Cloudinary; only the URL is saved.
      const urls = await Promise.all(compressed.map(async (dataUrl, i) => {
        const blob = await (await fetch(dataUrl)).blob();
        return uploadImage(new File([blob], picked[i].name.replace(/\.\w+$/, '') + '.jpg', { type: blob.type || 'image/jpeg' }), 'listing');
      }));
      set('images', [...draft.images, ...urls]);
    } catch (err) {
      toast.error(errorMessage(err, 'The photo did not upload. Please try again.'));
    } finally {
      setImageBusy(false);
    }
  };

  const moveImage = (from: number, to: number) => {
    const next = [...draft.images];
    const [img] = next.splice(from, 1);
    next.splice(to, 0, img);
    set('images', next);
  };

  const emailValid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(draft.email.trim());
  const problems = [
    !draft.businessName.trim() && 'your business name',
    draft.title.trim().length < 3 && 'a title',
    draft.description.trim().length < 30 && 'a description (at least 30 characters)',
    !draft.location.trim() && 'your location',
    !emailValid && 'a valid email',
    !draft.whatsapp.trim() && !draft.phone.trim() && 'a WhatsApp or phone number',
  ].filter(Boolean) as string[];

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (problems.length) {
      toast.error(`Please add ${problems[0]}.`);
      return;
    }
    const clean: ListingDraft = {
      ...draft,
      businessName: draft.businessName.trim(),
      title: draft.title.trim(),
      description: draft.description.trim(),
      location: draft.location.trim(),
      email: draft.email.trim().toLowerCase(),
      whatsapp: draft.whatsapp.trim(),
      phone: draft.phone.trim(),
      priceFrom: draft.priceFrom && draft.priceFrom > 0 ? Math.round(draft.priceFrom) : null,
    };
    setSaving(true);
    try {
      if (isNew) {
        const created = await createListing(clean);
        toast.success('Listing saved. Submit it for review when you are ready.');
        navigate(`/vendor?created=${created.id}`);
      } else {
        const resubmitted = await updateListing(listing!, clean);
        toast.success(resubmitted ? 'Changes saved and sent for a quick review.' : 'Changes saved.');
        navigate('/vendor');
      }
    } catch (err) {
      console.error('Saving the listing failed', err);
      toast.error(errorMessage(err, 'Could not save the listing. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <PageSkeleton />;

  return (
    <main className="max-w-[760px] mx-auto px-margin pt-lg md:pt-xl pb-xxl">
      <PageHeader
        back={{ to: '/vendor', label: 'My listings' }}
        title={isNew ? 'New listing' : 'Edit listing'}
        description={listing?.status === 'approved' ? 'This listing is live. Saving changes sends it back for a quick review.' : 'Tell organizers what you offer and how to reach you.'}
      />

      <form onSubmit={save} className="space-y-lg">
        <section className="bg-surface rounded-2xl border border-outline-variant p-lg sm:p-xl space-y-md">
          <h2 className="text-[16px] font-bold text-on-surface">Your business</h2>
          <div>
            <label className={label} htmlFor="businessName">Business name</label>
            <input id="businessName" className="w-full h-11" value={draft.businessName} onChange={(e) => set('businessName', e.target.value)} placeholder="e.g. Kofi Lens Studios" maxLength={100} />
          </div>
          <div>
            <p className={label}>Category</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2" role="radiogroup" aria-label="Category">
              {VENDOR_CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  aria-checked={draft.category === c.id}
                  onClick={() => set('category', c.id)}
                  className={`h-11 px-3 rounded-xl border text-[14px] font-medium flex items-center gap-2 ${draft.category === c.id ? 'border-primary bg-primary/5 text-primary ring-2 ring-primary/15' : 'border-outline-variant text-on-surface hover:border-outline'}`}
                >
                  <span className="material-symbols-outlined !text-[18px]">{c.icon}</span>
                  <span className="truncate">{c.label}</span>
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className={label} htmlFor="location">Location</label>
            <input id="location" className="w-full h-11" value={draft.location} onChange={(e) => set('location', e.target.value)} placeholder="e.g. Kumasi, Ashanti · serves all of Ghana" maxLength={120} />
          </div>
        </section>

        <section className="bg-surface rounded-2xl border border-outline-variant p-lg sm:p-xl space-y-md">
          <h2 className="text-[16px] font-bold text-on-surface">Your service</h2>
          <div>
            <label className={label} htmlFor="title">Listing title</label>
            <input id="title" className="w-full h-11" value={draft.title} onChange={(e) => set('title', e.target.value)} placeholder="e.g. Wedding & event photography" maxLength={90} />
          </div>
          <div>
            <label className={label} htmlFor="description">Description</label>
            <textarea id="description" className="w-full min-h-[140px]" value={draft.description} onChange={(e) => set('description', e.target.value)} maxLength={2000}
              placeholder="What do you offer? What's included, how many people you can serve, how far you travel…" />
            <p className={hint}>{draft.description.trim().length}/2000 · at least 30 characters</p>
          </div>
          <div>
            <label className={label} htmlFor="priceFrom">Starting price <span className="font-normal text-on-surface-variant">(optional)</span></label>
            <div className="relative sm:w-60">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant text-[14px]">GH₵</span>
              <input id="priceFrom" type="number" min={0} inputMode="numeric" className="w-full h-11 !pl-12" value={draft.priceFrom ?? ''}
                onChange={(e) => set('priceFrom', e.target.value === '' ? null : Math.max(0, Number(e.target.value)))} placeholder="e.g. 1500" />
            </div>
            <p className={hint}>Leave empty to show "Contact for price".</p>
          </div>
        </section>

        <section className="bg-surface rounded-2xl border border-outline-variant p-lg sm:p-xl space-y-md">
          <div className="flex items-start justify-between gap-md">
            <div>
              <h2 className="text-[16px] font-bold text-on-surface">Photos</h2>
              <p className="text-[14px] text-on-surface-variant">Up to {MAX_LISTING_IMAGES}. The first photo is your cover. Listings with photos get far more enquiries.</p>
            </div>
            <span className="text-[13px] text-on-surface-variant shrink-0">{draft.images.length}/{MAX_LISTING_IMAGES}</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {draft.images.map((img, i) => (
              <div key={i} className="relative aspect-[4/3] rounded-xl overflow-hidden border border-outline-variant group">
                <img src={img} alt={`Photo ${i + 1}`} className="w-full h-full object-cover" />
                {i === 0 && <span className="absolute left-1.5 top-1.5 text-[11px] font-semibold bg-surface/95 text-on-surface px-1.5 py-0.5 rounded-md">Cover</span>}
                <div className="absolute inset-x-1.5 bottom-1.5 flex justify-between">
                  {i > 0 ? (
                    <button type="button" onClick={() => moveImage(i, 0)} className="h-7 px-2 rounded-md bg-surface/95 text-[11px] font-semibold text-on-surface" aria-label={`Make photo ${i + 1} the cover`}>Make cover</button>
                  ) : <span />}
                  <button type="button" onClick={() => set('images', draft.images.filter((_, j) => j !== i))} className="w-7 h-7 rounded-md bg-surface/95 text-error flex items-center justify-center" aria-label={`Remove photo ${i + 1}`}>
                    <span className="material-symbols-outlined !text-[16px]">close</span>
                  </button>
                </div>
              </div>
            ))}
            {draft.images.length < MAX_LISTING_IMAGES && (
              <button type="button" onClick={() => fileInput.current?.click()} disabled={imageBusy}
                className="aspect-[4/3] rounded-xl border-2 border-dashed border-outline-variant hover:border-primary text-on-surface-variant hover:text-primary flex flex-col items-center justify-center gap-1 text-[13px] font-medium">
                <span className="material-symbols-outlined">{imageBusy ? 'hourglass_top' : 'add_photo_alternate'}</span>
                {imageBusy ? 'Adding…' : 'Add photos'}
              </button>
            )}
          </div>
          <input ref={fileInput} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { addImages(e.target.files); e.target.value = ''; }} />
        </section>

        <section className="bg-surface rounded-2xl border border-outline-variant p-lg sm:p-xl space-y-md">
          <div>
            <h2 className="text-[16px] font-bold text-on-surface">How organizers reach you</h2>
            <p className="text-[14px] text-on-surface-variant">Shown on your listing. Enquiries from the form are emailed to you.</p>
          </div>
          <div className="grid sm:grid-cols-2 gap-md">
            <div className="sm:col-span-2">
              <label className={label} htmlFor="email">Email</label>
              <input id="email" type="email" inputMode="email" className={`w-full h-11 ${draft.email && !emailValid ? '!border-error' : ''}`} value={draft.email} onChange={(e) => set('email', e.target.value)} placeholder="bookings@yourbusiness.com" />
            </div>
            <div>
              <label className={label} htmlFor="whatsapp">WhatsApp number</label>
              <input id="whatsapp" type="tel" inputMode="tel" className="w-full h-11" value={draft.whatsapp} onChange={(e) => set('whatsapp', e.target.value)} placeholder="024 000 0000" />
            </div>
            <div>
              <label className={label} htmlFor="phone">Phone <span className="font-normal text-on-surface-variant">(if different)</span></label>
              <input id="phone" type="tel" inputMode="tel" className="w-full h-11" value={draft.phone} onChange={(e) => set('phone', e.target.value)} placeholder="055 000 0000" />
            </div>
          </div>
        </section>

        <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-md">
          <p className="text-[13px] text-on-surface-variant">{problems.length ? `Still needed: ${problems.join(', ')}.` : 'Looks good.'}</p>
          <div className="flex gap-sm">
            <button type="button" onClick={() => navigate('/vendor')} className="btn-outline">Cancel</button>
            <button type="submit" disabled={saving || imageBusy} className="btn-primary">{saving ? 'Saving…' : isNew ? 'Save listing' : 'Save changes'}</button>
          </div>
        </div>
      </form>
    </main>
  );
}
