import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useEvents } from '../contexts/EventsContext';

export default function PublicVotingPage() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const { getEvent } = useEvents();
  const [selectedCategoryTab, setSelectedCategoryTab] = useState<string>('all');

  const event = getEvent(slug || '');
  const votePrice = event?.votePrice || 0;

  if (!event || !event.votingEnabled) {
    return (
      <main className="pt-[140px] pb-xxl max-w-container-max mx-auto px-margin text-center min-h-[60vh] flex flex-col items-center justify-center">
        <div className="w-20 h-20 rounded-full bg-surface-container flex items-center justify-center mx-auto mb-lg text-secondary">
          <span className="material-symbols-outlined text-[40px]">how_to_vote</span>
        </div>
        <h1 className="font-display text-[32px] text-on-surface mb-sm">Voting Not Available</h1>
        <p className="text-secondary max-w-md mx-auto mb-xl">
          This event does not currently have public voting enabled or voting has concluded.
        </p>
        <Link to="/explore" className="bg-primary text-white px-xl py-md rounded-xl font-bold shadow-md hover:shadow-lg transition-all">
          Browse Events
        </Link>
      </main>
    );
  }

  const handleVoteClick = (categoryId: string, nomineeId: string) => {
    navigate(`/event/${event.slug}/vote/${categoryId}/${nomineeId}`);
  };

  const categories = event.votingCategories || [];
  const activeCategories = selectedCategoryTab === 'all'
    ? categories
    : categories.filter((c) => c.id === selectedCategoryTab);

  const ussdCode = `*347*88*${event.id.slice(0, 4).toUpperCase()}#`;

  return (
    <main className="min-h-screen bg-background pt-[110px] pb-xxl">
      {/* Event Header Banner */}
      <section className="relative overflow-hidden bg-surface border-b border-outline-variant py-xl mb-xl">
        <div className="absolute top-0 right-0 w-[500px] h-[500px] bg-primary/10 rounded-full blur-[120px] pointer-events-none"></div>
        <div className="max-w-container-max mx-auto px-margin relative z-10">
          <Link
            to={`/event/${event.slug}`}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-primary bg-primary/10 hover:bg-primary/20 border border-primary/20 px-3.5 py-1.5 rounded-full transition-all mb-md"
          >
            <span className="material-symbols-outlined text-[16px]">arrow_back</span>
            Back to Event Overview
          </Link>

          <div className="flex flex-col md:flex-row md:items-end justify-between gap-lg">
            <div>
              <div className="flex flex-wrap items-center gap-xs mb-xs">
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20 flex items-center gap-1">
                  <span className="material-symbols-outlined text-[14px]">how_to_vote</span> Official Voting Hub
                </span>
                {votePrice > 0 ? (
                  <span className="px-3 py-1 rounded-full text-xs font-bold bg-primary/10 text-primary border border-primary/20">
                    Paid Voting · GH₵ {votePrice.toFixed(2)} per vote
                  </span>
                ) : (
                  <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                    Free / Public Voting
                  </span>
                )}
              </div>
              <h1 className="font-display text-[32px] md:text-[46px] text-on-surface leading-tight">
                {event.title}
              </h1>
              <p className="font-body-md text-secondary mt-1 max-w-2xl">
                Cast your official votes for the outstanding individuals and organizations nominated in this event.
              </p>
            </div>

            {/* USSD Box */}
            <div className="bg-surface-container-lowest border-2 border-primary/20 rounded-2xl p-md md:p-lg flex items-center gap-md shadow-sm shrink-0">
              <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center text-primary shrink-0">
                <span className="material-symbols-outlined text-[26px]">dialpad</span>
              </div>
              <div>
                <span className="text-[11px] uppercase tracking-wider font-bold text-secondary block">Vote via Mobile Phone</span>
                <a href={`tel:${ussdCode}`} className="font-mono text-base md:text-lg font-bold text-primary hover:underline">
                  {ussdCode}
                </a>
                <span className="text-[11px] text-secondary block mt-0.5">Works on MTN, Telecel, AT</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Main Content Area */}
      <div className="max-w-container-max mx-auto px-margin">
        {/* Category Pills Navigation */}
        {categories.length > 1 && (
          <div className="flex items-center gap-xs overflow-x-auto pb-sm mb-xl no-scrollbar">
            <button
              onClick={() => setSelectedCategoryTab('all')}
              className={`px-lg py-2 rounded-full text-xs font-bold whitespace-nowrap transition-all ${
                selectedCategoryTab === 'all'
                  ? 'bg-primary text-white shadow-md'
                  : 'bg-surface border border-outline-variant text-secondary hover:text-on-surface hover:bg-surface-container'
              }`}
            >
              All Categories ({categories.length})
            </button>
            {categories.map((c) => (
              <button
                key={c.id}
                onClick={() => setSelectedCategoryTab(c.id)}
                className={`px-lg py-2 rounded-full text-xs font-bold whitespace-nowrap transition-all ${
                  selectedCategoryTab === c.id
                    ? 'bg-primary text-white shadow-md'
                    : 'bg-surface border border-outline-variant text-secondary hover:text-on-surface hover:bg-surface-container'
                }`}
              >
                {c.name} ({c.nominees.length})
              </button>
            ))}
          </div>
        )}

        {/* Voting Categories Grid */}
        <div className="space-y-xxl">
          {activeCategories.map((cat) => {
            const totalCategoryVotes = cat.nominees.reduce((n, x) => n + (x.votes || 0), 0);
            const sortedNominees = [...cat.nominees].sort((a, b) => (b.votes || 0) - (a.votes || 0));

            return (
              <section key={cat.id} className="space-y-md">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-sm border-b border-outline-variant gap-xs">
                  <div>
                    <h2 className="font-display text-[24px] md:text-[28px] text-on-surface">{cat.name}</h2>
                    <span className="text-xs text-secondary">{cat.nominees.length} Nominee{cat.nominees.length === 1 ? '' : 's'} competing</span>
                  </div>
                  <div className="text-xs font-bold text-primary bg-primary/10 px-3 py-1 rounded-full w-fit">
                    {totalCategoryVotes.toLocaleString()} Total Votes Cast
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-lg">
                  {sortedNominees.map((nom, index) => {
                    const share = totalCategoryVotes > 0 ? Math.round(((nom.votes || 0) / totalCategoryVotes) * 100) : 0;
                    const isLeader = index === 0 && (nom.votes || 0) > 0;

                    return (
                      <motion.div
                        key={nom.id}
                        initial={{ opacity: 0, y: 15 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.3 }}
                        className={`bg-surface border rounded-3xl p-lg flex flex-col text-center shadow-sm hover:shadow-md transition-all relative overflow-hidden group ${
                          isLeader ? 'border-primary/50 ring-1 ring-primary/20' : 'border-outline-variant'
                        }`}
                      >
                        {isLeader && (
                          <div className="absolute top-3 left-3 bg-gradient-premium text-white text-[10px] font-bold px-2 py-0.5 rounded-full shadow-sm flex items-center gap-1">
                            <span className="material-symbols-outlined text-[12px]">award_star</span> Current Leader
                          </div>
                        )}

                        {/* Nominee Avatar */}
                        <div className="w-24 h-24 rounded-full mx-auto my-md overflow-hidden bg-surface-container-high flex items-center justify-center border-4 border-surface shadow-md relative group-hover:scale-105 transition-transform">
                          {nom.imageUrl ? (
                            <img className="w-full h-full object-cover" src={nom.imageUrl} alt={nom.name || 'Nominee'} />
                          ) : (
                            <span className="material-symbols-outlined text-[44px] text-secondary">person</span>
                          )}
                        </div>

                        {/* Name and Code */}
                        <h3 className="font-display text-[18px] font-bold text-on-surface line-clamp-1">{nom.name}</h3>
                        <div className="inline-flex items-center gap-1 bg-surface-container-high text-secondary text-[11px] font-bold px-2.5 py-0.5 rounded-md mx-auto my-1">
                          CODE: <span className="text-primary font-mono">{nom.id.slice(0, 4).toUpperCase()}</span>
                        </div>
                        <p className="text-secondary font-body-sm text-xs line-clamp-2 my-2 flex-grow">
                          {nom.description || 'Nominated for outstanding achievements in this category.'}
                        </p>

                        {/* Vote Stats */}
                        <div className="my-md bg-surface-container-lowest p-sm rounded-xl border border-outline-variant/60">
                          <div className="flex justify-between text-xs font-bold mb-1">
                            <span className="text-on-surface">{(nom.votes || 0).toLocaleString()} votes</span>
                            <span className="text-primary">{share}%</span>
                          </div>
                          <div className="w-full bg-surface-container-high h-2 rounded-full overflow-hidden">
                            <div
                              className="bg-gradient-premium h-full rounded-full transition-all duration-500"
                              style={{ width: `${Math.max(share, 2)}%` }}
                            ></div>
                          </div>
                        </div>

                        {/* Action Button */}
                        <button
                          onClick={() => handleVoteClick(cat.id, nom.id)}
                          className="w-full py-2.5 bg-primary hover:bg-primary/90 text-white rounded-xl font-bold font-label-md text-sm shadow-sm hover:shadow transition-all flex items-center justify-center gap-1.5 active:scale-95"
                        >
                          <span className="material-symbols-outlined text-[18px]">how_to_vote</span>
                          Vote for {nom.name.split(' ')[0]}
                        </button>
                      </motion.div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </main>
  );
}
