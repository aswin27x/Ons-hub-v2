"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [password,setPassword] = useState("");
  const [confirmPassword,setConfirmPassword] = useState("");
  const [ready,setReady] = useState(false);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");

  useEffect(() => {
    let active = true;
    const supabase = createClient();
    supabase.auth.getSession().then(({data,error}) => {
      if (!active) return;
      if (error || !data.session) {
        setMessage("This reset link is invalid or has expired. Request a new password reset email.");
      }
      setReady(true);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((event,session) => {
      if (!active) return;
      if (event === "PASSWORD_RECOVERY" && session) {
        setMessage("");
        setReady(true);
      }
    });
    return () => { active = false; listener.subscription.unsubscribe(); };
  }, []);

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password.length < 8) { setMessage("Use at least 8 characters for your new password."); return; }
    if (password !== confirmPassword) { setMessage("The passwords do not match."); return; }
    setBusy(true); setMessage("");
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      await supabase.auth.signOut();
      setMessage("Your password has been updated. Please sign in with your new password.");
      window.setTimeout(() => router.replace("/auth"), 1200);
    } catch(e) {
      setMessage(e instanceof Error ? e.message : "Could not update your password. Request a new reset link and try again.");
    } finally { setBusy(false); }
  }

  return <main className="auth-shell"><section className="auth-card">
    <div className="brand auth-brand"><div className="brand-mark">O</div><div><strong>ONS</strong><span>HUB</span></div></div>
    <div className="auth-copy"><div className="eyebrow">ACCOUNT SECURITY</div><h1>Set a new password</h1><p>Choose a new password for your ONS Hub account.</p></div>
    {ready && !message.includes("invalid or has expired") ? <form onSubmit={submit} className="auth-form">
      <label>New password<input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={e=>setPassword(e.target.value)} placeholder="At least 8 characters"/></label>
      <label>Confirm new password<input type="password" autoComplete="new-password" minLength={8} required value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} placeholder="Enter it again"/></label>
      {message&&<p className="auth-message" role="status">{message}</p>}
      <button className="primary-button" disabled={busy}>{busy?"Updating…":"Update password"}</button>
    </form> : <p className="auth-message" role="status">{message || "Checking your reset link…"}</p>}
    <p className="auth-switch"><button type="button" onClick={()=>router.replace("/auth")}>Back to sign in</button></p>
  </section></main>;
}
