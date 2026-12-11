"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import bs58 from "bs58";
import { Check, Copy, LogOut, ShieldCheck, User, Wallet, X } from "lucide-react";
import { UserProfile } from "@/lib/types";
import {
  logoutAction,
  requestNonceAction,
  updateUsernameAction,
  verifySolanaLoginAction,
} from "@/app/actions";
import { ShimmerButton } from "./MagicUi";

interface SolanaProvider {
  isPhantom?: boolean;
  isSolflare?: boolean;
  publicKey?: { toString(): string };
  connect: () => Promise<{ publicKey: { toString(): string } }>;
  disconnect?: () => Promise<void>;
  signMessage: (
    message: Uint8Array,
    display?: string
  ) => Promise<{ signature: Uint8Array } | Uint8Array>;
}

declare global {
  interface Window {
    phantom?: { solana?: SolanaProvider };
    solana?: SolanaProvider;
  }
}

interface AuthControlsProps {
  profile: UserProfile | null;
  onProfileChange: (profile: UserProfile | null) => void;
  onAuthSuccess?: () => void;
}

export function AuthControls({ profile, onProfileChange, onAuthSuccess }: AuthControlsProps) {
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [usernameInput, setUsernameInput] = useState(profile?.username || "");
  const [savingName, setSavingName] = useState(false);
  const [copiedWallet, setCopiedWallet] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!showProfileModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowProfileModal(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showProfileModal]);

  const getProvider = (): SolanaProvider | null => {
    if (typeof window === "undefined") return null;
    return window.phantom?.solana || window.solana || null;
  };

  const handleSolanaLogin = async () => {
    setError(null);
    const provider = getProvider();
    if (!provider) {
      setError("Install Phantom or Solflare wallet extension and switch it to Solana Devnet.");
      return;
    }

    setConnecting(true);
    try {
      const resp = await provider.connect();
      const walletAddress = resp.publicKey?.toString() || provider.publicKey?.toString();
      if (!walletAddress) throw new Error("No Solana wallet address returned.");

      const challengeRes = await requestNonceAction({ walletAddress });
      if (!challengeRes.ok) throw new Error(challengeRes.error);

      const encoded = new TextEncoder().encode(challengeRes.data.message);
      const signed = await provider.signMessage(encoded, "utf8");
      const sigBytes = signed instanceof Uint8Array ? signed : signed.signature;
      const signature = bs58.encode(sigBytes);

      const verifiedRes = await verifySolanaLoginAction({
        walletAddress,
        nonce: challengeRes.data.nonce,
        signature,
      });
      if (!verifiedRes.ok) throw new Error(verifiedRes.error);

      onProfileChange(verifiedRes.data.profile);
      setUsernameInput(verifiedRes.data.profile.username);
      onAuthSuccess?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Wallet authentication cancelled.");
    } finally {
      setConnecting(false);
    }
  };

  const handleSaveUsername = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!usernameInput.trim()) return;
    setSavingName(true);
    setError(null);
    try {
      const res = await updateUsernameAction({ username: usernameInput.trim() });
      if (!res.ok) throw new Error(res.error);
      onProfileChange(res.data.profile);
      setUsernameInput(res.data.profile.username);
      setShowProfileModal(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update username.");
    } finally {
      setSavingName(false);
    }
  };

  const handleLogout = async () => {
    try {
      await logoutAction();
      const provider = getProvider();
      await provider?.disconnect?.().catch(() => undefined);
    } finally {
      onProfileChange(null);
      setShowProfileModal(false);
      onAuthSuccess?.();
    }
  };

  const handleCopyWallet = async () => {
    if (!profile) return;
    try {
      await navigator.clipboard.writeText(profile.walletAddress);
      setCopiedWallet(true);
      setTimeout(() => setCopiedWallet(false), 1800);
    } catch {
      // ignore
    }
  };

  if (!profile) {
    return (
      <div className="relative flex items-center">
        <ShimmerButton
          onClick={handleSolanaLogin}
          disabled={connecting}
          className="w-full px-3.5 py-2.5 rounded-xl bg-[#09090B] hover:bg-[#059669] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
        >
          <Wallet className="w-3.5 h-3.5 text-[#34D399]" />
          <span>{connecting ? "Signing..." : "Solana Login"}</span>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/15 text-[#34D399]">
            Devnet
          </span>
        </ShimmerButton>

        {error && (
          <div className="animate-modal-spring absolute right-0 top-12 z-50 w-72 rounded-2xl bg-white border border-[#FECACA] shadow-xl p-3 text-xs text-[#B91C1C]">
            <div className="flex items-start justify-between gap-2">
              <span>{error}</span>
              <button onClick={() => setError(null)} className="cursor-pointer" aria-label="Dismiss error">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const shortWallet = `${profile.walletAddress.slice(0, 4)}...${profile.walletAddress.slice(-4)}`;

  const modalNode =
    showProfileModal && mounted
      ? createPortal(
          <div
            className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowProfileModal(false);
            }}
            role="dialog"
            aria-modal="true"
            aria-label="Solana Profile"
          >
            <div className="animate-modal-spring bg-white rounded-3xl max-w-md w-full border border-[#DCE3DD] overflow-hidden shadow-2xl">
              <div className="p-5 bg-[#102A22] text-white flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#16A36E]/25 text-[#6EE7B7] flex items-center justify-center">
                    <User className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-base font-bold leading-tight">Solana Profile</div>
                    <div className="text-[11px] text-[#6EE7B7] inline-flex items-center gap-1 mt-0.5">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Devnet · TweetNaCl Ed25519 verified
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => setShowProfileModal(false)}
                  className="p-1.5 rounded-lg text-white/70 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                  aria-label="Close profile"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 space-y-5">
                <div>
                  <div className="text-xs font-bold text-[#52605A] mb-1.5">Connected wallet</div>
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#F4F6F3] border border-[#DCE3DD]">
                    <span className="text-xs font-mono text-[#111815] truncate">
                      {profile.walletAddress}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyWallet}
                      className="inline-flex items-center gap-1 text-xs font-bold text-[#0E7C5B] hover:text-[#102A22] cursor-pointer shrink-0"
                      title="Copy wallet address"
                    >
                      {copiedWallet ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <form onSubmit={handleSaveUsername} className="space-y-4">
                  <div>
                    <label className="block text-xs font-bold text-[#52605A] mb-1.5">
                      Display username
                    </label>
                    <div className="flex items-center border border-[#DCE3DD] rounded-xl px-3.5 py-2.5 bg-white focus-within:border-[#16A36E] focus-within:ring-2 focus-within:ring-[#16A36E]/15 transition-all">
                      <span className="text-sm font-bold text-[#7A8881] mr-1">@</span>
                      <input
                        type="text"
                        required
                        minLength={2}
                        maxLength={24}
                        autoFocus
                        value={usernameInput}
                        onChange={(e) => setUsernameInput(e.target.value)}
                        placeholder="yourname"
                        className="w-full text-sm font-medium text-[#111815] focus:outline-none"
                      />
                    </div>
                    <p className="text-[11px] text-[#7A8881] mt-1.5">
                      Shown on your Payday Cards and SplitPay expenses.
                    </p>
                  </div>

                  {error && (
                    <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-xs text-[#C81E1E]">
                      {error}
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-2 border-t border-[#EBF0EC]">
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="fun-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-[#C81E1E] hover:bg-[#FEF2F2] cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Disconnect
                    </button>
                    <button
                      type="submit"
                      disabled={savingName}
                      className="fun-btn px-5 py-2.5 rounded-xl bg-[#102A22] hover:bg-[#16A36E] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      {savingName ? "Saving..." : "Save username"}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <button
        onClick={() => {
          setUsernameInput(profile.username);
          setError(null);
          setShowProfileModal(true);
        }}
        className="fun-btn w-full inline-flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] hover:border-[#09090B] text-xs font-bold text-[#09090B] cursor-pointer"
        title="Manage Solana Devnet profile & username"
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <span className="w-2 h-2 rounded-full bg-[#059669] shrink-0" />
          <span className="truncate">@{profile.username}</span>
        </span>
        <span className="text-[11px] font-medium text-[#71717A] tabular-nums shrink-0">
          {shortWallet}
        </span>
      </button>

      {modalNode}
    </>
  );
}
