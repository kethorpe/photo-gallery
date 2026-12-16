import { useState, type FormEvent } from "react";
import { setNewPassword, signIn, type Owner } from "../auth";

export default function SignIn({ onOwner, onCancel }: { onOwner: (o: Owner | null) => void; onCancel: () => void }) {
  const [step, setStep] = useState<"credentials" | "new-password">("credentials");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fresh, setFresh] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (step === "credentials") {
        const result = await signIn(email, password);
        if (result.status === "new-password-needed") setStep("new-password");
        else finish(result.owner);
      } else {
        finish(await setNewPassword(fresh));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t sign in");
    } finally {
      setBusy(false);
    }
  }

  function finish(owner: Owner | null) {
    if (!owner) {
      setError("That account isn’t the gallery owner.");
      return;
    }
    onOwner(owner);
  }

  return (
    <form className="signin" onSubmit={submit}>
      {step === "credentials" ? (
        <>
          <label className="field">
            Email
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required autoFocus />
          </label>
          <label className="field">
            Password
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          </label>
        </>
      ) : (
        <>
          <p className="hint">First sign-in. Choose a permanent password (12 or more characters, with upper and lower case and a number).</p>
          <label className="field">
            New password
            <input type="password" value={fresh} onChange={(e) => setFresh(e.target.value)} autoComplete="new-password" minLength={12} required autoFocus />
          </label>
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="upload-actions">
        <button type="submit" disabled={busy}>
          {busy ? "Working…" : step === "credentials" ? "Sign in" : "Save password and sign in"}
        </button>
        <button type="button" className="link" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
