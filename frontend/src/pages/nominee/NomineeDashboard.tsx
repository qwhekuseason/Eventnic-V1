import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAuth } from '../../contexts/AuthContext';
import { type NomineeStanding } from '../../contexts/EventsContext';
import { errorMessage } from '../../lib/api';
import { saveMyNomineeProfiles, useMyNominees } from '../../lib/myNominees';
import { compressImage } from '../../utils/imageCompressor';

const voteLink = (s: NomineeStanding) => `${window.location.origin}/event/${s.eventSlug}/vote/${s.categoryId}/${s.nomineeId}`;

/** Uses the native share sheet on phones, otherwise copies the link. */
const shareLink = async (url: string, title: string) => {
  if (navigator.share) {
    try {
      await navigator.share({ title, text: `Vote for me: ${title}`, url });
      return;
    } catch {
      // user dismissed the share sheet — fall back to copying
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast.success('Voting link copied to clipboard!');
  } catch {
    toast.error(`Could not copy the link: ${url}`);
  }
};

export default function NomineeDashboard() {
  const { user } = useAuth();
  const { standings, loading, error: loadError, reload } = useMyNominees();
  const totalVotes = standings.reduce((n, s) => n + s.votes, 0);
  const bestRank = standings.length ? Math.min(...standings.map((s) => s.rank)) : null;

  // The card lives on the nominee profile, so start from it once it loads.
  const [edited, setEdited] = useState<{ bio?: string; socialLink?: string; photo?: string }>({});
  const first = standings[0];
  const bio = edited.bio ?? first?.description ?? '';
  const socialLink = edited.socialLink ?? first?.socialLink ?? '';
  const photo = edited.photo ?? first?.imageUrl ?? undefined;
  const setBio = (v: string) => setEdited((e) => ({ ...e, bio: v }));
  const setSocialLink = (v: string) => setEdited((e) => ({ ...e, socialLink: v }));
  const setPhoto = (v: string) => setEdited((e) => ({ ...e, photo: v }));
  const [photoChanged, setPhotoChanged] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const handlePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Please choose an image file.');
      return;
    }
    try {
      setPhoto(await compressImage(file, 400, 400, 0.8));
      setPhotoChanged(true);
    } catch {
      toast.error('Could not read that image.');
    }
  };

  const handleSave = async () => {
    if (socialLink && !/^https:\/\//i.test(socialLink)) {
      toast.error('Social link must start with https://');
      return;
    }
    setSaving(true);
    try {
      await saveMyNomineeProfiles(standings.map((s) => s.nomineeId), {
        description: bio.trim(),
        socialLink: socialLink.trim(),
        ...(photoChanged && photo ? { imageUrl: photo } : {}),
      });
      await reload();
      setEdited({});
      setPhotoChanged(false);
      toast.success('Profile saved. Your voting page is updated.');
    } catch (err) {
      toast.error(errorMessage(err, 'Failed to save profile'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="pt-lg md:pt-xl pb-xl px-margin">
      <div className="max-w-container-max mx-auto">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-xl gap-md">
          <div>
            <h1 className="text-[22px] sm:text-[26px] font-bold text-on-surface leading-tight">Nominee Dashboard</h1>
            <p className="text-secondary font-body-lg">Manage your campaign, {user?.name}.</p>
          </div>
          <div className="flex gap-sm flex-wrap">
            <Link to="/nominee/results" className="bg-surface border border-outline-variant text-on-surface font-bold px-lg py-sm rounded-full hover:bg-surface-container-low transition-colors shadow-sm flex items-center gap-xs">
              <span className="material-symbols-outlined text-[18px]">bar_chart</span> View Results
            </Link>
            <button
              disabled={!standings.length}
              onClick={() => standings[0] && shareLink(voteLink(standings[0]), `${user?.name} — ${standings[0].category}`)}
              title={standings.length ? 'Share your voting link' : 'You need a nomination before you can share'}
              className="disabled:opacity-50 disabled:cursor-not-allowed bg-primary text-white font-bold px-lg py-sm rounded-full hover:bg-primary-container hover:text-on-primary-container transition-colors shadow-md flex items-center gap-xs">
              <span className="material-symbols-outlined text-[18px]">share</span> Share Campaign
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-xl">
          {/* Left Column - Stats */}
          <div className="md:col-span-1 space-y-lg">
            <div className="bg-gradient-premium rounded-2xl p-xl text-white shadow-lg text-center relative overflow-hidden">
              <div className="absolute top-0 right-0 w-32 h-32 bg-white/10 rounded-full blur-2xl -mr-10 -mt-10"></div>
              <h2 className="font-body-md uppercase tracking-wider mb-sm font-bold text-white/80">Total Votes</h2>
              <div className="font-display text-[64px] leading-none mb-xs">{totalVotes.toLocaleString()}</div>
              <div className="font-body-sm bg-white/20 inline-block px-sm py-xs rounded-full">
                {bestRank ? `Best rank: #${bestRank}` : 'No nominations yet'}
              </div>
            </div>

            <div className="bg-surface rounded-2xl p-lg border border-outline-variant shadow-sm">
              <h3 className="font-bold text-on-surface mb-sm">Current Nominations</h3>
              {loading ? (
                <div className="space-y-sm" aria-busy="true">{[0, 1].map((i) => <div key={i} className="h-12 rounded-lg bg-surface-container animate-pulse" />)}</div>
              ) : loadError ? (
                <p className="text-error font-body-sm">{loadError}</p>
              ) : standings.length === 0 ? (
                <p className="text-secondary font-body-sm">
                  You aren't nominated in any events yet. When an organizer adds you
                  {` with ${user?.email || user?.phone || 'your email or phone'}`}, it shows up here.
                </p>
              ) : (
                <div className="space-y-sm">
                  {standings.map((s) => (
                    <div key={s.nomineeId} className="flex justify-between items-center bg-surface-container-lowest p-sm rounded-lg">
                      <div>
                        <div className="font-bold text-on-surface text-sm">{s.category}</div>
                        <div className="text-secondary text-xs">{s.eventTitle}{s.code ? ` · Code ${s.code}` : ''}{s.ussdCode ? ` · USSD ${s.ussdCode}` : ''}</div>
                      </div>
                      <div className="flex items-center gap-xs">
                        <span className={`text-xs font-bold px-sm py-xs rounded-full ${s.rank === 1 ? 'bg-emerald-100 text-emerald-700' : 'bg-secondary-container text-on-secondary-container'}`}>#{s.rank} of {s.totalNominees}</span>
                        <button onClick={() => shareLink(voteLink(s), `${user?.name} — ${s.category}`)} title="Copy voting link" className="text-secondary hover:text-primary">
                          <span className="material-symbols-outlined text-[18px]">link</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right Column - Profile Edit */}
          <div className="md:col-span-2">
            <div className="bg-surface rounded-2xl p-lg md:p-xl border border-outline-variant shadow-sm">
              <h2 className="font-headline-sm font-bold text-on-surface mb-lg">Public Campaign Profile</h2>

              <div className="flex flex-col sm:flex-row gap-lg mb-xl">
                <div className="w-32 h-32 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center flex-shrink-0 text-[40px] font-bold overflow-hidden">
                  {photo ? <img src={photo} alt={user?.name} className="w-full h-full object-cover" /> : user?.name?.charAt(0) || 'N'}
                </div>
                <div>
                  <h3 className="font-bold text-on-surface text-lg">{user?.name}</h3>
                  <p className="text-secondary font-body-sm mb-md">{user?.email}</p>
                  <input ref={fileInput} type="file" accept="image/*" className="hidden" onChange={handlePhoto} />
                  <button onClick={() => fileInput.current?.click()} className="text-primary font-bold font-label-md border border-primary px-md py-sm rounded-full hover:bg-primary-container">
                    {photo ? 'Change Photo' : 'Upload Photo'}
                  </button>
                  {photoChanged && <p className="text-xs text-secondary mt-xs">Click Save Profile to publish your new photo.</p>}
                </div>
              </div>

              <div className="space-y-md">
                <div>
                  <label className="block text-on-surface font-bold font-label-md mb-xs">Campaign Bio / Message</label>
                  <textarea
                    className="w-full bg-surface border border-outline-variant rounded-xl p-md text-on-surface font-body-md focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary min-h-[120px]"
                    value={bio}
                    maxLength={1000}
                    placeholder="Tell voters why they should support you…"
                    onChange={(e) => setBio(e.target.value)}
                  ></textarea>
                  <p className="text-secondary text-xs mt-xs">This message will be visible to everyone on the voting page.</p>
                </div>

                <div>
                  <label className="block text-on-surface font-bold font-label-md mb-xs">Social Links</label>
                  <input type="url" value={socialLink} onChange={(e) => setSocialLink(e.target.value)} placeholder="https://instagram.com/yourhandle" className="w-full bg-surface border border-outline-variant rounded-xl p-md text-on-surface font-body-md focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary" />
                </div>

                <div className="pt-sm">
                  <button onClick={handleSave} disabled={saving || standings.length === 0} className="bg-primary text-white font-bold px-xl py-sm rounded-full shadow-md hover:scale-105 transition-transform w-full sm:w-auto disabled:opacity-60 disabled:hover:scale-100">
                    {saving ? 'Saving…' : 'Save Profile'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
