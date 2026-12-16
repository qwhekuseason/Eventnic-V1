import { useState } from 'react';

export interface IssuedAccount {
  name: string;
  email: string;
  password: string;
}

export interface CredentialsOptions {
  title: string;
  description?: string;
  accounts: IssuedAccount[];
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch { /* clipboard blocked: the value is selectable */ }
      }}
      className="shrink-0 h-8 px-2.5 rounded-lg border border-outline-variant text-[12px] font-semibold text-on-surface hover:bg-surface-container inline-flex items-center gap-1"
      aria-label={`Copy ${label}`}
    >
      <span className="material-symbols-outlined !text-[16px]">{done ? 'check' : 'content_copy'}</span>
      {done ? 'Copied' : 'Copy'}
    </button>
  );
}

export default function CredentialsDialog({ title, description, accounts, onClose }: CredentialsOptions & { onClose: () => void }) {
  const all = accounts.map((a) => `${a.name}\nEmail: ${a.email}\nPassword: ${a.password}`).join('\n\n');
  return (
    <div className="fixed inset-0 z-[300] bg-black/50 backdrop-blur-sm flex items-center justify-center p-md" role="dialog" aria-modal="true" aria-labelledby="cred-title">
      <div className="bg-surface rounded-2xl shadow-2xl border border-outline-variant w-full max-w-[480px] max-h-[85vh] flex flex-col">
        <div className="p-lg border-b border-outline-variant">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-full bg-emerald-500/12 text-emerald-600 flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined">key</span>
            </span>
            <h2 id="cred-title" className="text-[18px] font-bold text-on-surface">{title}</h2>
          </div>
          {description && <p className="text-[14px] text-on-surface-variant mt-2">{description}</p>}
        </div>
        <div className="p-lg space-y-md overflow-y-auto">
          {accounts.map((a) => (
            <div key={a.email} className="rounded-xl border border-outline-variant p-md space-y-2">
              <p className="font-semibold text-on-surface">{a.name}</p>
              {([['Email', a.email], ['Password', a.password]] as const).map(([label, value]) => (
                <div key={label} className="flex items-center gap-2">
                  <span className="w-20 text-[12px] text-on-surface-variant shrink-0">{label}</span>
                  <code className="flex-1 min-w-0 truncate font-mono text-[13px] text-on-surface bg-surface-container rounded-md px-2 py-1 select-all">{value}</code>
                  <CopyButton value={value} label={label.toLowerCase()} />
                </div>
              ))}
            </div>
          ))}
          <p className="text-[13px] text-on-surface-variant flex gap-2">
            <span className="material-symbols-outlined !text-[18px] text-amber-600">shield</span>
            Share these privately (e.g. a direct WhatsApp message). This is the only time the password is shown — nominees can change it after signing in.
          </p>
        </div>
        <div className="p-lg border-t border-outline-variant flex flex-col sm:flex-row gap-sm">
          {accounts.length > 1 && <CopyAllButton text={all} />}
          <button type="button" onClick={onClose} className="btn-primary flex-1">Done</button>
        </div>
      </div>
    </div>
  );
}

function CopyAllButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => { try { await navigator.clipboard.writeText(text); setDone(true); } catch { /* ignore */ } }}
      className="btn-outline flex-1"
    >
      {done ? 'Copied all' : 'Copy all'}
    </button>
  );
}

