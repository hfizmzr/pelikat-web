"use client";

import { clearSavedPages } from "@/lib/bib-cache";
import { CircleAlert, CircleCheck, Keyboard, LoaderCircle, Lock, LogOut, ShieldCheck, TriangleAlert } from "lucide-react"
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
import { Notice } from "@/components/app/notice";
import { PageHeader } from "@/components/app/page-header";
import { SectionCard } from "@/components/app/section-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ThemeSelect } from "@/components/theme-toggle";
import { deleteRunnerAccount, storeEncryptedIc } from "@/lib/actions/account";
import { profileGateMissing, profileIcBlockReason, profileSaveErrors } from "@/lib/profile-validation";
import { validateIdentityInput } from "@/lib/nric";
import { useRouter } from "next/navigation";
import { useState, useEffect } from "react";
import Link from "next/link";
import ProfileLoading from "./loading";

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
  const [fieldErrors, setFieldErrors] = useState<{
    full_name?: string
    pdpa?: string
    emergency_contact_name?: string
    emergency_contact_phone?: string
  }>({});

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
    emergency_contact_name: string
    emergency_contact_phone: string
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
  // Set after a save that leaves something out; the notice then follows gateMissing.
  const [justSavedIncomplete, setJustSavedIncomplete] = useState(false);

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
          emergency_contact_name: data.emergency_contact_name || "",
          emergency_contact_phone: data.emergency_contact_phone || "",
          pdpa_agreed: data.pdpa_agreed ?? null,
        });
      } else {
        setLastSavedProfile({
          full_name: "",
          dob: "",
          gender: "",
          phone: "",
          emergency_contact_name: "",
          emergency_contact_phone: "",
          pdpa_agreed: null,
        });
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
    if (key === "emergency_contact_name") setFieldErrors((prev) => ({ ...prev, emergency_contact_name: undefined }));
    if (key === "emergency_contact_phone") setFieldErrors((prev) => ({ ...prev, emergency_contact_phone: undefined }));
  };

  const pdpaChecked = profile?.pdpa_agreed === true;

  const validateSave = () => {
    const errors = profileSaveErrors(formData.full_name, pdpaChecked, {
      emergency_contact_name: formData.emergency_contact_name,
      emergency_contact_phone: formData.emergency_contact_phone,
    });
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
    setJustSavedIncomplete(false);

    try {
      const emergencyContactName = formData.emergency_contact_name.trim();
      const emergencyContactPhone = formData.emergency_contact_phone.trim();
      const { error } = await supabase.from("runner_profiles").upsert({
        user_id: user?.id,
        full_name: formData.full_name.trim(),
        phone: formData.phone,
        dob: formData.dob,
        gender: formData.gender,
        t_shirt_size: formData.t_shirt_size,
        emergency_contact_name: emergencyContactName,
        emergency_contact_phone: emergencyContactPhone,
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
        emergency_contact_name: emergencyContactName,
        emergency_contact_phone: emergencyContactPhone,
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
        setJustSavedIncomplete(true);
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

  if (loading) return <ProfileLoading />;

  const textField = (
    key: "full_name" | "phone" | "dob" | "emergency_contact_name" | "emergency_contact_phone",
    label: string,
    props?: React.ComponentProps<"input">
  ) => {
    const error =
      key === "full_name"
        ? fieldErrors.full_name
        : key === "emergency_contact_name"
          ? fieldErrors.emergency_contact_name
          : key === "emergency_contact_phone"
            ? fieldErrors.emergency_contact_phone
            : undefined;
    return (
      <div className="flex flex-col gap-2">
        <Label htmlFor={key}>{label}</Label>
        <Input
          id={key}
          value={formData[key]}
          onChange={(e) => updateField(key, e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${key}-error` : undefined}
          className="h-12"
          {...props}
        />
        {error && <p id={`${key}-error`} className="text-sm text-destructive">{error}</p>}
      </div>
    );
  };

  return (
    <div className="flex w-full flex-col pb-6">
      <PageHeader title="Profile" className="px-5 pt-5" />

      <div className="flex w-full flex-col gap-4 px-5 pt-4">
        {gateMissing.length > 0 && (
          <Notice tone="warn" icon={CircleAlert} role="status">
            <span className="font-semibold">Finish your profile to unlock Pelikat.</span>{" "}
            Still needed: {gateMissing.join(", ")}. Save your details first, then add your IC/passport below.
          </Notice>
        )}

        <SectionCard title="Personal information" description="Your basic details">
          {textField("full_name", "Full name", { type: "text", autoComplete: "name" })}
          {textField("phone", "Phone number", { type: "tel", autoComplete: "tel" })}
          <div className="flex flex-col gap-2">
            <Label htmlFor="email">Email</Label>
            <Input id="email" type="email" value={user?.email || ""} disabled className="h-12" />
          </div>
        </SectionCard>

        <SectionCard title="Runner details" description="Information for event registration">
          {textField("dob", "Date of birth", { type: "date", autoComplete: "bday" })}
          <div className="flex flex-col gap-2">
            <Label htmlFor="gender">Gender</Label>
            <Select value={formData.gender || undefined} onValueChange={(v) => updateField("gender", v)}>
              <SelectTrigger id="gender" className="w-full text-base data-[size=default]:h-12 md:text-sm">
                <SelectValue placeholder="Select gender" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="M">Male</SelectItem>
                <SelectItem value="F">Female</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="t_shirt_size">T-shirt size</Label>
            <Select value={formData.t_shirt_size || undefined} onValueChange={(v) => updateField("t_shirt_size", v)}>
              <SelectTrigger id="t_shirt_size" className="w-full text-base data-[size=default]:h-12 md:text-sm">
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
        </SectionCard>

        <SectionCard title="Emergency contact" description="Contacted in case of an emergency on race day">
          {textField("emergency_contact_name", "Contact name", { type: "text" })}
          {textField("emergency_contact_phone", "Contact phone", { type: "tel" })}
        </SectionCard>

        <SectionCard title="PDPA consent">
          <div className="flex items-start gap-3">
            <input
              type="checkbox"
              id="pdpa"
              checked={profile?.pdpa_agreed || false}
              onChange={(e) => {
                const checked = e.target.checked
                setProfile({ ...profile, pdpa_agreed: checked })
                if (checked) setFieldErrors((prev) => ({ ...prev, pdpa: undefined }))
              }}
              aria-invalid={fieldErrors.pdpa ? true : undefined}
              aria-describedby={fieldErrors.pdpa ? "pdpa-error" : undefined}
              className="mt-0.5 size-5 shrink-0 cursor-pointer accent-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
            <label htmlFor="pdpa" className="cursor-pointer text-[15px] leading-relaxed text-muted-foreground">
              I consent to the collection and processing of my personal data in accordance with the{" "}
              <Link
                href="/privacy"
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary underline underline-offset-4"
              >
                Privacy Policy
              </Link>{" "}
              (PDPA).
            </label>
          </div>
          {fieldErrors.pdpa && <p id="pdpa-error" className="text-sm text-destructive">{fieldErrors.pdpa}</p>}
        </SectionCard>

        <DocumentCapture
          uploadBlocked={icBlockReason}
          onDocumentChange={(path) => setProfile((prev) => ({ ...prev, ic_document_path: path }))}
          currentDocument={{
            path: profile?.ic_document_path || null,
            mime: profile?.ic_document_mime || null,
          }}
        />

        {/* Manual IC/Passport fallback */}
        <SectionCard
          title="Enter IC/passport manually"
          description="No photo handy? Type your IC or passport number instead. It is encrypted before storage and never shown again."
        >
          {profile?.ic_encrypted && (
            <Notice tone="success" icon={ShieldCheck}>IC/passport number securely stored</Notice>
          )}

          {profile?.ic_encrypted && !editingIc ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setEditingIc(true)
                setIcInput("")
                setIcError(null)
                setIcSaved(false)
                setIcNeedsReview(false)
                setIcWarnings([])
              }}
              className="w-full"
            >
              <Keyboard />
              Change IC / passport number
            </Button>
          ) : (
            <>
              <div className="flex flex-col gap-2">
                <Label htmlFor="ic_number">
                  {profile?.ic_encrypted ? "New IC / passport number" : "IC / passport number"}
                </Label>
                <Input
                  id="ic_number"
                  type="text"
                  value={icInput}
                  onChange={(e) => {
                    setIcInput(e.target.value)
                    setIcError(null)
                    setIcSaved(false)
                  }}
                  placeholder="000000-00-0000"
                  autoComplete="off"
                  aria-invalid={icError ? true : undefined}
                  aria-describedby={icBlockReason ? "ic-blocked" : undefined}
                  className="h-12"
                />
                {icBlockReason && <p id="ic-blocked" className="text-sm text-muted-foreground">{icBlockReason}</p>}
              </div>

              <div className="flex gap-2">
                <Button onClick={handleSaveIc} disabled={icSaving || !icInput.trim() || !!icBlockReason} className="flex-1">
                  {icSaving ? <LoaderCircle className="animate-spin" /> : <Lock />}
                  {icSaving ? "Saving..." : "Save encrypted"}
                </Button>
                {profile?.ic_encrypted && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setEditingIc(false)
                      setIcInput("")
                      setIcError(null)
                    }}
                    disabled={icSaving}
                  >
                    Cancel
                  </Button>
                )}
              </div>
            </>
          )}

          {icSaved && (
            <>
              <Notice tone="success" icon={CircleCheck} role="status">IC number saved securely</Notice>
              {icNeedsReview && <Notice tone="warn" icon={TriangleAlert}>IC number needs review</Notice>}
              {icWarnings.map((w) => (
                <Notice key={w} tone="warn" icon={TriangleAlert}>{w}</Notice>
              ))}
            </>
          )}

          {icError && <Notice tone="error" icon={CircleAlert} role="alert">{icError}</Notice>}
        </SectionCard>

        <div className="flex flex-col gap-3 py-2">
          <Button size="lg" onClick={handleSave} disabled={saving} className="h-14 w-full text-base">
            {saving && <LoaderCircle className="animate-spin" />}
            {saving ? "Saving..." : "Save profile"}
          </Button>
          {saveError && <Notice tone="error" icon={CircleAlert} role="alert">{saveError}</Notice>}
          {justSavedIncomplete && gateMissing.length > 0 && !saveError && (
            <Notice tone="warn" icon={CircleAlert} role="alert">
              Saved. To unlock the app, still add: {gateMissing.join(", ")}.
            </Notice>
          )}
        </div>

        <SectionCard title="Appearance" description="Saved on this device">
          <ThemeSelect />
        </SectionCard>

        <Button variant="outline" size="lg" onClick={handleLogout} disabled={loggingOut} className="w-full">
          {loggingOut ? <LoaderCircle className="animate-spin" /> : <LogOut />}
          Log out
        </Button>
        {logoutError && <Notice tone="error" icon={CircleAlert} role="alert">{logoutError}</Notice>}

        <SectionCard
          danger
          title="Danger zone"
          description="Permanently delete your account and all personal data. This action cannot be undone."
        >
          {deleteStep === 'idle' && (
            <Button
              variant="outline"
              onClick={() => setDeleteStep('confirm')}
              className="w-full border-destructive text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              Delete my account
            </Button>
          )}

          {deleteStep === 'confirm' && (
            <>
              <div className="flex flex-col gap-2">
                <Label htmlFor="delete-confirm">
                  <span>Type <strong>DELETE</strong> to confirm</span>
                </Label>
                <Input
                  id="delete-confirm"
                  type="text"
                  value={deleteConfirm}
                  onChange={(e) => setDeleteConfirm(e.target.value)}
                  placeholder="DELETE"
                  autoComplete="off"
                  className="h-12"
                />
              </div>
              <div className="flex gap-2">
                <Button
                  variant="destructive"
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
                  className="flex-1"
                >
                  Confirm delete
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    setDeleteStep('idle')
                    setDeleteConfirm('')
                  }}
                >
                  Cancel
                </Button>
              </div>
            </>
          )}

          {deleteStep === 'deleting' && (
            <p role="status" className="flex min-h-11 items-center justify-center gap-2 text-sm font-medium text-destructive">
              <LoaderCircle aria-hidden="true" className="size-[18px] animate-spin" />
              Deleting...
            </p>
          )}

          {deleteError && <Notice tone="error" icon={CircleAlert} role="alert">{deleteError}</Notice>}
        </SectionCard>
      </div>
    </div>
  );
}
