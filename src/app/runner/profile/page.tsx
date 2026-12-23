"use client";

import { clearSavedPages } from "@/lib/bib-cache";
import { ArrowLeft, CircleAlert, CircleCheck, Keyboard, LoaderCircle, Lock, LogOut, ShieldCheck, TriangleAlert } from "lucide-react"
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import DocumentCapture from "@/components/profile/document-capture";
import { ThemeSelect } from "@/components/theme-toggle";
import { deleteRunnerAccount, storeEncryptedIc } from "@/lib/actions/account";
import { profileGateMissing, profileIcBlockReason, profileSaveErrors } from "@/lib/profile-validation";
import { validateIdentityInput } from "@/lib/nric";
import { useRouter } from "next/navigation";
import { useState, useEffect } from "react";
import Link from "next/link";


export default function RunnerProfilePage() {
  const { user } = useAuth();
  const supabase = createClient();
  const router = useRouter();

  const [profile, setProfile] = useState<{
    pdpa_agreed?: boolean
    ic_encrypted?: string | null
    ic_document_path?: string | null
    ic_document_mime?: string | null
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ full_name?: string; pdpa?: string }>({});

  const [formData, setFormData] = useState({
    full_name: "",
    phone: "",
    dob: "",
    gender: "",
    t_shirt_size: "",
    emergency_contact_name: "",
    emergency_contact_phone: "",
  });

  // IC/document paths are blocked until the SAVED profile passes the same
  // preconditions the save applies to — the server (`storeEncryptedIc`)
  // validates the DB row, so the gate must reflect that row, not unsaved
  // in-progress edits (mirrors migration 072).
  const [lastSavedProfile, setLastSavedProfile] = useState<{
    full_name: string
    dob: string
    gender: string
    phone: string
    pdpa_agreed: boolean | null
  } | null>(null);
  const savedIncomplete = profileIcBlockReason({
    full_name: lastSavedProfile?.full_name,
    dob: lastSavedProfile?.dob,
    gender: lastSavedProfile?.gender,
    pdpa_agreed: lastSavedProfile?.pdpa_agreed,
  });
  const icBlockReason =
    lastSavedProfile === null
      ? null // fetchProfile still running; don't block prematurely.
      : savedIncomplete
        ? "Save your profile before uploading your document."
        : null;

  // What the proxy's runner-route gate still needs, from the SAVED row —
  // without this the gate silently bounces every nav link back here.
  const gateMissing = profileGateMissing(
    lastSavedProfile && {
      ...lastSavedProfile,
      ic_encrypted: profile?.ic_encrypted,
      ic_document_path: profile?.ic_document_path,
    }
  );
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const [icInput, setIcInput] = useState("");
  const [icSaving, setIcSaving] = useState(false);
  const [icError, setIcError] = useState<string | null>(null);
  const [icSaved, setIcSaved] = useState(false);
  const [icNeedsReview, setIcNeedsReview] = useState(false);
  const [icWarnings, setIcWarnings] = useState<string[]>([]);
  const [editingIc, setEditingIc] = useState(false);

  const [deleteStep, setDeleteStep] = useState<'idle' | 'confirm' | 'deleting'>('idle')
  const [deleteConfirm, setDeleteConfirm] = useState('')
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [loggingOut, setLoggingOut] = useState(false)
  const [logoutError, setLogoutError] = useState<string | null>(null)

  useEffect(() => {
    const fetchProfile = async () => {
      const { data } = await supabase
        .from("runner_profiles")
        .select("*")
        .eq("user_id", user?.id)
        .maybeSingle();

      if (data) {
        setProfile(data);
        setFormData({
          full_name: data.full_name || "",
          phone: data.phone || "",
          dob: data.dob || "",
          gender: data.gender || "",
          t_shirt_size: data.t_shirt_size || "",
          emergency_contact_name: data.emergency_contact_name || "",
          emergency_contact_phone: data.emergency_contact_phone || "",
        });
        setLastSavedProfile({
          full_name: data.full_name || "",
          dob: data.dob || "",
          gender: data.gender || "",
          phone: data.phone || "",
          pdpa_agreed: data.pdpa_agreed ?? null,
        });
      } else {
        setLastSavedProfile({ full_name: "", dob: "", gender: "", phone: "", pdpa_agreed: null });
      }
      setLoading(false);
    };

    if (user) {
      fetchProfile();
    }
  }, [user, supabase]);

  const updateField = (
    key: keyof typeof formData,
    value: string
  ) => {
    setFormData((prev) => ({ ...prev, [key]: value }));
    if (saveError) setSaveError(null);
    if (key === "full_name") setFieldErrors((prev) => ({ ...prev, full_name: undefined }));
  };

  const pdpaChecked = profile?.pdpa_agreed === true;

  const validateSave = () => {
    const errors = profileSaveErrors(formData.full_name, pdpaChecked);
    setFieldErrors(errors);
    return Object.values(errors).filter(Boolean).length === 0;
  };

  const handleSave = async () => {
    if (saving) return;
    if (!validateSave()) {
      setSaveError("Please fix the highlighted fields before saving.");
      return;
    }
    setSaving(true);
    setSaveError(null);
    setSaveNotice(null);

    try {
      const { error } = await supabase.from("runner_profiles").upsert({
        user_id: user?.id,
        full_name: formData.full_name.trim(),
        phone: formData.phone,
        dob: formData.dob,
        gender: formData.gender,
        t_shirt_size: formData.t_shirt_size,
        emergency_contact_name: formData.emergency_contact_name,
        emergency_contact_phone: formData.emergency_contact_phone,
        pdpa_agreed: pdpaChecked,
      }, { onConflict: "user_id" });

      if (error) {
        setSaveError(error.message);
        return;
      }
      // The DB row is now authoritative — refresh the IC-gate snapshot so
      // the gate reflects what storeEncryptedIc will validate.
      const saved = {
        full_name: formData.full_name.trim(),
        dob: formData.dob,
        gender: formData.gender,
        phone: formData.phone,
        pdpa_agreed: pdpaChecked,
      };
      setLastSavedProfile(saved);
      // The proxy would just bounce /runner back here, so stay and say why.
      const stillMissing = profileGateMissing({
        ...saved,
        ic_encrypted: profile?.ic_encrypted,
        ic_document_path: profile?.ic_document_path,
      });
      if (stillMissing.length > 0) {
        setSaveNotice(`Saved. To unlock the app, still add: ${stillMissing.join(", ")}.`);
        return;
      }
      // Navigate so the proxy profile gate re-evaluates — router.refresh()
      // doesn't re-run the middleware/proxy on the client.
      router.push("/runner");
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Failed to save profile");
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogoutError(null);

    const { error } = await supabase.auth.signOut();
    if (error) {
      // Session may still be valid — stay here rather than pretend we logged out.
      setLogoutError(error.message || "Failed to log out. Please try again.");
      setLoggingOut(false);
      return;
    }
    await clearSavedPages();
    router.push("/login");
  };

  const handleSaveIc = async () => {
    if (icBlockReason) {
      setIcError(icBlockReason);
      return;
    }
    const ic = icInput.trim();

    // Light UX mirror of the backend rules (src/lib/nric.ts).
    if (/\s/.test(ic)) {
      setIcError("Remove spaces — enter NRIC as 000000-00-0000 or a passport number.");
      return;
    }
    const check = validateIdentityInput(ic);
    if (!check.valid) {
      setIcError(check.error);
      return;
    }

    setIcSaving(true);
    setIcError(null);
    setIcSaved(false);
    setIcNeedsReview(false);
    setIcWarnings([]);

    try {
      // Cross-check against the SAVED dob/gender (the DB row), not unsaved
      // edits — matches what Django validates against the stored profile.
      const { needs_review, warnings } = await storeEncryptedIc(
        ic,
        lastSavedProfile?.dob || lastSavedProfile?.gender
          ? { dob: lastSavedProfile?.dob || undefined, gender: lastSavedProfile?.gender || undefined }
          : undefined
      );
      setProfile((prev) => ({ ...prev, ic_encrypted: "stored" }));
      setIcInput("");
      setIcSaved(true);
      setIcNeedsReview(needs_review);
      setIcWarnings(warnings);
      setEditingIc(false);
    } catch (err) {
      setIcError(err instanceof Error ? err.message : "Failed to save IC number");
    } finally {
      setIcSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col w-full min-h-full bg-background items-center justify-center">
        <LoaderCircle className="size-[32px] text-muted-foreground animate-spin" />
      </div>
    );
  }

  return (
    <div className="flex flex-col w-full min-h-full bg-background">
      {/* Sticky Header */}
      <header className="sticky top-0 z-40 bg-background/90 backdrop-blur-xl border-b border-border">
        <div className="flex items-center h-14 px-4 pt-safe">
          <Link href="/runner" className="w-10 h-10 flex items-center justify-center rounded-full text-muted-foreground active:bg-card transition-colors -ml-2">
            <ArrowLeft className="size-[24px]" />
          </Link>
          <div className="flex-1 flex flex-col items-center mr-8 truncate">
            <h1 className="text-[16px] font-medium text-foreground leading-tight">
              Profile
            </h1>
          </div>
        </div>
      </header>

      <div className="flex flex-col px-5 py-6 gap-6 max-w-sm w-full mx-auto pb-24">

        {gateMissing.length > 0 && (
          <div role="status" className="flex items-start gap-2 rounded-xl bg-warning/10 border border-warning/30 px-4 py-3 text-[13px] text-warning">
            <CircleAlert className="size-[18px] shrink-0 mt-0.5" />
            <span>
              <span className="font-medium">Finish your profile to unlock Pelikat.</span>{" "}
              Still needed: {gateMissing.join(", ")}. Save your details first, then add your IC/passport below.
            </span>
          </div>
        )}
        {/* Personal Info */}
        <section className="bg-card rounded-2xl border border-border/60 overflow-hidden">
          <div className="p-5 border-b border-border/60">
            <h2 className="text-[16px] font-medium text-foreground">Personal information</h2>
            <p className="text-[12px] text-muted-foreground">Your basic details</p>
          </div>
          <div className="p-5 flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="full_name" className="text-[12px] font-medium text-muted-foreground ml-1">Full name</label>
              <input
                id="full_name"
                type="text"
                value={formData.full_name}
                onChange={(e) => updateField("full_name", e.target.value)}
                className="w-full h-12 px-4 rounded-xl bg-muted border border-border text-[14px] text-foreground focus:outline-none focus:border-primary/50"
              />
              {fieldErrors.full_name && (
                <p className="text-[12px] text-destructive ml-1">{fieldErrors.full_name}</p>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="phone" className="text-[12px] font-medium text-muted-foreground ml-1">Phone number</label>
              <input
                id="phone"
                type="tel"
                value={formData.phone}
                onChange={(e) => updateField("phone", e.target.value)}
                className="w-full h-12 px-4 rounded-xl bg-muted border border-border text-[14px] text-foreground focus:outline-none focus:border-primary/50"
              />
            </div>
            <div className="flex flex-col gap-1.5 opacity-60">
              <label htmlFor="email" className="text-[12px] font-medium text-muted-foreground ml-1">Email</label>
              <input
                id="email"
                type="email"
                value={user?.email || ""}
                disabled
                className="w-full h-12 px-4 rounded-xl bg-muted border border-border text-[14px] text-foreground"
              />
            </div>
          </div>
        </section>

        {/* Runner Details */}
        <section className="bg-card rounded-2xl border border-border/60 overflow-hidden">
          <div className="p-5 border-b border-border/60">
            <h2 className="text-[16px] font-medium text-foreground">Runner details</h2>
            <p className="text-[12px] text-muted-foreground">Information for event registration</p>
          </div>
          <div className="p-5 flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="dob" className="text-[12px] font-medium text-muted-foreground ml-1">Date of birth</label>
              <input
                id="dob"
                type="date"
                value={formData.dob}
                onChange={(e) => updateField("dob", e.target.value)}
                className="w-full h-12 px-4 rounded-xl bg-muted border border-border text-[14px] text-foreground focus:outline-none focus:border-primary/50"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="gender" className="text-[12px] font-medium text-muted-foreground ml-1">Gender</label>
              <Select value={formData.gender || undefined} onValueChange={(v) => updateField("gender", v)}>
                <SelectTrigger id="gender" className="w-full h-12 rounded-xl bg-muted text-[14px]">
                  <SelectValue placeholder="Select gender" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="M">Male</SelectItem>
                  <SelectItem value="F">Female</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="t_shirt_size" className="text-[12px] font-medium text-muted-foreground ml-1">T-shirt size</label>
              <Select value={formData.t_shirt_size || undefined} onValueChange={(v) => updateField("t_shirt_size", v)}>
                <SelectTrigger id="t_shirt_size" className="w-full h-12 rounded-xl bg-muted text-[14px]">
                  <SelectValue placeholder="Select size" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="XS">XS</SelectItem>
                  <SelectItem value="S">S</SelectItem>
                  <SelectItem value="M">M</SelectItem>
                  <SelectItem value="L">L</SelectItem>
                  <SelectItem value="XL">XL</SelectItem>
                  <SelectItem value="XXL">XXL</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </section>

        {/* Emergency Contact */}
        <section className="bg-card rounded-2xl border border-border/60 overflow-hidden">
          <div className="p-5 border-b border-border/60">
            <h2 className="text-[16px] font-medium text-foreground">Emergency contact</h2>
            <p className="text-[12px] text-muted-foreground">Contacted in case of an emergency on race day</p>
          </div>
          <div className="p-5 flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="emergency_contact_name" className="text-[12px] font-medium text-muted-foreground ml-1">Contact name</label>
              <input
                id="emergency_contact_name"
                type="text"
                value={formData.emergency_contact_name}
                onChange={(e) => updateField("emergency_contact_name", e.target.value)}
                className="w-full h-12 px-4 rounded-xl bg-muted border border-border text-[14px] text-foreground focus:outline-none focus:border-primary/50"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="emergency_contact_phone" className="text-[12px] font-medium text-muted-foreground ml-1">Contact phone</label>
              <input
                id="emergency_contact_phone"
                type="tel"
                value={formData.emergency_contact_phone}
                onChange={(e) => updateField("emergency_contact_phone", e.target.value)}
                className="w-full h-12 px-4 rounded-xl bg-muted border border-border text-[14px] text-foreground focus:outline-none focus:border-primary/50"
              />
            </div>
          </div>
        </section>

        {/* PDPA */}
        <section className="bg-card rounded-2xl border border-border/60 overflow-hidden p-5">
          <h2 className="text-[16px] font-medium text-foreground mb-1">PDPA consent</h2>
          <div className="flex items-start gap-3 mt-4">
            <div className="pt-1">
              <input
                type="checkbox"
                id="pdpa"
                checked={profile?.pdpa_agreed || false}
                onChange={(e) => {
                  const checked = e.target.checked
                  setProfile({ ...profile, pdpa_agreed: checked })
                  if (checked) setFieldErrors((prev) => ({ ...prev, pdpa: undefined }))
                }}
                className="w-5 h-5 rounded border-border bg-muted text-primary focus:ring-primary/50"
              />
            </div>
            <label htmlFor="pdpa" className="text-[13px] text-muted-foreground leading-relaxed">
              I consent to the collection and processing of my personal data in accordance with the{" "}
              <Link
                href="/privacy"
                target="_blank"
                rel="noopener noreferrer"
                className="underline text-foreground hover:text-primary"
              >
                Privacy Policy
              </Link>{" "}
              (PDPA).
            </label>
          </div>
          {fieldErrors.pdpa && (
            <p className="text-[12px] text-destructive mt-2">{fieldErrors.pdpa}</p>
          )}
        </section>

        <DocumentCapture
          uploadBlocked={icBlockReason}
          onDocumentChange={(path) => setProfile((prev) => ({ ...prev, ic_document_path: path }))}
          currentDocument={{
            path: profile?.ic_document_path || null,
            mime: profile?.ic_document_mime || null,
          }}
        />

        {/* Manual IC/Passport fallback */}
        <section className="bg-card rounded-2xl border border-border/60 overflow-hidden">
          <div className="p-5 border-b border-border/60">
            <h3 className="text-[16px] font-medium text-foreground flex items-center gap-2">
              <Keyboard className="size-[20px] text-primary" />
              Enter IC/passport manually
            </h3>
            <p className="text-[12px] text-muted-foreground mt-1 leading-relaxed">
              No photo handy? Type your IC or passport number instead. It is encrypted before storage and never shown again.
            </p>
          </div>

          <div className="p-5 flex flex-col gap-4">
            {profile?.ic_encrypted && (
              <div className="flex items-center gap-2 rounded-xl bg-success/10 border border-success/20 px-4 py-3 text-[13px] text-success font-medium">
                <ShieldCheck className="size-[18px]" />
                IC/passport number securely stored
              </div>
            )}

            {profile?.ic_encrypted && !editingIc ? (
              <button
                type="button"
                onClick={() => {
                  setEditingIc(true)
                  setIcInput("")
                  setIcError(null)
                  setIcSaved(false)
                  setIcNeedsReview(false)
                  setIcWarnings([])
                }}
                className="w-full py-3 rounded-xl bg-accent text-foreground text-[13px] font-medium flex items-center justify-center gap-2 active:scale-[0.98] transition-transform"
              >
                <Keyboard className="size-[16px]" />
                Change IC / passport number
              </button>
            ) : (
              <>
                {icBlockReason ? (
                  <p className="text-[12px] text-muted-foreground">{icBlockReason}</p>
                ) : null}

                <div className="flex flex-col gap-1.5">
                  <label htmlFor="ic_number" className="text-[12px] font-medium text-muted-foreground ml-1">
                    {profile?.ic_encrypted ? "New IC / passport number" : "IC / passport number"}
                  </label>
                  <input
                    id="ic_number"
                    type="text"
                    value={icInput}
                    onChange={(e) => {
                      setIcInput(e.target.value)
                      setIcError(null)
                      setIcSaved(false)
                    }}
                    placeholder="000000-00-0000"
                    className="w-full h-12 px-4 rounded-xl bg-muted border border-border text-[14px] text-foreground focus:outline-none focus:border-primary/50"
                  />
                </div>

                <div className="flex gap-2">
                  <button
                    onClick={handleSaveIc}
                    disabled={icSaving || !icInput.trim() || !!icBlockReason}
                    className="flex-1 py-3 rounded-xl bg-primary text-primary-foreground text-[13px] font-medium flex items-center justify-center gap-2 active:scale-[0.98] transition-transform disabled:opacity-50"
                  >
                    {icSaving ? (
                      <>
                        <LoaderCircle className="size-[18px] animate-spin" />
                        Saving...
                      </>
                    ) : (
                      <>
                        <Lock className="size-[18px]" />
                        Save encrypted
                      </>
                    )}
                  </button>
                  {profile?.ic_encrypted && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingIc(false)
                        setIcInput("")
                        setIcError(null)
                      }}
                      disabled={icSaving}
                      className="px-5 py-3 rounded-xl bg-accent text-foreground text-[13px] font-medium active:scale-[0.98] transition-transform disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </>
            )}

            {icSaved && (
              <>
                <div className="flex items-center gap-2 rounded-xl bg-success/10 border border-success/20 px-4 py-3 text-[13px] text-success font-medium">
                  <CircleCheck className="size-[18px]" />
                  IC number saved securely
                </div>
                {icNeedsReview && (
                  <div className="flex items-center gap-2 rounded-xl bg-warning/10 border border-warning/30 px-4 py-3 text-[13px] text-warning font-medium">
                    <TriangleAlert className="size-[18px] shrink-0" />
                    IC number needs review
                  </div>
                )}
                {icWarnings.map((w) => (
                  <div
                    key={w}
                    className="flex items-start gap-2 rounded-xl bg-warning/10 border border-warning/30 px-4 py-3 text-[13px] text-warning"
                  >
                    <TriangleAlert className="size-[18px] shrink-0" />
                    <span>{w}</span>
                  </div>
                ))}
              </>
            )}

            {icError && (
              <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/30 dark:border-destructive/20 text-destructive text-[12px] flex items-center gap-2">
                <CircleAlert className="size-[16px]" />
                {icError}
              </div>
            )}
          </div>
        </section>

        <button
          onClick={handleSave} 
          disabled={saving}
          className="w-full py-4 mt-2 rounded-xl bg-primary text-primary-foreground text-[15px] font-medium flex items-center justify-center gap-2 active:scale-[0.98] transition-transform disabled:opacity-50 shadow-lg shadow-primary/10"
        >
          {saving ? (
            <>
              <LoaderCircle className="size-[20px] animate-spin" />
              Saving...
            </>
          ) : (
            'Save profile'
          )}
        </button>

        {saveError && (
          <p className="text-[12px] text-destructive mt-2 text-center">{saveError}</p>
        )}
        {saveNotice && !saveError && (
          <p className="text-[12px] text-warning mt-2 text-center">{saveNotice}</p>
        )}

        {/* Appearance */}
        <section className="bg-card rounded-2xl border border-border/60 overflow-hidden">
          <div className="p-5 border-b border-border/60">
            <h2 className="text-[16px] font-medium text-foreground">Appearance</h2>
            <p className="text-[12px] text-muted-foreground">Saved on this device</p>
          </div>
          <div className="p-5">
            <ThemeSelect />
          </div>
        </section>

        <button
          onClick={handleLogout}
          disabled={loggingOut}
          className="w-full py-3.5 mt-4 rounded-xl bg-accent text-foreground text-[14px] font-medium flex items-center justify-center gap-2 active:scale-[0.98] transition-transform disabled:opacity-50"
        >
          {loggingOut ? <LoaderCircle className="size-[18px] animate-spin" /> : <LogOut className="size-[18px]" />}
          Log out
        </button>

        {logoutError && (
          <p className="text-[12px] text-destructive mt-2 text-center">{logoutError}</p>
        )}

        {/* Danger Zone */}
        <section className="bg-card rounded-2xl border border-destructive/30 overflow-hidden mt-8">
          <div className="p-5 border-b border-destructive/30 dark:border-destructive/20 bg-destructive/10 dark:bg-destructive/5">
            <h2 className="text-[16px] font-medium text-destructive flex items-center gap-2">
              <TriangleAlert className="size-[20px]" />
              Danger zone
            </h2>
          </div>
          <div className="p-5 flex flex-col gap-4">
            <p className="text-[12px] text-muted-foreground leading-relaxed">
              Permanently delete your account and all personal data. This action cannot be undone.
            </p>

            {deleteStep === 'idle' && (
              <button 
                onClick={() => setDeleteStep('confirm')}
                className="py-3 px-4 rounded-xl bg-destructive/10 text-destructive text-[13px] font-medium border border-destructive/30 dark:border-destructive/20 active:bg-destructive/10 dark:bg-destructive/20 transition-colors"
              >
                Delete my account
              </button>
            )}

            {deleteStep === 'confirm' && (
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="delete-confirm" className="text-[12px] font-medium text-destructive ml-1">
                    Type <span className="font-medium">DELETE</span> to confirm
                  </label>
                  <input
                    id="delete-confirm"
                    type="text"
                    value={deleteConfirm}
                    onChange={(e) => setDeleteConfirm(e.target.value)}
                    placeholder="DELETE"
                    className="w-full h-12 px-4 rounded-xl bg-muted border border-destructive/30 text-[14px] text-foreground focus:outline-none focus:border-destructive dark:border-destructive"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    disabled={deleteConfirm !== 'DELETE'}
                    onClick={async () => {
                      setDeleteStep('deleting')
                      setDeleteError(null)
                      try {
                        await deleteRunnerAccount()
                      } catch (err) {
                        setDeleteError(err instanceof Error ? err.message : 'Deletion failed')
                        setDeleteStep('idle')
                      }
                    }}
                    className="flex-[2] py-3 rounded-xl bg-destructive text-white dark:text-background text-[13px] font-medium active:scale-[0.98] transition-transform disabled:opacity-50"
                  >
                    Confirm delete
                  </button>
                  <button
                    onClick={() => {
                      setDeleteStep('idle')
                      setDeleteConfirm('')
                    }}
                    className="flex-1 py-3 rounded-xl bg-accent text-foreground text-[13px] font-medium active:scale-[0.98] transition-transform"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {deleteStep === 'deleting' && (
              <div className="flex items-center justify-center gap-2 text-[13px] text-destructive font-medium py-3 bg-destructive/10 rounded-xl">
                <LoaderCircle className="size-[18px] animate-spin" />
                Deleting...
              </div>
            )}

            {deleteError && (
              <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/30 dark:border-destructive/20 text-destructive text-[12px] flex items-center gap-2">
                <CircleAlert className="size-[16px]" />
                {deleteError}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
