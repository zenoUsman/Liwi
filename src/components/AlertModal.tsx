"use client";

import React, { useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, Mail, Send, X } from "lucide-react";
import { sendAlertAction } from "@/app/actions";

export interface AlertDraft {
  type: "payday-digest" | "goaljar-dip" | "splitpay-reminder";
  title: string;
  subtitle: string;
  participants?: string[];
  payload: Record<string, unknown>;
}

interface AlertModalProps {
  draft: AlertDraft | null;
  defaultEmail: string;
  onClose: () => void;
}

export function AlertModal({ draft, defaultEmail, onClose }: AlertModalProps) {
  const [email, setEmail] = useState(defaultEmail);
  const [friendName, setFriendName] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{
    sent: boolean;
    mode: string;
    subject: string;
    previewHtml: string;
    error?: string;
  } | null>(null);

  if (!draft || typeof document === "undefined") return null;

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setSending(true);
    setResult(null);
    try {
      const res = await sendAlertAction({
        type: draft.type,
        email: email.trim(),
        ...draft.payload,
        ...(draft.type === "splitpay-reminder" && friendName.trim()
          ? { friendName: friendName.trim() }
          : {}),
      });
      if (!res.ok) {
        setResult({
          sent: false,
          mode: "error",
          subject: draft.title,
          previewHtml: "",
          error: res.error,
        });
      } else {
        setResult(res.data);
      }
    } catch {
      setResult({
        sent: false,
        mode: "error",
        subject: draft.title,
        previewHtml: "",
        error: "Network error while dispatching email.",
      });
    } finally {
      setSending(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="animate-modal-spring bg-white rounded-3xl max-w-lg w-full border border-[#E4E4E7] overflow-hidden shadow-2xl max-h-[90vh] flex flex-col">
        <div className="px-6 py-4 border-b border-[#E3E7E0] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-[#0E7C5B]" />
            <h3 className="font-semibold text-[#141816] text-base">{draft.title}</h3>
          </div>
          <button onClick={onClose} className="text-[#7F8A83] hover:text-[#141816] cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto">
          <p className="text-xs text-[#58625C]">{draft.subtitle}</p>

          {draft.type === "splitpay-reminder" && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-[#52525B]">
                Which friend are you reminding? (tags their 30-min payment link)
              </div>
              {draft.participants && draft.participants.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {draft.participants.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setFriendName(p)}
                      className={`px-3 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${friendName === p
                          ? "bg-[#059669] text-white border-[#059669]"
                          : "bg-white text-[#52525B] border-[#E4E4E7] hover:border-[#059669]"
                        }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              )}
              <input
                type="text"
                value={friendName}
                onChange={(e) => setFriendName(e.target.value)}
                placeholder="Friend name (e.g. tony)..."
                className="w-full px-3 py-1.5 rounded-xl border border-[#E4E4E7] text-xs text-[#09090B] focus:outline-none focus:border-[#09090B]"
              />
            </div>
          )}

          <form onSubmit={handleSend} className="flex gap-2">
            <input
              type="email"
              required
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="flex-1 px-3 py-2 rounded-xl border border-[#D4DAD2] text-sm focus:outline-none focus:border-[#0E7C5B]"
            />
            <button
              type="submit"
              disabled={sending}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0E7C5B] hover:bg-[#0B664A] disabled:opacity-60 text-white text-xs font-medium cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {sending ? "Sending..." : "Send"}
            </button>
          </form>

          {result && (
            <div className="space-y-3">
              <div
                className={`rounded-xl p-3 text-xs flex items-start gap-2 ${result.sent
                    ? "bg-[#E6F4EF] text-[#0E7C5B] border border-[#B8E3D3]"
                    : "bg-[#FDF1E8] text-[#7A350E] border border-[#F3D5BD]"
                  }`}
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">
                    {result.sent
                      ? `Delivered to ${email}`
                      : "Email preview generated (Resend sandbox/key check)"}
                  </div>
                  {result.error && <div className="mt-0.5 opacity-90">{result.error}</div>}
                </div>
              </div>

              {result.previewHtml && (
                <div className="border border-[#E3E7E0] rounded-xl overflow-hidden">
                  <div className="px-3 py-2 bg-[#F7F8F6] border-b border-[#E3E7E0] text-[11px] font-medium text-[#58625C]">
                    Subject: {result.subject}
                  </div>
                  <iframe
                    title="Resend Email Preview"
                    srcDoc={result.previewHtml}
                    className="w-full h-72 bg-white"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
