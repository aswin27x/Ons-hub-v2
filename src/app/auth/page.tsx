"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function AuthPage() {
  const router = useRouter();
  const [mode,setMode] = useState<"login"|"signup">("login");
  const [email,setEmail] = useState("");
  const [password,setPassword] = useState("");
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      const supabase = createClient();
      const result = mode==="login"
        ? await supabase.auth.signInWithPassword({email,password})
        : await supabase.auth.signUp({email,password,options:{emailRedirectTo:window.location.origin+"/auth/callback"}});
      if (result.error) throw result.error;
      if (mode==="signup"&&!result.data.session) {
        setMessage("Account created. Check your email to confirm your address, then sign in.");
        return;
      }
      router.replace("/"); router.refresh();
    } catch(e) { setMessage(e instanceof Error?e.message:"Authentication failed."); }
    finally { setBusy(false); }
  }
  async function sendResetLink() {
    if (!email.trim()) { setMessage("Enter your account email address first."); return; }
    setBusy(true); setMessage("");
    try {
      const supabase = createClient();
      const redirectTo = new URL("/auth/reset-password", window.location.origin).toString();
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo });
      if (error) throw error;
      setMessage("If an account exists for that email, a password reset link has been sent. Open it on this device to set a new password.");
    } catch(e) { setMessage(e instanceof Error?e.message:"Could not send the reset email. Please try again."); }
    finally { setBusy(false); }
  }
  return <main className="auth-shell"><section className="auth-card">
    <div className="brand auth-brand"><div className="brand-mark">O</div><div><strong>ONS</strong><span>HUB</span></div></div>
    <div className="auth-copy"><div className="eyebrow">SELLER WORKSPACE</div><h1>{mode==="login"?"Welcome back":"Create your account"}</h1><p>Sign in to manage your marketplace operations securely.</p></div>
    <form onSubmit={submit} className="auth-form">
      <label>Email address<input type="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@company.com"/></label>
      <label>Password<input type="password" autoComplete={mode==="login"?"current-password":"new-password"} minLength={8} required value={password} onChange={e=>setPassword(e.target.value)} placeholder="At least 8 characters"/></label>
      {message&&<p className="auth-message" role="status">{message}</p>}
      <button className="primary-button" disabled={busy}>{busy?"Please wait…":mode==="login"?"Sign in":"Create account"}</button>
    </form>
    {mode==="login"&&<p className="auth-switch"><button type="button" disabled={busy} onClick={sendResetLink}>Forgot password?</button></p>}
    <p className="auth-switch">{mode==="login"?"New to ONS Hub?":"Already have an account?"} <button onClick={()=>{setMode(mode==="login"?"signup":"login");setMessage("");}}>{mode==="login"?"Create account":"Sign in"}</button></p>
  </section></main>;
}
