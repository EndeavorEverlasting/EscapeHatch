import { OpportunityDecisionGuide } from '@/components/opportunity-decision-guide';
import type { OpportunityDecision } from '@/lib/opportunity-fit';
import { useRecommendationWorkMode } from '@/components/use-recommendation-work-mode';
import { forwardRef, type ChangeEvent, type FormEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { ApplicationIdentityWarning } from '@/components/application-identity-warning';
import { applicationUrlEditConflicts, applyApplicationDetails } from '@/lib/application-events';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  ArrowRight,
  BriefcaseBusiness,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Clipboard,
  ClipboardCheck,
  ExternalLink,
  FileDown,
  FileUp,
  FolderOpen,
  Home,
  LayoutList,
  Link2,
  Menu,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Stamp,
  Trash2,
  UserRound,
  X,
  XCircle,
} from 'lucide-react';
import { MaterialsReviewScene } from '@/components/materials-review-scene';
import { InterviewPracticeScene } from '@/components/interview-practice-scene';
import { Link, Route, Switch, useLocation, useParams, useSearch, Router as WouterRouter } from 'wouter';
import {
  ANSWERS_KEY,
  APPLICATIONS_KEY,
  DEFAULT_DRAFT_RECOVERY_SECONDS,
  DRAFT_RECOVERY_KEY,
  DRAFT_RECOVERY_OPTIONS,
  emptyProfile,
  getLocalStorage,
  getDraftRecoveryDeadline,
  getWorkspaceChangedAreas,
  parseApplicationsStorage,
  parseAnswersStorage,
  parseDraftRecoveryStorage,
  parseProfileExportText,
  parseProfileStorage,
  parseStoredValue,
  parseWorkspaceExportText,
  PROFILE_KEY,
  readStoredValue,
  serializeProfileExport,
  serializeWorkspaceExport,
  summarizeWorkspace,
  type AnswerSnippet,
  type Application,
  type ApplicationStatus,
  type DraftRecoverySeconds,
  type Profile,
  type WorkspaceArea,
  type WorkspaceExport,
  writeStoredValue,
} from '@/lib/storage';
import {
  ASSIST_KEY,
  ASSIST_ANSWERS_KEY,
  ASSIST_SESSION_KEY,
  emptyAssistProfile,
  mergeSyncPayload,
  parseAssistProfile,
  parseSyncPayload,
  serializeAssistProfile,
  serializeSyncPayload,
  type AssistAnswer,
  type AssistProfile,
  type ReviewedProposal,
} from '@/lib/assist-contract';
import { applyAcceptedResumeImport, extractResumeText, getAcceptedResumeContactPatch, parseResumeText, type ResumeImport } from '@/lib/resume-import';
import { initialSession, parseAssistSessionStatus, type AssistSession } from '@/lib/assist-session';
import { ManagedBrowserAssist } from '@/components/managed-browser-assist';
import { ApplicationPreferences } from '@/components/application-preferences';
import { RecoveredAnswers, useRecoveredAnswers } from '@/components/recovered-answers';
import { GuidedStart } from '@/components/guided-start';
import { JourneyAtlas } from '@/components/journey-atlas';
import { containerAssistLabel, containerMaterialsHelp, journeyOpportunityHref } from '@/lib/journey-wayfinding';
import { WorkspaceJourneyGuide } from '@/components/workspace-journey-guide';
import { BirdsongControl } from '@/components/birdsong-control';
import { TutorialVoiceControl, TutorialVoiceQuickOff } from '@/components/tutorial-voice-control';
import { refreshBoundTrackerOnStartup, type TrackerStatusEnvelope } from '@/lib/tracker-refresh-client';
import { stageManagedLaunchIntent } from '@/lib/managed-launch-intent';
import { SourcesPage, SourcePackageSummary } from '@/components/sources-page';
import {
  SOURCE_BINDINGS_KEY,
  parseSourceBindings,
  persistSourceApproval,
  type SourceBinding,
} from '@/lib/source-bridge';
import {
  connectionFromSnapshot,
  isSubmittedLocked,
  mergeTrackerIntoApplications,
  selectNextActionableOpportunity,
  selectNextHomeApplication,
  trackerRowToApplication,
  type TrackerConnectionState,
  type TrackerSnapshot,
} from '@/lib/tracker-bridge';

const containerWorkspace = import.meta.env.VITE_ESCAPEHATCH_CONTAINER === '1';

const queryClient = new QueryClient();

const statusLabels: Record<ApplicationStatus, string> = {
  saved: 'Saved',
  preparing: 'Preparing',
  applied: 'Applied',
  follow_up: 'Follow up',
  closed: 'Closed',
};

const categories = ['Career story', 'Motivation', 'Strengths', 'Experience', 'Other'];
const HOME_STATUS_UNDO_DURATION_MS = 8000;

type AnswerDraft = Omit<AnswerSnippet, 'id' | 'updatedAt'>;
type ApplicationDraft = Omit<Application, 'id' | 'updatedAt'>;
type DismissedAnswerDraft = { value: AnswerDraft; answer: AnswerSnippet | null; expiresAt: number };
type DismissedApplicationDraft = { value: ApplicationDraft; application: Application | null; expiresAt: number };

function useStoredState<T>(key: string, initial: T, parse: (value: unknown) => T | null) {
  const [value, setValue] = useState<T>(() => readStoredValue(getLocalStorage(), key, initial, parse));
  useEffect(() => {
    writeStoredValue(getLocalStorage(), key, value);
  }, [key, value]);
  useEffect(() => {
    const storage = getLocalStorage();
    if (!storage) return;
    const handleStorageChange = (event: StorageEvent) => {
      if (event.key !== key || (event.storageArea && event.storageArea !== storage)) return;
      setValue(parseStoredValue(event.newValue, initial, parse));
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, [initial, key, parse]);
  return [value, setValue] as const;
}

function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function now() {
  return new Date().toISOString();
}

function formatUpdated(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'just now';
  return new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' }).format(date);
}

function formatRecoveryDuration(seconds: number) {
  return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
}

function useDraftRecoverySeconds(expiresAt: number | null) {
  const [remainingMs, setRemainingMs] = useState(() => expiresAt === null ? 0 : Math.max(0, expiresAt - Date.now()));

  useEffect(() => {
    if (expiresAt === null) {
      setRemainingMs(0);
      return;
    }
    const update = () => setRemainingMs(Math.max(0, expiresAt - Date.now()));
    update();
    const interval = window.setInterval(update, 250);
    document.addEventListener('visibilitychange', update);
    window.addEventListener('focus', update);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('focus', update);
    };
  }, [expiresAt]);

  // The first render after a draft is dismissed can retain the previous
  // hook state (0) until the interval effect runs. Read the deadline once
  // more in that narrow window so the notice never appears to regain time
  // after a backgrounded tab returns.
  const liveRemainingMs = expiresAt === null ? 0 : Math.max(0, expiresAt - Date.now());
  return Math.ceil((remainingMs > 0 ? remainingMs : liveRemainingMs) / 1000);
}

function displayName(profile: Profile) {
  return profile.preferred_name || profile.first_name || 'Your profile';
}

function initials(profile: Profile) {
  const first = profile.first_name?.[0] || 'E';
  const last = profile.last_name?.[0] || 'H';
  return `${first}${last}`.toUpperCase();
}

function profileCompletion(profile: Profile) {
  const keys: (keyof Profile)[] = ['first_name', 'last_name', 'email', 'phone', 'linkedin_url', 'city', 'region', 'country'];
  return Math.round((keys.filter((key) => profile[key].trim()).length / keys.length) * 100);
}

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (value: string, id: string) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const helper = document.createElement('textarea');
      helper.value = value;
      document.body.appendChild(helper);
      helper.select();
      document.execCommand('copy');
      helper.remove();
    }
    setCopied(id);
    window.setTimeout(() => setCopied(null), 1800);
  };
  return { copied, copy };
}

const Button = forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'quiet' | 'outline' | 'danger' }>(function Button({
  children,
  className = '',
  variant = 'primary',
  ...props
}, ref) {
  const variants = {
    primary: 'bg-primary text-primary-foreground hover:brightness-95 shadow-sm',
    quiet: 'bg-secondary text-secondary-foreground hover:bg-muted',
    outline: 'border border-border bg-card text-foreground hover:bg-secondary',
    danger: 'border border-destructive/30 bg-destructive/5 text-destructive hover:bg-destructive/10',
  };
  return (
    <button {...props} ref={ref} className={`inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2.5 text-sm font-bold transition duration-200 active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-50 ${variants[variant]} ${className}`}>
      {children}
    </button>
  );
});

function Field({
  label,
  hint,
  error,
  required,
  inputRef,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string; inputRef?: React.Ref<HTMLInputElement> }) {
  const fieldId = props.id || props.name;
  const errorId = fieldId ? `${fieldId}-error` : undefined;
  const describedBy = [props['aria-describedby'], error ? errorId : undefined].filter(Boolean).join(' ') || undefined;
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-bold uppercase tracking-[.08em] text-muted-foreground">{label}</span>
      <input {...props} ref={inputRef} id={fieldId} aria-describedby={describedBy} aria-invalid={error ? true : undefined} aria-required={required ? true : undefined} data-testid={`input-${props.name}`} className={`w-full rounded-lg border bg-background px-3 py-2.5 text-sm outline-none transition placeholder:text-muted-foreground/60 focus:border-primary focus:ring-2 focus:ring-primary/15 ${error ? 'border-destructive' : 'border-input'} ${props.className || ''}`} />
      {hint && <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>}
      {error && <span id={errorId} data-testid={errorId} role="alert" className="mt-1 block text-xs font-bold text-destructive">{error}</span>}
    </label>
  );
}

function TextArea({
  label,
  error,
  required,
  textareaRef,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; error?: string; textareaRef?: React.Ref<HTMLTextAreaElement> }) {
  const fieldId = props.id || props.name;
  const errorId = fieldId ? `${fieldId}-error` : undefined;
  const describedBy = [props['aria-describedby'], error ? errorId : undefined].filter(Boolean).join(' ') || undefined;
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-bold uppercase tracking-[.08em] text-muted-foreground">{label}</span>
      <textarea {...props} ref={textareaRef} id={fieldId} aria-describedby={describedBy} aria-invalid={error ? true : undefined} aria-required={required ? true : undefined} data-testid={`textarea-${props.name}`} className={`min-h-28 w-full resize-y rounded-lg border bg-background px-3 py-2.5 text-sm leading-6 outline-none transition placeholder:text-muted-foreground/60 focus:border-primary focus:ring-2 focus:ring-primary/15 ${error ? 'border-destructive' : 'border-input'} ${props.className || ''}`} />
      {error && <span id={errorId} data-testid={errorId} role="alert" className="mt-1 block text-xs font-bold text-destructive">{error}</span>}
    </label>
  );
}

function SelectField({
  label,
  value,
  onChange,
  options,
  testId,
}: {
  label: string;
  value: string;
  onChange: (event: ChangeEvent<HTMLSelectElement>) => void;
  options: { value: string; label: string }[];
  testId: string;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-bold uppercase tracking-[.08em] text-muted-foreground">{label}</span>
      <span className="relative block">
        <select value={value} onChange={onChange} data-testid={testId} className="w-full appearance-none rounded-lg border border-input bg-background px-3 py-2.5 pr-9 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15">
          {options.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
        </select>
        <ChevronDown size={15} className="pointer-events-none absolute right-3 top-3 text-muted-foreground" />
      </span>
    </label>
  );
}

function EmptyState({ icon: Icon, title, body, action }: { icon: typeof FolderOpen; title: string; body: string; action?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-border bg-card/60 px-5 py-12 text-center">
      <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-secondary text-primary"><Icon size={21} /></div>
      <h3 className="font-display text-2xl text-foreground">{title}</h3>
      <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-muted-foreground">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

function Modal({
  title,
  eyebrow,
  onClose,
  children,
  initialFocusRef,
  returnFocusRef,
  fallbackFocusRef,
}: {
  title: string;
  eyebrow?: string;
  onClose: () => void;
  children: ReactNode;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
  fallbackFocusRef?: React.RefObject<HTMLElement | null>;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const previousActiveElementRef = useRef<HTMLElement | null>(null);

  // Establish focus before paint. A delayed opening frame can otherwise steal
  // focus after the user selects a field, sending their clear/edit key elsewhere.
  useLayoutEffect(() => {
    previousActiveElementRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // A neutral target cannot turn the key that opened a recovered draft into
    // an unintended Close or Save action when activation repeats.
    (initialFocusRef?.current || dialogRef.current)?.focus();
  }, []);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previousActiveElement = previousActiveElementRef.current;
    const getFocusableElements = () => Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ) || [],
    ).filter((element) => element.getAttribute('aria-hidden') !== 'true');

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;

      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusableElements = getFocusableElements();
      if (focusableElements.length === 0) {
        event.preventDefault();
        return;
      }

      const activeElement = document.activeElement;
      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];
      if (event.shiftKey && (activeElement === dialog || activeElement === firstElement || !dialog.contains(activeElement))) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && (activeElement === dialog || activeElement === lastElement || !dialog.contains(activeElement))) {
        event.preventDefault();
        firstElement.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      const returnTarget = (returnFocusRef?.current?.isConnected ? returnFocusRef.current : null)
        || (fallbackFocusRef?.current?.isConnected ? fallbackFocusRef.current : null)
        || previousActiveElement;
      if (returnTarget?.isConnected) returnTarget.focus();
    };
  }, []);

  return (
    <div ref={dialogRef} tabIndex={-1} className="fixed inset-0 z-50 flex items-end justify-center bg-foreground/35 p-0 backdrop-blur-[2px] sm:items-center sm:p-5" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
      <div className="max-h-[92dvh] w-full overflow-y-auto rounded-t-2xl border border-border bg-card shadow-2xl sm:max-w-xl sm:rounded-2xl">
        <div className="flex items-start justify-between border-b border-border px-5 py-4 sm:px-7">
          <div>
            {eyebrow && <p className="font-mono-app text-[10px] font-medium uppercase tracking-[.18em] text-primary">{eyebrow}</p>}
            <h2 id="dialog-title" className="mt-1 font-display text-3xl">{title}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close dialog" data-testid="button-close-dialog" className="rounded-lg p-2 text-muted-foreground transition hover:bg-secondary hover:text-foreground"><X size={19} /></button>
        </div>
        <div className="p-5 sm:p-7">{children}</div>
      </div>
    </div>
  );
}

function countLabel(count: number, singular: string, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

function listSummary(items: string[], emptyLabel: string) {
  if (items.length === 0) return emptyLabel;
  if (items.length <= 3) return items.join(', ');
  return `${items.slice(0, 3).join(', ')}, and ${items.length - 3} more`;
}

function WorkspaceRestoreDialog({
  workspace,
  changedAreas,
  onCancel,
  onConfirm,
  returnFocusRef,
}: {
  workspace: WorkspaceExport;
  changedAreas: WorkspaceArea[];
  onCancel: () => void;
  onConfirm: () => void;
  returnFocusRef: React.RefObject<HTMLElement | null>;
}) {
  const summary = summarizeWorkspace(workspace);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const statuses = (Object.entries(summary.applications.byStatus) as [ApplicationStatus, number][])
    .filter(([, count]) => count > 0)
    .map(([status, count]) => `${count} ${statusLabels[status].toLowerCase()}${count === 1 ? '' : ' opportunities'}`)
    .join(' · ');

  return (
    <Modal title="Restore this workspace?" eyebrow="Replace local workspace" onClose={onCancel} initialFocusRef={cancelButtonRef} returnFocusRef={returnFocusRef}>
      <p className="text-sm leading-6 text-muted-foreground">
        Restoring will replace the profile, answer library, and application queue currently saved in this browser.
        Review the selected backup below before continuing.
      </p>
      {changedAreas.length > 0 && (
        <div className="mt-5 rounded-xl border border-accent/45 bg-accent/10 p-4" data-testid="workspace-restore-newer-changes-warning">
          <p className="font-bold text-foreground">Newer local changes detected</p>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            This backup is different from your current workspace. Restoring will replace these areas:
          </p>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-sm font-bold text-foreground">
            {changedAreas.includes('profile') && <li data-testid="workspace-restore-newer-profile">Profile</li>}
            {changedAreas.includes('answers') && <li data-testid="workspace-restore-newer-answers">Answer library</li>}
            {changedAreas.includes('applications') && <li data-testid="workspace-restore-newer-applications">Application queue</li>}
          </ul>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            Choose Cancel to keep all current workspace data unchanged.
          </p>
        </div>
      )}
      <div className="mt-6 space-y-3" data-testid="workspace-restore-summary">
        <div className="flex gap-3 rounded-xl border border-border bg-secondary/45 p-4" data-testid="workspace-restore-profile-summary">
          <UserRound size={18} className="mt-0.5 shrink-0 text-primary" />
          <div className="min-w-0">
            <p className="font-mono-app text-[10px] uppercase tracking-[.15em] text-muted-foreground">Profile</p>
            <p className="mt-1 font-bold">{summary.profile.displayName}</p>
            <p className="mt-1 break-words text-sm text-muted-foreground">
              {summary.profile.email || 'No email saved'} · {summary.profile.filledFields} of {summary.profile.totalFields} fields filled
            </p>
          </div>
        </div>
        <div className="flex gap-3 rounded-xl border border-border bg-secondary/45 p-4" data-testid="workspace-restore-answers-summary">
          <Clipboard size={18} className="mt-0.5 shrink-0 text-primary" />
          <div className="min-w-0">
            <p className="font-mono-app text-[10px] uppercase tracking-[.15em] text-muted-foreground">Answer library</p>
            <p className="mt-1 font-bold">{countLabel(summary.answers.count, 'saved answer')}</p>
            <p className="mt-1 break-words text-sm text-muted-foreground">{listSummary(summary.answers.titles, 'No saved answers')}</p>
          </div>
        </div>
        <div className="flex gap-3 rounded-xl border border-border bg-secondary/45 p-4" data-testid="workspace-restore-applications-summary">
          <BriefcaseBusiness size={18} className="mt-0.5 shrink-0 text-primary" />
          <div className="min-w-0">
            <p className="font-mono-app text-[10px] uppercase tracking-[.15em] text-muted-foreground">Application queue</p>
            <p className="mt-1 font-bold">{countLabel(summary.applications.count, 'opportunity', 'opportunities')}</p>
            <p className="mt-1 break-words text-sm text-muted-foreground">
              {listSummary(summary.applications.labels, 'No saved opportunities')}
              {statuses && <span className="mt-1 block">{statuses}</span>}
            </p>
          </div>
        </div>
      </div>
      <p className="mt-5 rounded-lg border border-accent/35 bg-accent/10 px-3.5 py-3 text-sm leading-6 text-foreground">
        Your current workspace stays unchanged until you confirm.
      </p>
      <div className="mt-6 flex justify-end gap-2">
        <Button ref={cancelButtonRef} type="button" variant="outline" onClick={onCancel} data-testid="button-cancel-restore-workspace">Cancel</Button>
        <Button type="button" onClick={onConfirm} data-testid="button-confirm-restore-workspace"><Check size={16} /> Restore workspace</Button>
      </div>
    </Modal>
  );
}

function AppShell({ children, profile }: { children: ReactNode; profile: Profile }) {
  const [location] = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const nav = [
    { href: '/', label: 'Today', icon: Home },
    { href: '/journey', label: 'Your journey', icon: LayoutList },
    { href: '/applications', label: 'Applications', icon: BriefcaseBusiness },
    { href: '/answers', label: 'Answer library', icon: Clipboard },
    { href: '/interview', label: 'Interview practice', icon: ClipboardCheck },
    { href: '/profile', label: 'Profile', icon: UserRound },
    { href: '/sources', label: 'Sources', icon: FolderOpen },
    { href: '/materials', label: 'Materials', icon: Stamp },
    { href: '/assist', label: containerWorkspace ? containerAssistLabel : 'Browser assist', icon: RefreshCw },
  ].filter(item => !containerWorkspace || item.href !== '/materials');
  return (
    <div className="shell-grain min-h-[100dvh] bg-background">
      <header className="sticky top-0 z-40 flex h-16 items-center justify-between border-b border-border/80 bg-background/95 px-4 backdrop-blur-md lg:hidden">
        <Link href="/" className="flex items-center gap-2.5" data-testid="link-mobile-logo">
          <img src="/escapehatch-mascot.webp" alt="" aria-hidden="true" width={32} height={32} decoding="async" className="h-8 w-8 shrink-0 object-contain" data-testid="image-mobile-mascot" />
          <span className="font-display text-xl">EscapeHatch</span>
        </Link>
        <div className="flex items-center gap-1">
          <TutorialVoiceQuickOff compact />
          <button type="button" onClick={() => setMenuOpen(!menuOpen)} aria-label="Toggle navigation" data-testid="button-toggle-nav" className="rounded-lg p-2 hover:bg-secondary"><Menu size={21} /></button>
        </div>
      </header>
      {menuOpen && <div className="fixed inset-x-0 top-16 z-30 border-b border-border bg-card p-3 shadow-md lg:hidden">{nav.map(({ href, label, icon: Icon }) => <Link key={href} href={href} onClick={() => setMenuOpen(false)} data-testid={`link-mobile-${label.toLowerCase().replaceAll(' ', '-')}`} className={`flex items-center gap-3 rounded-lg px-3 py-3 text-sm font-bold ${location === href ? 'bg-secondary text-primary' : 'text-muted-foreground'}`}><Icon size={17} />{label}</Link>)}</div>}
      <aside className="fixed inset-y-0 left-0 hidden w-[244px] flex-col border-r border-border bg-card/55 px-5 py-6 lg:flex">
        <Link href="/" className="flex items-center gap-3 px-2" data-testid="link-sidebar-logo">
          <img src="/escapehatch-mascot.webp" alt="" aria-hidden="true" width={36} height={36} decoding="async" className="h-9 w-9 shrink-0 object-contain" data-testid="image-sidebar-mascot" />
          <span className="font-display text-[22px]">EscapeHatch</span>
        </Link>
        <p className="mt-2 px-2 font-mono-app text-[9px] uppercase tracking-[.16em] text-muted-foreground">your application cockpit</p>
        <nav className="mt-12 space-y-1.5">
          {nav.map(({ href, label, icon: Icon }) => {
            const active = location === href;
            return <Link key={href} href={href} data-testid={`link-sidebar-${label.toLowerCase().replaceAll(' ', '-')}`} className={`group flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-bold transition ${active ? 'bg-secondary text-primary' : 'text-muted-foreground hover:bg-secondary/70 hover:text-foreground'}`}><Icon size={17} className={active ? 'text-primary' : ''} />{label}{active && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-accent" />}</Link>;
          })}
        </nav>
        <TutorialVoiceQuickOff />
        <div className="mt-auto rounded-xl border border-border bg-background p-4">
          <div className="flex items-center gap-2"><ShieldCheck size={16} className="text-primary" /><span className="text-xs font-bold">Local by default</span></div>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">Your workspace stays private on this computer. You choose what leaves it.</p>
        </div>
        <div className="mt-4 flex items-center gap-3 px-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent/25 font-mono-app text-xs font-medium text-foreground">{initials(profile)}</span>
          <div className="min-w-0"><p className="truncate text-xs font-bold">{displayName(profile)}</p><p className="font-mono-app text-[10px] text-muted-foreground">private workspace</p></div>
        </div>
      </aside>
      <BirdsongControl />
      <main className="lg:pl-[244px]">
        <div className="mx-auto w-full max-w-[1230px] px-5 py-8 sm:px-8 lg:px-12 lg:py-12"><TutorialVoiceControl route={location} /><WorkspaceJourneyGuide route={location} />{children}</div>
      </main>
    </div>
  );
}

function PageIntro({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: ReactNode }) {
  return <div className="mb-9 flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
    <div><p className="font-mono-app text-[10px] font-medium uppercase tracking-[.2em] text-primary">{eyebrow}</p><h1 className="mt-2 font-display text-4xl leading-tight tracking-[-.02em] sm:text-5xl">{title}</h1><p className="mt-3 max-w-xl text-sm leading-6 text-muted-foreground">{description}</p></div>
    {action}
  </div>;
}

function HomePage({ profile, answers, assistProfile, applications, setApplications }: { assistProfile: AssistProfile; profile: Profile; answers: AnswerSnippet[]; applications: Application[]; setApplications: React.Dispatch<React.SetStateAction<Application[]>> }) {
  const recovery = useRecoveredAnswers(profile, answers, assistProfile);
  const completion = profileCompletion(profile);
  const [tracker, setTracker] = useState<TrackerConnectionState>({ status: 'NOT_CONNECTED', reason: 'Checking tracker…' });
  const [trackerBusy, setTrackerBusy] = useState(false);
  useEffect(() => {
    let activeFetch = true;
    const applySnapshot = (json: TrackerStatusEnvelope) => {
      if (!activeFetch) return;
      if (json.snapshot) {
        const connected = connectionFromSnapshot(json.snapshot as TrackerSnapshot);
        setTracker(connected);
        if (connected.status === 'CONNECTED') {
          setApplications(current => mergeTrackerIntoApplications(current, connected.snapshot));
        }
      } else {
        setTracker({ status: 'NOT_CONNECTED', reason: json.reason || 'NOT CONNECTED' });
      }
    };
    fetch('/__escapehatch/tracker/status', { credentials: 'same-origin' })
      .then(async response => {
        if (!response.ok) throw new Error('Tracker endpoint unavailable');
        const json = await response.json() as TrackerStatusEnvelope;
        applySnapshot(json);
        // Refresh a verified existing binding when local Google auth is present.
        // Do not erase the last known-good snapshot if the refresh is unavailable.
        const refreshed = await refreshBoundTrackerOnStartup(json);
        if (refreshed) applySnapshot(refreshed);
      })
      .catch(() => {
        if (activeFetch) setTracker({ status: 'NOT_CONNECTED', reason: 'Managed runtime tracker endpoint unavailable.' });
      });
    return () => { activeFetch = false; };
  }, [setApplications]);
  const hydrateFromTracker = () => {
    if (tracker.status !== 'CONNECTED') return;
    setTrackerBusy(true);
    try {
      setApplications((current) => mergeTrackerIntoApplications(current, tracker.snapshot));
    } finally {
      setTrackerBusy(false);
    }
  };
  const liveSnapshot = tracker.status === 'CONNECTED' ? tracker.snapshot : null;
  const staleMeta = tracker.status === 'STALE' ? tracker : null;
  const recommendationMode = useRecommendationWorkMode();
  const nextTracker = liveSnapshot && recommendationMode !== null ? selectNextActionableOpportunity(liveSnapshot, recommendationMode) : null;
  const nextTrackerApp = nextTracker ? trackerRowToApplication(nextTracker) : null;
  const active = applications.filter((application) => application.status !== 'closed');
  // Actionable next never resurrects applied/follow-up/closed work as a new puzzle.
  // Display may still show a local Applied confirmation when nothing else is on deck.
  const nextActionable = recommendationMode === null ? null : selectNextHomeApplication(nextTrackerApp, applications, recommendationMode);
  const next = nextActionable
    || active.find((application) => application.status === 'applied')
    || null;
  const nextPostingUrl = next?.emailApplication?.postingUrl || next?.url;
  const nextLocked = Boolean(next && nextTracker && nextTrackerApp && next.id === nextTrackerApp.id && isSubmittedLocked(nextTracker));
  const [appliedUndo, setAppliedUndo] = useState<{ applicationId: string; company: string; previousStatus: ApplicationStatus } | null>(null);
  useEffect(() => {
    if (!appliedUndo) return;
    const timeout = window.setTimeout(() => setAppliedUndo(null), HOME_STATUS_UNDO_DURATION_MS);
    return () => window.clearTimeout(timeout);
  }, [appliedUndo]);
  const markApplied = (application: Application) => {
    if (application.id.startsWith('tracker-') && application.status === 'applied') return;
    setApplications((items) => {
      const prior = items.find((item) => item.id === application.id);
      if (prior?.status === 'applied' && prior.id.startsWith('tracker-')) return items;
      return items.map((item) => item.id === application.id ? { ...item, status: 'applied', updatedAt: now() } : item);
    });
    setAppliedUndo({ applicationId: application.id, company: application.company, previousStatus: application.status });
  };
  const undoMarkApplied = () => {
    if (!appliedUndo) return;
    setApplications((items) => items.map((item) => item.id === appliedUndo.applicationId ? { ...item, status: appliedUndo.previousStatus, updatedAt: now() } : item));
    setAppliedUndo(null);
  };
  const metrics = liveSnapshot?.metrics;
  const documentedProfiles = liveSnapshot
    ? [...new Map(liveSnapshot.applications.filter(row =>
        (row.talentCommunityStatus?.toLowerCase() === 'confirmed' && row.talentCommunityConfirmedOn && row.talentCommunityEvidence) ||
        (row.internalEmployerProfileStatus?.toLowerCase() === 'completed' && row.internalProfileCompletedOn && row.internalProfileEvidence) ||
        row.internalPlatformSubmittedCheckbox === true || row.discordCommunityJoinedCheckbox === true
      ).map(row => [row.employerProfileKey || row.company.trim().toLowerCase(), row] as const)).values()].slice(0, 5)
    : [];
  const stats = metrics
    ? [
        { label: 'Tracked roles', value: String(metrics.trackedRoles), caption: `digest ${liveSnapshot.contentDigest.slice(0, 12)}…`, href: '/applications', testId: 'stat-tracked-roles' },
        { label: 'Submitted', value: String(metrics.submittedStatus), caption: 'status text Submitted (not checkbox alone)', href: '/applications', testId: 'stat-submitted' },
        { label: 'Ready to apply', value: String(metrics.readyToApply), caption: `${metrics.inProcess} in process · ${metrics.highPriority} high priority`, href: '/applications', testId: 'stat-ready' },
        { label: 'Talent communities', value: String(metrics.talentCommunitiesConfirmed), caption: 'confirmed enrollment with dated evidence', href: '/assist', testId: 'stat-talent-community' },
        { label: 'Internal employer profiles', value: String(metrics.internalProfilesCompleted), caption: 'separately evidenced account-profile completion', href: '/applications', testId: 'stat-internal-profiles' },
      ]
    : [
        // Offline/stale: local workspace counts only — tracker panel above owns provenance; never label these as verified career totals.
        { label: 'In motion', value: String(active.filter((item) => item.status !== 'saved').length), caption: tracker.status === 'STALE' ? 'local only · tracker stale' : 'local workspace only · tracker not connected', href: '/applications', testId: 'link-stat-0' },
        { label: 'On deck', value: String(active.filter((item) => item.status === 'saved').length), caption: 'local opportunities to explore', href: '/applications', testId: 'link-stat-1' },
        { label: 'Reusable answers', value: String(answers.length), caption: 'answers ready to borrow', href: '/answers', testId: 'link-stat-2' },
      ];
  return <div>
    <GuidedStart profile={profile} recovery={recovery} applications={applications} focusOpportunity={nextActionable || undefined} />
    <PageIntro eyebrow="Your cockpit" title={profile.first_name ? `Keep going, ${displayName(profile)}.` : 'Make room for momentum.'} description="A small, private place to move one good opportunity forward at a time." />
    <section className="mb-6 rounded-2xl border border-border bg-card p-5 shadow-sm" data-testid="tracker-connection-panel" data-tracker-status={tracker.status}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="font-mono-app text-[10px] uppercase tracking-[.18em] text-muted-foreground">career tracker</p>
          <p className="mt-2 text-sm font-bold" data-testid="tracker-connection-status">
            {tracker.status === 'CONNECTED' ? 'CONNECTED' : tracker.status === 'STALE' ? 'STALE' : 'NOT CONNECTED'}
          </p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground" data-testid="tracker-connection-reason">
            {tracker.status === 'CONNECTED'
              ? `Provenance: ${tracker.snapshot.authPath} · captured ${tracker.snapshot.capturedAtUtc} · sheet ${tracker.snapshot.sheetName}`
              : tracker.status === 'STALE'
                ? `${tracker.reason} · captured ${tracker.capturedAtUtc}`
                : tracker.reason}
          </p>
        </div>
        {tracker.status === 'CONNECTED' && (
          <Button type="button" variant="outline" disabled={trackerBusy} onClick={hydrateFromTracker} data-testid="button-hydrate-tracker">
            {trackerBusy ? 'Hydrating…' : 'Refresh applications from tracker'}
          </Button>
        )}
      </div>
      {staleMeta && <p className="mt-3 text-xs text-muted-foreground" data-testid="tracker-stale-digest">Stale digest {staleMeta.contentDigest.slice(0, 16)}… — metrics hidden until refresh.</p>}
    </section>
    <div className="grid gap-4 md:grid-cols-[1.35fr_.65fr]">
      <section className="animate-rise rounded-2xl bg-primary p-6 text-primary-foreground shadow-md sm:p-8" data-testid="home-next-opportunity">
        <div className="flex items-start justify-between gap-4"><div><p className="font-mono-app text-[10px] uppercase tracking-[.18em] text-primary-foreground/65">one useful thing</p><h2 className="mt-3 max-w-lg font-display text-3xl leading-tight sm:text-4xl">{next ? `Move ${next.company} one step closer.` : tracker.status === 'CONNECTED' ? 'No Ready-to-Apply opportunities in the tracker.' : 'Connect your tracker or add one opportunity.'}</h2></div><span className="rounded-full border border-primary-foreground/20 px-3 py-1 font-mono-app text-[10px] uppercase tracking-widest text-primary-foreground/70">next</span></div>
        {next ? <div className="mt-8 flex flex-col gap-4 rounded-xl bg-primary-foreground/10 p-4 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-sm font-bold" data-testid="home-next-action">{next.nextAction || `Review the ${next.role} opportunity`}</p><p className="mt-1 text-xs text-primary-foreground/65" data-testid="home-next-company-role">{next.company} · {next.role}</p>{nextPostingUrl ? <a href={nextPostingUrl} target="_blank" rel="noreferrer" data-testid="home-next-url" className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-primary-foreground underline">Open posting <ExternalLink size={12} /></a> : null}</div>{nextLocked ? <span className="shrink-0 rounded-lg border border-primary-foreground/20 px-3.5 py-2.5 text-sm font-bold text-primary-foreground/80" data-testid="home-next-locked">Submitted — do not reapply</span> : next.status === 'applied' ? <span className="shrink-0 rounded-lg border border-primary-foreground/20 px-3.5 py-2.5 text-sm font-bold text-primary-foreground/80">Applied</span> : <div className="flex shrink-0 flex-col gap-2 sm:items-end"><Link href={journeyOpportunityHref(next.emailApplication ? '/materials' : '/assist', next.id)}
  onClick={() => { if (!next.emailApplication && !containerWorkspace) stageManagedLaunchIntent(next.id, window.sessionStorage); }}
  data-testid="link-prepare-next" className="inline-flex items-center justify-center gap-2 rounded-lg bg-accent px-3.5 py-2.5 text-sm font-bold text-foreground transition hover:brightness-95">{next.emailApplication ? "Review email materials" : containerWorkspace ? "Prepare this application" : "Launch & fill in managed Chrome"} <ArrowRight size={15} /></Link><Button variant="quiet" onClick={() => markApplied(next)} data-testid={`button-progress-${next.id}`} className="shrink-0">Mark applied <ArrowRight size={15} /></Button></div>}</div> : tracker.status !== 'CONNECTED' ? <Link href="/sources" data-testid="link-connect-tracker" className="mt-8 inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-3 text-sm font-bold text-foreground transition hover:brightness-95">Review Sources <ArrowRight size={15} /></Link> : <Link href="/applications" data-testid="link-add-first-application" className="mt-8 inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-3 text-sm font-bold text-foreground transition hover:brightness-95">Review applications <ArrowRight size={15} /></Link>}
        {appliedUndo && <div role="status" aria-live="polite" data-testid="home-applied-undo-notice" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary-foreground/20 bg-primary-foreground/10 px-4 py-3 text-sm"><span>Marked {appliedUndo.company} applied.</span><Button type="button" variant="quiet" onClick={undoMarkApplied} data-testid="button-undo-mark-applied">Undo</Button></div>}
      </section>
      <section className="animate-rise-delay-1 rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8">
        <div className="flex items-start justify-between"><div><p className="font-mono-app text-[10px] uppercase tracking-[.18em] text-muted-foreground">reusable profile coverage</p><p className="mt-5 font-display text-5xl">{completion}<span className="text-2xl text-muted-foreground">%</span></p></div><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/20 text-accent-foreground"><UserRound size={19} /></div></div>
        <div className="mt-6 h-2 overflow-hidden rounded-full bg-secondary"><div className="h-full rounded-full bg-accent transition-all duration-500" style={{ width: `${Math.max(completion, 2)}%` }} /></div>
        <p className="mt-4 text-sm leading-6 text-muted-foreground">{completion === 100 ? 'Your reusable details are filled. Employer forms are verified separately.' : 'Complete reusable details once. Employer requirements are separate.'}</p>
        <Link href="/profile" data-testid="link-home-profile" className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-primary hover:underline">{completion === 100 ? 'Review profile' : 'Finish profile'} <ArrowRight size={15} /></Link>
      </section>
    </div>
    <div className={metrics ? "mt-10 grid gap-4 md:grid-cols-3 xl:grid-cols-5" : "mt-10 grid gap-4 md:grid-cols-3"}>
       {stats.map((stat, index) => <Link href={stat.href} data-testid={stat.testId || `link-stat-${index}`} key={stat.label} className="animate-rise-delay-2 rounded-xl border border-border bg-card p-5 transition hover:-translate-y-0.5 hover:shadow-md"><p className="font-mono-app text-[10px] uppercase tracking-[.16em] text-muted-foreground">{stat.label}</p><p className="mt-4 font-display text-4xl">{stat.value}</p><p className="mt-1 text-xs text-muted-foreground">{stat.caption}</p></Link>)}
    </div>
    {documentedProfiles.length > 0 && <section className="mt-8 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6" aria-label="Employer profile milestones" data-testid="home-employer-profile-milestones">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="font-mono-app text-[10px] uppercase tracking-[.16em] text-muted-foreground">profile puzzle · separate evidence</p>
          <h2 className="mt-1 font-display text-2xl">Employer profile milestones</h2></div>
        <Link href="/assist" className="text-sm font-bold text-primary underline">Review saved application answers</Link>
      </div>
      {documentedProfiles.map(row => <div key={row.employerProfileKey || row.company} className="mt-4 grid gap-3 rounded-xl border border-border/70 bg-secondary/30 p-4 md:grid-cols-4">
        <div><p className="text-sm font-bold">{row.company}</p><p className="mt-1 text-xs text-muted-foreground">Talent community</p>
          <p className="text-sm font-semibold" data-testid="home-community-profile-status">{row.talentCommunityStatus || 'Not Assessed'}{row.talentCommunityConfirmedOn ? ' · ' + row.talentCommunityConfirmedOn : ''}</p></div>
        <div><p className="text-xs text-muted-foreground">Private saved answers</p>
          <p className="mt-1 text-sm" data-testid="home-community-answer-status">{row.talentCommunityAnswerEvidence ? 'Tracker records answer evidence; open local review to see actual values' : 'No answer snapshot evidence in tracker'}</p></div>
        <div><p className="text-xs text-muted-foreground">Internal employer account</p>
          <p className="mt-1 text-sm font-semibold" data-testid="home-internal-profile-status">{row.internalEmployerProfileStatus || 'Not Assessed'}</p>
          <p className="mt-1 text-xs" data-testid="home-internal-platform-checked">Platform submitted: {row.internalPlatformSubmittedCheckbox === true ? '☑' : row.internalPlatformSubmittedCheckbox === false ? '☐' : 'Not assessed'}</p></div>
        <div><p className="text-xs text-muted-foreground">Discord community</p>
          <p className="mt-1 text-sm font-semibold" data-testid="home-discord-community-checked">{row.discordCommunityJoinedCheckbox === true ? '☑ Marked joined' : row.discordCommunityJoinedCheckbox === false ? '☐ Not joined' : 'Not assessed'}</p>
          <p className="mt-1 text-xs text-muted-foreground">Tracker mark alone is not membership verification</p></div>
      </div>)}
      <p className="mt-3 text-xs text-muted-foreground">These are independent employer-profile facts. A submitted job, a saved local answer, platform enrollment, and Discord membership remain independently evidenced.</p>
    </section>}
    <div className="mt-10 flex flex-col gap-5 border-t border-border pt-6 sm:flex-row sm:items-center sm:justify-between">
      <div><p className="font-mono-app text-[10px] uppercase tracking-[.16em] text-muted-foreground">quiet reminder</p><p className="mt-2 font-display text-2xl">You do not have to finish the whole search today.</p></div>
      <p className="max-w-xs text-sm leading-6 text-muted-foreground sm:text-right">Review your application and authorize Submit. EscapeHatch can make the approved click on supported managed Lever forms.</p>
    </div>
  </div>;
}

function ProfilePage({
  profile,
  assistProfile,
  answers,
  applications,
  setProfile,
  setAnswers,
  setApplications,
  onRestoreWorkspace,
  draftRecoverySeconds,
  setDraftRecoverySeconds,
}: {
  profile: Profile;
  assistProfile: AssistProfile;
  answers: AnswerSnippet[];
  applications: Application[];
  setProfile: React.Dispatch<React.SetStateAction<Profile>>;
  setAnswers: React.Dispatch<React.SetStateAction<AnswerSnippet[]>>;
  setApplications: React.Dispatch<React.SetStateAction<Application[]>>;
  onRestoreWorkspace: (workspace: WorkspaceExport) => boolean;
  draftRecoverySeconds: DraftRecoverySeconds;
  setDraftRecoverySeconds: React.Dispatch<React.SetStateAction<DraftRecoverySeconds>>;
}) {
  const [draft, setDraft] = useState(profile);
  const [saved, setSaved] = useState(false);
  const [importFeedback, setImportFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [workspaceImportFeedback, setWorkspaceImportFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [pendingWorkspace, setPendingWorkspace] = useState<WorkspaceExport | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const workspaceFileRef = useRef<HTMLInputElement>(null);
  const restoreWorkspaceButtonRef = useRef<HTMLButtonElement>(null);
  const completion = profileCompletion(draft);
  useEffect(() => setDraft(profile), [profile]);
  const update = (key: keyof Profile) => (event: ChangeEvent<HTMLInputElement>) => {
    const next = event.target.value;
    setDraft(value => ({ ...value, [key]: next,
      ...(key === 'phone' && next !== value.phone ? { phone_authority: '' } : {}) }));
  };
  const save = (event: FormEvent) => { event.preventDefault(); setProfile(draft); setSaved(true); window.setTimeout(() => setSaved(false), 1800); };
  const exportData = () => { const blob = new Blob([serializeProfileExport(draft)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'escape-hatch-profile.json'; anchor.click(); URL.revokeObjectURL(url); };
  const importData = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = parseProfileExportText(String(reader.result));
      if (result.ok) {
        setDraft(result.profile);
        setImportFeedback({ type: 'success', text: 'Profile imported. Review the details, then save your profile.' });
      } else {
        setImportFeedback({ type: 'error', text: result.error });
      }
    };
    reader.onerror = () => setImportFeedback({ type: 'error', text: 'The profile file could not be read.' });
    reader.readAsText(file);
    event.target.value = '';
  };
  const exportWorkspace = () => {
    const blob = new Blob([serializeWorkspaceExport(draft, answers, applications)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'escape-hatch-workspace.json';
    anchor.click();
    URL.revokeObjectURL(url);
  };
  const importWorkspace = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = parseWorkspaceExportText(String(reader.result));
      if (result.ok) {
        setWorkspaceImportFeedback(null);
        setPendingWorkspace(result.workspace);
      } else {
        setPendingWorkspace(null);
        setWorkspaceImportFeedback({ type: 'error', text: result.error });
      }
    };
    reader.onerror = () => setWorkspaceImportFeedback({ type: 'error', text: 'The workspace backup could not be read.' });
    reader.readAsText(file);
    event.target.value = '';
  };
  const confirmWorkspaceImport = () => {
    if (!pendingWorkspace) return;
    const restoredWorkspace = pendingWorkspace;
    const persisted = onRestoreWorkspace(restoredWorkspace);
    setDraft(pendingWorkspace.profile);
    setPendingWorkspace(null);
    setWorkspaceImportFeedback(
      persisted
        ? { type: 'success', text: 'Workspace restored. Your profile, answers, and applications are back.' }
        : {
            type: 'error',
            text: 'Workspace restored in this tab, but it could not be saved to this browser. Your changes are still visible for now, but they will be lost if you reload or leave. Browser storage may be unavailable or full; export a backup before continuing.',
          },
    );
  };
  return <div>
      <PageIntro eyebrow="Reusable profile" title="Your details, once." description="Keep the information applications ask for in one calm, editable place. Nothing is sent anywhere from here." action={<div className="flex flex-wrap justify-end gap-2"><Button variant="outline" type="button" onClick={exportWorkspace} data-testid="button-export-workspace"><FileDown size={16} /> Back up workspace</Button><Button ref={restoreWorkspaceButtonRef} variant="outline" type="button" onClick={() => workspaceFileRef.current?.click()} data-testid="button-import-workspace"><FileUp size={16} /> Restore workspace</Button><Button variant="outline" type="button" onClick={exportData} data-testid="button-export-profile"><FileDown size={16} /> Export profile</Button><Button variant="outline" type="button" onClick={() => fileRef.current?.click()} data-testid="button-import-profile"><FileUp size={16} /> Import profile</Button><input ref={fileRef} type="file" accept="application/json,.json" onChange={importData} className="hidden" data-testid="input-import-profile" /><input ref={workspaceFileRef} type="file" accept="application/json,.json" onChange={importWorkspace} className="hidden" data-testid="input-import-workspace" /></div>} />
     {importFeedback && <p role="alert" aria-live="polite" data-testid="profile-import-feedback" className={`mb-5 rounded-lg border px-4 py-3 text-sm font-bold ${importFeedback.type === 'error' ? 'border-destructive/30 bg-destructive/5 text-destructive' : 'border-primary/25 bg-primary/5 text-primary'}`}>{importFeedback.text}</p>}
     {workspaceImportFeedback && <p role="alert" aria-live="polite" data-testid="workspace-import-feedback" className={`mb-5 rounded-lg border px-4 py-3 text-sm font-bold ${workspaceImportFeedback.type === 'error' ? 'border-destructive/30 bg-destructive/5 text-destructive' : 'border-primary/25 bg-primary/5 text-primary'}`}>{workspaceImportFeedback.text}</p>}
    <form onSubmit={save} className="grid gap-5 lg:grid-cols-[1fr_285px]">
      <div className="space-y-5">
        <section className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7"><div className="mb-6 flex items-start justify-between"><div><h2 className="font-display text-2xl">Name & contact</h2><p className="mt-1 text-sm text-muted-foreground">How you want to show up on an application.</p></div><UserRound size={20} className="text-primary" /></div><div className="grid gap-4 sm:grid-cols-[105px_1fr_1fr]"><Field label="Prefix" name="name_prefix" value={draft.name_prefix} onChange={update('name_prefix')} placeholder="Ms." data-testid="input-name-prefix" /><Field label="First name" name="first_name" value={draft.first_name} onChange={update('first_name')} placeholder="First" required data-testid="input-first-name" /><Field label="Last name" name="last_name" value={draft.last_name} onChange={update('last_name')} placeholder="Last" required data-testid="input-last-name" /></div><div className="mt-4 grid gap-4 sm:grid-cols-2"><Field label="Preferred name" name="preferred_name" value={draft.preferred_name} onChange={update('preferred_name')} placeholder="What should we call you?" data-testid="input-preferred-name" /><Field label="Email" name="email" type="email" value={draft.email} onChange={update('email')} placeholder="you@example.com" required data-testid="input-profile-email" /><Field label="Phone" name="phone" value={draft.phone} onChange={update('phone')} placeholder="+1 555 000 0000" data-testid="input-profile-phone" /><label className="flex min-h-11 items-start gap-3 text-sm leading-6">
          <input type="checkbox" className="mt-1.5 h-4 w-4"
            checked={draft.phone_authority === 'user_confirmed_primary'} disabled={!draft.phone.trim()}
            onChange={event => {
              const confirmed = event.target.checked;
              setDraft(value => ({ ...value, phone_authority: confirmed ? 'user_confirmed_primary' : '' }));
            }} data-testid="input-phone_authority" />
          <span>I confirm this is my primary application phone number.
            <span className="block text-xs text-muted-foreground">Save your profile to keep this confirmation. Changing the number requires a new review.</span>
          </span>
        </label></div></section>
        <section className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7"><div className="mb-6 flex items-start justify-between"><div><h2 className="font-display text-2xl">Online & location</h2><p className="mt-1 text-sm text-muted-foreground">Useful context for forms and recruiter follow-up.</p></div><Link2 size={20} className="text-primary" /></div><div className="grid gap-4"><Field label="LinkedIn URL" name="linkedin_url" type="url" value={draft.linkedin_url} onChange={update('linkedin_url')} placeholder="linkedin.com/in/your-name" data-testid="input-linkedin-url" /><Field label="Street address" name="street_address" value={draft.street_address} onChange={update('street_address')} placeholder="Optional" data-testid="input-street-address" /></div><div className="mt-4 grid gap-4 sm:grid-cols-2"><Field label="City" name="city" value={draft.city} onChange={update('city')} placeholder="City" data-testid="input-city" /><Field label="Region / state" name="region" value={draft.region} onChange={update('region')} placeholder="Region" data-testid="input-region" /><Field label="Postal code" name="postal_code" value={draft.postal_code} onChange={update('postal_code')} placeholder="Postal code" data-testid="input-postal-code" /><Field label="Country" name="country" value={draft.country} onChange={update('country')} placeholder="Country" data-testid="input-country" /></div></section>
        <div className="flex items-center justify-end gap-3"><span className={`text-sm font-bold text-primary transition-opacity ${saved ? 'opacity-100' : 'opacity-0'}`}><Check size={15} className="mr-1 inline" />Saved locally</span><Button type="submit" data-testid="button-save-profile">Save profile <ArrowRight size={15} /></Button></div>
      </div>
      <aside className="h-fit rounded-2xl border border-border bg-secondary/55 p-5 sm:p-6 lg:sticky lg:top-8"><div className="flex items-center justify-between"><p className="font-mono-app text-[10px] uppercase tracking-[.16em] text-muted-foreground">readiness</p><span className="font-mono-app text-sm text-primary">{completion}%</span></div><div className="mt-4 h-2 overflow-hidden rounded-full bg-background"><div className="h-full rounded-full bg-accent transition-all duration-500" style={{ width: `${Math.max(completion, 2)}%` }} /></div><p className="mt-5 text-sm leading-6 text-muted-foreground">{completion < 100 ? 'A few essentials make copying details into a form much faster.' : 'Everything essential is in place. Nice work.'}</p><div className="mt-6 border-t border-border pt-5"><div className="flex gap-3"><ShieldCheck size={17} className="mt-0.5 shrink-0 text-primary" /><p className="text-xs leading-5 text-muted-foreground"><strong className="text-foreground">Private by design.</strong> Your profile stays private on this computer. Export a backup whenever you need one.</p></div></div></aside>
    </form>
    <section aria-label="Pre-application profile questions" data-testid="profile-prerequisites">
      <ApplicationPreferences
        careerProfile={assistProfile}
        bootstrapDefaults={{
          firstName: draft.first_name, lastName: draft.last_name, email: draft.email,
          phone: draft.phone, city: draft.city, region: draft.region,
          country: draft.country, linkedIn: draft.linkedin_url,
        }}
      />
    </section>
    <section className="mt-5 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7" data-testid="draft-recovery-settings">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="font-mono-app text-[10px] uppercase tracking-[.16em] text-muted-foreground">Draft recovery</p>
          <h2 className="mt-2 font-display text-2xl">Give yourself more time</h2>
          <p className="mt-1 max-w-xl text-sm leading-6 text-muted-foreground">Choose how long an unsaved answer or opportunity draft stays available after you close its form. This preference applies to drafts dismissed afterward; an open notice keeps its original deadline. It is stored only in this browser.</p>
        </div>
        <label className="block w-full sm:max-w-[180px]">
          <span className="mb-1.5 block text-xs font-bold uppercase tracking-[.08em] text-muted-foreground">Recovery window</span>
          <select
            value={draftRecoverySeconds}
            onChange={(event) => {
              const next = parseDraftRecoveryStorage(Number(event.target.value));
              if (next !== null) setDraftRecoverySeconds(next);
            }}
            data-testid="select-draft-recovery-duration"
            className="w-full rounded-lg border border-input bg-background px-3 py-2.5 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15"
          >
            {DRAFT_RECOVERY_OPTIONS.map((seconds) => <option key={seconds} value={seconds}>{formatRecoveryDuration(seconds)}</option>)}
          </select>
        </label>
      </div>
    </section>
      {pendingWorkspace && <WorkspaceRestoreDialog workspace={pendingWorkspace} changedAreas={getWorkspaceChangedAreas({ profile: draft, answers, applications }, pendingWorkspace)} onCancel={() => setPendingWorkspace(null)} onConfirm={confirmWorkspaceImport} returnFocusRef={restoreWorkspaceButtonRef} />}
  </div>;
}

function AnswerCard({ answer, onEdit, onDelete }: { answer: AnswerSnippet; onEdit: () => void; onDelete: () => void }) {
  const { copied, copy } = useCopy();
  return <article className="group rounded-2xl border border-border bg-card p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md sm:p-6"><div className="flex items-start justify-between gap-3"><div><span className="rounded-full bg-accent/15 px-2.5 py-1 font-mono-app text-[10px] uppercase tracking-wide text-accent-foreground">{answer.category}</span><h3 className="mt-4 font-display text-2xl leading-tight">{answer.title}</h3></div><div className="flex gap-1 opacity-100 transition sm:opacity-0 sm:group-hover:opacity-100"><button type="button" onClick={onEdit} aria-label={`Edit ${answer.title}`} data-testid={`button-edit-answer-${answer.id}`} className="rounded-lg p-2 text-muted-foreground hover:bg-secondary hover:text-foreground"><Pencil size={15} /></button><button type="button" onClick={onDelete} aria-label={`Delete ${answer.title}`} data-testid={`button-delete-answer-${answer.id}`} className="rounded-lg p-2 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"><Trash2 size={15} /></button></div></div><p className="mt-4 line-clamp-5 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{answer.content}</p><div className="mt-5 flex items-center justify-between border-t border-border pt-4"><span className="font-mono-app text-[10px] text-muted-foreground">updated {formatUpdated(answer.updatedAt)}</span><Button type="button" variant={copied === answer.id ? 'quiet' : 'outline'} onClick={() => copy(answer.content, answer.id)} data-testid={`button-copy-answer-${answer.id}`}>{copied === answer.id ? <><ClipboardCheck size={15} />Copied</> : <><Clipboard size={15} />Copy answer</>}</Button></div></article>;
}

function AnswersPage({
  assistProfile,
  profile,
  answers,
  setAnswers,
  dismissedDraft,
  setDismissedDraft,
  draftExpiryAnnouncement,
  onDraftStarted,
  draftRecoverySeconds,
  draftRecoveryWindowSeconds,
}: {
  assistProfile: AssistProfile;
  profile: Profile;
  answers: AnswerSnippet[];
  setAnswers: React.Dispatch<React.SetStateAction<AnswerSnippet[]>>;
  dismissedDraft: DismissedAnswerDraft | null;
  setDismissedDraft: React.Dispatch<React.SetStateAction<DismissedAnswerDraft | null>>;
  draftExpiryAnnouncement: string;
  onDraftStarted: () => void;
  draftRecoverySeconds: number;
  draftRecoveryWindowSeconds: DraftRecoverySeconds;
}) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [editing, setEditing] = useState<AnswerSnippet | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [formAnnouncement, setFormAnnouncement] = useState('');
  const [deleted, setDeleted] = useState<{ item: AnswerSnippet; index: number } | null>(null);
  const pageAddButtonRef = useRef<HTMLButtonElement>(null);
  const formReturnFocusRef = useRef<HTMLElement | null>(null);
  const [recoveredDraft, setRecoveredDraft] = useState<AnswerDraft | undefined>(undefined);
  const openForm = (answer: AnswerSnippet | null, draft?: AnswerDraft) => {
    formReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    onDraftStarted();
    setFormAnnouncement('');
    setEditing(answer);
    setRecoveredDraft(draft);
    setShowForm(true);
  };
  const recovery = useRecoveredAnswers(profile, answers, assistProfile);
  const recovered = recovery.items.filter(item => item.variants.length > 1 || item.variants.some(variant => variant.sources.length > 1 || variant.sources.some(source => source.owner !== 'answer-library')));
  const projectedIds = new Set(recovered.flatMap(item => item.variants.flatMap(variant => variant.sources.filter(source => source.owner === 'answer-library').map(source => source.recordId))));
  const visibleRecovered = recovered.filter(item => (category === 'All' || item.category === category || item.variants.some(variant => variant.sources.some(source => source.owner === 'answer-library' && answers.some(answer => answer.id === source.recordId && answer.category === category)))) && `${item.title} ${item.variants.map(variant => variant.content).join(' ')}`.toLowerCase().includes(search.toLowerCase()));
  const filtered = answers.filter((answer) => !projectedIds.has(answer.id) && (category === 'All' || answer.category === category) && `${answer.title} ${answer.content}`.toLowerCase().includes(search.toLowerCase()));
  useEffect(() => {
    if (!deleted) return;
    const timeout = window.setTimeout(() => setDeleted(null), 8000);
    return () => window.clearTimeout(timeout);
  }, [deleted]);
  useEffect(() => {
    if (!draftExpiryAnnouncement) return;
    setFormAnnouncement(draftExpiryAnnouncement);
    window.requestAnimationFrame(() => pageAddButtonRef.current?.focus());
  }, [draftExpiryAnnouncement]);
  const remove = (id: string) => {
    if (!window.confirm('Delete this answer snippet?')) return;
    const index = answers.findIndex((item) => item.id === id);
    if (index < 0) return;
    const item = answers[index];
    setAnswers((items) => items.filter((current) => current.id !== id));
    setDeleted({ item, index });
  };
  const undo = () => {
    if (!deleted) return;
    setAnswers((items) => {
      if (items.some((item) => item.id === deleted.item.id)) return items;
      const index = Math.min(deleted.index, items.length);
      return [...items.slice(0, index), deleted.item, ...items.slice(index)];
    });
    setDeleted(null);
  };
  const closeForm = (draft: AnswerDraft) => {
    setFormAnnouncement('No changes were saved.');
    setShowForm(false);
    const changed = editing
      ? draft.title !== editing.title || draft.category !== editing.category || draft.content !== editing.content
      : Boolean(draft.title.trim() || draft.content.trim() || draft.category !== categories[0]);
    setDismissedDraft(changed ? { value: draft, answer: editing, expiresAt: getDraftRecoveryDeadline(draftRecoveryWindowSeconds) } : null);
  };
  const saveAnswer = (value: Omit<AnswerSnippet, 'id' | 'updatedAt'>) => {
    setAnswers((items) => editing ? items.map((item) => item.id === editing.id ? { ...item, ...value, updatedAt: now() } : item) : [{ ...value, id: uid(), updatedAt: now() }, ...items]);
    setFormAnnouncement('Answer saved.');
    setShowForm(false);
    setRecoveredDraft(undefined);
  };
  const recoverDraft = () => {
    if (!dismissedDraft) return;
    if (dismissedDraft.expiresAt <= Date.now()) {
      setDismissedDraft(null);
      setFormAnnouncement('Your unsaved answer draft is no longer available.');
      window.requestAnimationFrame(() => pageAddButtonRef.current?.focus());
      return;
    }
    openForm(dismissedDraft.answer, dismissedDraft.value);
    setDismissedDraft(null);
    setFormAnnouncement('Your saved answer draft was reopened.');
  };
  const discardDraft = () => {
    setDismissedDraft(null);
    setFormAnnouncement('Unsaved answer draft discarded.');
  };
  return <div>
    <PageIntro eyebrow="Answer library" title="Say it once. Reuse it well." description="Keep your best thinking close by for the questions that come around again and again." action={<Button ref={pageAddButtonRef} onClick={() => openForm(null)} data-testid="button-add-answer"><Plus size={16} /> New answer</Button>} />
    <div role="status" aria-live="polite" aria-atomic="true" data-testid="answer-form-announcement" className="sr-only">{formAnnouncement}</div>
    {dismissedDraft && dismissedDraft.expiresAt > Date.now() && <div role="status" aria-live="polite" data-testid="answer-draft-notice" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/35 bg-accent/10 px-4 py-3 text-sm"><span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span>You have an unsaved answer draft.</span><span data-testid="answer-draft-recovery-time">Recovery available for {formatRecoveryDuration(draftRecoverySeconds)}</span></span><span className="flex items-center gap-2"><Button type="button" onClick={recoverDraft} data-testid="button-recover-answer-draft">Recover draft</Button><Button type="button" variant="quiet" onClick={discardDraft} data-testid="button-discard-answer-draft">Discard</Button></span></div>}
    {deleted && <div role="status" aria-live="polite" data-testid="answer-undo-notice" className="mb-6 flex items-center justify-between gap-4 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3 text-sm"><span>Answer deleted.</span><Button type="button" variant="outline" onClick={undo} data-testid="button-undo-answer">Undo</Button></div>}
    <div className="mb-6 flex flex-col gap-3 sm:flex-row"><label className="relative block flex-1"><Search size={17} className="absolute left-3 top-3 text-muted-foreground" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search your answers" data-testid="input-search-answers" className="w-full rounded-lg border border-input bg-card py-2.5 pl-10 pr-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/15" /></label><div className="flex gap-1 overflow-x-auto rounded-lg border border-border bg-secondary p-1">{['All', ...categories].map((item) => <button type="button" key={item} onClick={() => setCategory(item)} data-testid={`button-filter-${item.toLowerCase().replaceAll(' ', '-')}`} className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-bold transition ${category === item ? 'bg-card text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>{item}</button>)}</div></div>
    {recovery.loading && <p role="status" className="mb-4">Checking your saved answer sources…</p>}
    {recovery.unavailable.length > 0 && <p role="status" className="mb-4">Could not read: {recovery.unavailable.join('; ')}. Existing records are preserved. Reopen Answer Library to retry.</p>}
    <RecoveredAnswers items={visibleRecovered} onDelete={remove} onEdit={id => { const answer = answers.find(item => item.id === id); if (answer) openForm(answer); }} />
    {filtered.length === 0 && visibleRecovered.length === 0 && !recovery.loading && recovery.unavailable.length === 0 ? <EmptyState icon={Clipboard} title={answers.length || recovered.length ? 'No matches here.' : 'Your good answers belong here.'} body={answers.length || recovered.length ? 'Try another search or category, or clear the filter.' : 'Save the thoughtful parts of applications once, then borrow them when time is tight.'} action={!answers.length && !recovered.length ? <Button onClick={() => openForm(null)} data-testid="button-empty-add-answer"><Plus size={16} /> Add your first answer</Button> : undefined} /> : <div className="grid gap-4 lg:grid-cols-2">{filtered.map((answer) => <AnswerCard key={answer.id} answer={answer} onEdit={() => openForm(answer)} onDelete={() => remove(answer.id)} />)}</div>}
    {showForm && <AnswerForm answer={editing} initialDraft={recoveredDraft} returnFocusRef={formReturnFocusRef} fallbackFocusRef={pageAddButtonRef} onClose={closeForm} onSave={saveAnswer} />}
  </div>;
}

function AnswerForm({ answer, initialDraft, returnFocusRef, fallbackFocusRef, onClose, onSave }: { answer: AnswerSnippet | null; initialDraft?: AnswerDraft; returnFocusRef: React.RefObject<HTMLElement | null>; fallbackFocusRef: React.RefObject<HTMLElement | null>; onClose: (draft: AnswerDraft) => void; onSave: (value: AnswerDraft) => void }) {
  const [title, setTitle] = useState(initialDraft?.title ?? answer?.title ?? '');
  const [category, setCategory] = useState(initialDraft?.category ?? answer?.category ?? categories[0]);
  const [content, setContent] = useState(initialDraft?.content ?? answer?.content ?? '');
  const [errors, setErrors] = useState<{ title?: string; content?: string }>({});
  const titleRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLTextAreaElement>(null);
  // Input handlers synchronously capture the user's last edit, independent of
  // whether a controlled React state render has committed before the Save click.
  const requiredDraft = useRef({ title, content });
  const clearError = (key: 'title' | 'content') => setErrors((current) => {
    if (!current[key]) return current;
    const next = { ...current };
    delete next[key];
    return next;
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    // Synchronously captured input events own required values at commit time.
    // A rapid Fill -> click must never save an older rendered value.
    const submittedTitle = requiredDraft.current.title;
    const submittedContent = requiredDraft.current.content;
    const nextErrors = {
      ...(submittedTitle.trim() ? {} : { title: 'Add a short title before saving.' }),
      ...(submittedContent.trim() ? {} : { content: 'Write an answer before saving.' }),
    };
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      // These fields already exist. A later frame could steal the user's next edit.
      if (!submittedTitle.trim()) titleRef.current?.focus();
      else contentRef.current?.focus();
      return;
    }
    onSave({ title: submittedTitle.trim(), category, content: submittedContent.trim() });
  };
  const dismiss = () => onClose({ title, category, content });
  return <Modal title={answer ? 'Edit answer' : 'New answer'} eyebrow="Answer library" onClose={dismiss} returnFocusRef={returnFocusRef} fallbackFocusRef={fallbackFocusRef}><form onSubmit={submit} className="space-y-5"><Field label="Short title" name="answer-title" value={title} onChange={(event) => { requiredDraft.current.title = event.target.value; setTitle(event.target.value); if (event.target.value.trim()) clearError('title'); }} placeholder="Why I am interested in this kind of work" required inputRef={titleRef} error={errors.title} data-testid="input-answer-title" /><SelectField label="Category" value={category} onChange={(event) => setCategory(event.target.value)} options={categories.map((item) => ({ value: item, label: item }))} testId="select-answer-category" /><TextArea label="Your answer" name="answer-content" value={content} onChange={(event) => { requiredDraft.current.content = event.target.value; setContent(event.target.value); if (event.target.value.trim()) clearError('content'); }} placeholder="Write it in your own voice. It does not need to be perfect." required textareaRef={contentRef} error={errors.content} data-testid="textarea-answer-content" /><div className="flex justify-end gap-2 pt-2"><Button type="button" variant="outline" onClick={dismiss} data-testid="button-cancel-answer">Cancel</Button><Button type="submit" data-testid="button-save-answer"><Check size={16} /> Save answer</Button></div></form></Modal>;
}

function statusTone(status: ApplicationStatus) {
  return status === 'applied' ? 'bg-primary/12 text-primary' : status === 'follow_up' ? 'bg-accent/20 text-accent-foreground' : status === 'closed' ? 'bg-muted text-muted-foreground' : 'bg-secondary text-secondary-foreground';
}

function ApplicationRow({ application, onEdit, onDelete, onDecision, guideSelected }: { application: Application; onEdit: () => void; onDelete: () => void; onDecision: (decision: OpportunityDecision) => void; guideSelected: boolean }) {
  const [expanded, setExpanded] = useState(guideSelected);
  useEffect(() => { if (guideSelected) setExpanded(true); }, [guideSelected]);
  const decisionAvailable = (application.status === 'saved' || application.status === 'preparing') && !application.submissionEvidence && !application.reconciliationConflict;
  const reviewEmail = application.emailApplication && !application.reconciliationConflict &&
    (application.status === 'saved' || application.status === 'preparing');
  return <article className={`rounded-2xl border border-border bg-card shadow-sm transition hover:shadow-md ${application.status === 'closed' ? 'opacity-70' : ''}`}><ApplicationIdentityWarning application={application} /><div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6"><div className="flex min-w-0 items-start gap-3"><span className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${application.priority === 'high' ? 'bg-accent/20 text-accent-foreground' : 'bg-secondary text-primary'}`}><BriefcaseBusiness size={18} /></span><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="truncate font-display text-2xl">{application.company}</h3><span className={`rounded-full px-2.5 py-1 font-mono-app text-[10px] uppercase tracking-wide ${statusTone(application.status)}`}>{statusLabels[application.status]}</span></div><p className="mt-1 truncate text-sm text-muted-foreground">{application.role}</p>{application.nextAction && <p className="mt-3 text-xs font-bold text-foreground"><span className="mr-1.5 text-primary">Next:</span>{application.nextAction}</p>}</div></div><div className="flex flex-wrap items-center gap-2 sm:shrink-0"><Link href={journeyOpportunityHref('/interview', application.id)} className="rounded-lg px-3 py-2 text-xs font-bold text-primary underline">Practice interview</Link>{reviewEmail && <Link href={journeyOpportunityHref('/materials', application.id)} className="rounded-lg px-3 py-2 text-xs font-bold text-primary underline">Review email materials</Link>}<button type="button" onClick={() => setExpanded(!expanded)} data-testid={`button-expand-application-${application.id}`} className="rounded-lg px-3 py-2 text-xs font-bold text-muted-foreground hover:bg-secondary hover:text-foreground">{expanded ? 'Hide details' : 'Details'}</button>{decisionAvailable && !expanded && <Button type="button" variant="outline" onClick={() => setExpanded(true)} data-testid={`button-guide-application-${application.id}`}>Match and decisions</Button>}<Button type="button" variant="outline" onClick={onEdit} data-testid={`button-edit-application-${application.id}`}><Pencil size={14} /> Edit</Button></div></div>{expanded && <div className="border-t border-border bg-secondary/35 px-5 py-5 sm:px-6">{decisionAvailable && <OpportunityDecisionGuide application={application} onDecision={onDecision} />}<div className="grid gap-5 sm:grid-cols-2"><div><p className="font-mono-app text-[10px] uppercase tracking-[.14em] text-muted-foreground">Notes</p><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{application.notes || 'No notes yet.'}</p></div><div><p className="font-mono-app text-[10px] uppercase tracking-[.14em] text-muted-foreground">Opportunity link</p>{application.url ? <a href={application.url} target="_blank" rel="noreferrer" data-testid={`link-application-url-${application.id}`} className="mt-2 inline-flex items-center gap-1.5 break-all text-sm font-bold text-primary hover:underline">{application.url}<ExternalLink size={13} /></a> : <p className="mt-2 text-sm text-muted-foreground">No link added.</p>}<p className="mt-5 font-mono-app text-[10px] text-muted-foreground">updated {formatUpdated(application.updatedAt)}</p></div></div><div className="mt-5 flex justify-end"><Button type="button" variant="danger" onClick={onDelete} data-testid={`button-delete-application-${application.id}`}><Trash2 size={14} /> Delete opportunity</Button></div></div>}</article>;
}

function ApplicationsPage({
  applications,
  setApplications,
  dismissedDraft,
  setDismissedDraft,
  draftExpiryAnnouncement,
  onDraftStarted,
  draftRecoverySeconds,
  draftRecoveryWindowSeconds,
}: {
  applications: Application[];
  setApplications: React.Dispatch<React.SetStateAction<Application[]>>;
  dismissedDraft: DismissedApplicationDraft | null;
  setDismissedDraft: React.Dispatch<React.SetStateAction<DismissedApplicationDraft | null>>;
  draftExpiryAnnouncement: string;
  onDraftStarted: () => void;
  draftRecoverySeconds: number;
  draftRecoveryWindowSeconds: DraftRecoverySeconds;
}) {
  const guidedOpportunityId = new URLSearchParams(useSearch()).get('opportunityId');
  const [trackerBanner, setTrackerBanner] = useState<{ status: string; detail: string } | null>(null);
  useEffect(() => {
    let activeFetch = true;
    fetch('/__escapehatch/tracker/status', { credentials: 'same-origin' })
      .then(async (response) => {
        const json = await response.json() as { connection?: string; reason?: string; snapshot?: TrackerSnapshot | null };
        if (!activeFetch) return;
        if (json.snapshot) {
          const connected = connectionFromSnapshot(json.snapshot);
          if (connected.status === 'CONNECTED') {
            setApplications((current) => mergeTrackerIntoApplications(current, connected.snapshot));
            setTrackerBanner({
              status: 'CONNECTED',
              detail: `${connected.snapshot.metrics.trackedRoles} tracked · ${connected.snapshot.metrics.submittedStatus} submitted · ${connected.snapshot.metrics.readyToApply} ready · captured ${connected.snapshot.capturedAtUtc}`,
            });
          } else if (connected.status === 'STALE') {
            setTrackerBanner({ status: 'STALE', detail: connected.reason });
          }
        } else {
          setTrackerBanner({ status: 'NOT_CONNECTED', detail: json.reason || 'NOT CONNECTED' });
        }
      })
      .catch(() => {
        if (activeFetch) setTrackerBanner({ status: 'NOT_CONNECTED', detail: 'Managed runtime tracker endpoint unavailable.' });
      });
    return () => { activeFetch = false; };
  }, [setApplications]);
  const [filter, setFilter] = useState<'all' | ApplicationStatus>('all');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Application | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [formAnnouncement, setFormAnnouncement] = useState('');
  const [deleted, setDeleted] = useState<{ item: Application; index: number } | null>(null);
  const pageAddButtonRef = useRef<HTMLButtonElement>(null);
  const activeFilterButtonRef = useRef<HTMLButtonElement>(null);
  const formReturnFocusRef = useRef<HTMLElement | null>(null);
  const [recoveredDraft, setRecoveredDraft] = useState<ApplicationDraft | undefined>(undefined);
  const openForm = (application: Application | null, draft?: ApplicationDraft) => {
    formReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    onDraftStarted();
    setFormAnnouncement('');
    setEditing(application);
    setRecoveredDraft(draft);
    setShowForm(true);
  };
  const filtered = useMemo(() => applications.filter((application) => (filter === 'all' || application.status === filter) && `${application.company} ${application.role} ${application.notes}`.toLowerCase().includes(search.toLowerCase())), [applications, filter, search]);
  useEffect(() => {
    if (!deleted) return;
    const timeout = window.setTimeout(() => setDeleted(null), 8000);
    return () => window.clearTimeout(timeout);
  }, [deleted]);
  useEffect(() => {
    if (!draftExpiryAnnouncement) return;
    setFormAnnouncement(draftExpiryAnnouncement);
    window.requestAnimationFrame(() => pageAddButtonRef.current?.focus());
  }, [draftExpiryAnnouncement]);
  const remove = (id: string) => {
    if (!window.confirm('Delete this opportunity from your queue?')) return;
    const index = applications.findIndex((item) => item.id === id);
    if (index < 0) return;
    const item = applications[index];
    setApplications((items) => items.filter((current) => current.id !== id));
    setDeleted({ item, index });
  };
  const undo = () => {
    if (!deleted) return;
    setApplications((items) => {
      if (items.some((item) => item.id === deleted.item.id)) return items;
      const index = Math.min(deleted.index, items.length);
      return [...items.slice(0, index), deleted.item, ...items.slice(index)];
    });
    setDeleted(null);
  };
  const closeForm = (draft: ApplicationDraft) => {
    setFormAnnouncement('No changes were saved.');
    setShowForm(false);
    const changed = editing
      ? draft.company !== editing.company
        || draft.role !== editing.role
        || draft.url !== editing.url
        || draft.status !== editing.status
        || draft.priority !== editing.priority
        || draft.notes !== editing.notes
        || draft.nextAction !== editing.nextAction
      : Boolean(draft.company.trim() || draft.role.trim() || draft.url.trim() || draft.nextAction.trim() || draft.notes.trim() || draft.status !== 'saved' || draft.priority !== 'normal');
    setDismissedDraft(changed ? { value: draft, application: editing, expiresAt: getDraftRecoveryDeadline(draftRecoveryWindowSeconds) } : null);
  };
  const saveApplication = (value: Omit<Application, 'id' | 'updatedAt'>) => {
    setApplications((items) => editing ? items.map((item) => item.id === editing.id ? applyApplicationDetails(item, value, now()) : item) : [{ ...value, id: uid(), updatedAt: now() }, ...items]);
    setFormAnnouncement('Opportunity saved.');
    setShowForm(false);
    setRecoveredDraft(undefined);
  };
  const recoverDraft = () => {
    if (!dismissedDraft) return;
    if (dismissedDraft.expiresAt <= Date.now()) {
      setDismissedDraft(null);
      setFormAnnouncement('Your unsaved opportunity draft is no longer available.');
      window.requestAnimationFrame(() => pageAddButtonRef.current?.focus());
      return;
    }
    openForm(dismissedDraft.application, dismissedDraft.value);
    setDismissedDraft(null);
    setFormAnnouncement('Your saved opportunity draft was reopened.');
  };
  const discardDraft = () => {
    setDismissedDraft(null);
    setFormAnnouncement('Unsaved opportunity draft discarded.');
  };
  return <div>
    <PageIntro eyebrow="Application queue" title="Keep the queue small." description="A short list you can actually move through is more useful than a perfect list you never open." action={<Button ref={pageAddButtonRef} onClick={() => openForm(null)} data-testid="button-add-application"><Plus size={16} /> Add opportunity</Button>} />
    {trackerBanner && <div role="status" data-testid="applications-tracker-banner" data-tracker-status={trackerBanner.status} className="mb-6 rounded-xl border border-border bg-card px-4 py-3 text-sm"><span className="font-bold">{trackerBanner.status}</span><span className="mt-1 block text-xs text-muted-foreground">{trackerBanner.detail}</span></div>}
    <div role="status" aria-live="polite" aria-atomic="true" data-testid="application-form-announcement" className="sr-only">{formAnnouncement}</div>
    {dismissedDraft && dismissedDraft.expiresAt > Date.now() && <div role="status" aria-live="polite" data-testid="application-draft-notice" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/35 bg-accent/10 px-4 py-3 text-sm"><span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span>You have an unsaved opportunity draft.</span><span data-testid="application-draft-recovery-time">Recovery available for {formatRecoveryDuration(draftRecoverySeconds)}</span></span><span className="flex items-center gap-2"><Button type="button" onClick={recoverDraft} data-testid="button-recover-application-draft">Recover draft</Button><Button type="button" variant="quiet" onClick={discardDraft} data-testid="button-discard-application-draft">Discard</Button></span></div>}
    {deleted && <div role="status" aria-live="polite" data-testid="application-undo-notice" className="mb-6 flex items-center justify-between gap-4 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3 text-sm"><span>Opportunity deleted.</span><Button type="button" variant="outline" onClick={undo} data-testid="button-undo-application">Undo</Button></div>}
    <div className="mb-6 flex flex-col gap-3 sm:flex-row"><label className="relative block flex-1"><Search size={17} className="absolute left-3 top-3 text-muted-foreground" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search company, role, or notes" data-testid="input-search-applications" className="w-full rounded-lg border border-input bg-card py-2.5 pl-10 pr-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/15" /></label><div className="flex gap-1 overflow-x-auto rounded-lg border border-border bg-secondary p-1">{(['all', 'saved', 'preparing', 'applied', 'follow_up', 'closed'] as const).map((item) => <button ref={item === filter ? activeFilterButtonRef : undefined} type="button" key={item} onClick={() => setFilter(item)} aria-pressed={filter === item} data-testid={`button-filter-application-${item}`} className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-bold transition ${filter === item ? 'bg-card text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>{item === 'all' ? 'All' : statusLabels[item]}</button>)}</div></div>
    {filtered.length === 0 ? <EmptyState icon={BriefcaseBusiness} title={applications.length ? 'Nothing matches that filter.' : 'Your next move starts here.'} body={applications.length ? 'Try a different search or status.' : 'Add a role you are curious about. Keep it light: company, title, and one next action is enough.'} action={!applications.length ? <Button onClick={() => openForm(null)} data-testid="button-empty-add-application"><Plus size={16} /> Add first opportunity</Button> : undefined} /> : <div className="space-y-3">{filtered.map((application) => <ApplicationRow key={application.id} guideSelected={guidedOpportunityId === application.id} application={application} onEdit={() => openForm(application)} onDelete={() => remove(application.id)} onDecision={decision => setApplications(items => items.map(item => item.id === application.id && item.url === application.url && item.company === application.company && item.role === application.role && (item.status === 'saved' || item.status === 'preparing') && !item.submissionEvidence && !item.reconciliationConflict ? { ...item, opportunityDecision: decision, updatedAt: now() } : item))} />)}</div>}
    {showForm && <ApplicationForm application={editing} initialDraft={recoveredDraft} returnFocusRef={formReturnFocusRef} fallbackFocusRef={activeFilterButtonRef} onClose={closeForm} onSave={saveApplication} />}
  </div>;
}

function ApplicationForm({ application, initialDraft, returnFocusRef, fallbackFocusRef, onClose, onSave }: { application: Application | null; initialDraft?: ApplicationDraft; returnFocusRef: React.RefObject<HTMLElement | null>; fallbackFocusRef: React.RefObject<HTMLElement | null>; onClose: (draft: ApplicationDraft) => void; onSave: (value: ApplicationDraft) => void }) {
  const [form, setForm] = useState<ApplicationDraft>({ company: initialDraft?.company ?? application?.company ?? '', role: initialDraft?.role ?? application?.role ?? '', url: initialDraft?.url ?? application?.url ?? '', status: initialDraft?.status ?? application?.status ?? 'saved', priority: initialDraft?.priority ?? application?.priority ?? 'normal', notes: initialDraft?.notes ?? application?.notes ?? '', nextAction: initialDraft?.nextAction ?? application?.nextAction ?? '' });
  const [errors, setErrors] = useState<{ company?: string; role?: string; url?: string }>({});
  const companyRef = useRef<HTMLInputElement>(null);
  const roleRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const requiredDraft = useRef({ company: form.company, role: form.role, url: form.url });
  const clearError = (key: 'company' | 'role' | 'url') => setErrors((current) => {
    if (!current[key]) return current;
    const next = { ...current };
    delete next[key];
    return next;
  });
  const update = (key: keyof typeof form) => (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const value = event.target.value;
    if (key === 'company' || key === 'role' || key === 'url') requiredDraft.current[key] = value;
    setForm((current) => ({ ...current, [key]: value }));
    if ((key === 'company' || key === 'role' || key === 'url') && value.trim()) clearError(key);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    // Validate synchronously captured company/role edits before committing.
    // React's pending render must not certify a stale pre-edit value.
    const submittedCompany = requiredDraft.current.company;
    const submittedRole = requiredDraft.current.role;
    const nextErrors = {
      ...(submittedCompany.trim() ? {} : { company: 'Add a company before saving.' }),
      ...(submittedRole.trim() ? {} : { role: 'Add a role before saving.' }),
      ...(application && applicationUrlEditConflicts(application, requiredDraft.current.url) ? { url: 'This record has application evidence. Add a separate opportunity for a different job link.' } : {}),
    };
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      if (!submittedCompany.trim()) companyRef.current?.focus();
      else if (!submittedRole.trim()) roleRef.current?.focus();
      else urlRef.current?.focus();
      return;
    }
    onSave({ ...form, url: requiredDraft.current.url, company: submittedCompany.trim(), role: submittedRole.trim() });
  };
  const dismiss = () => onClose(form);
  return <Modal title={application ? 'Edit opportunity' : 'Add opportunity'} eyebrow="Application queue" onClose={dismiss} returnFocusRef={returnFocusRef} fallbackFocusRef={fallbackFocusRef}><form onSubmit={submit} className="space-y-5"><div className="grid gap-4 sm:grid-cols-2"><Field label="Company" name="company" value={form.company} onChange={update('company')} placeholder="Company name" required inputRef={companyRef} error={errors.company} data-testid="input-application-company" /><Field label="Role" name="role" value={form.role} onChange={update('role')} placeholder="Role or title" required inputRef={roleRef} error={errors.role} data-testid="input-application-role" /></div><Field label="Job link" name="url" type="url" value={form.url} onChange={update('url')} placeholder="https://..." inputRef={urlRef} error={errors.url} data-testid="input-application-url" /><div className="grid gap-4 sm:grid-cols-2"><SelectField label="Status" value={form.status} onChange={update('status')} options={(Object.keys(statusLabels) as ApplicationStatus[]).map((key) => ({ value: key, label: statusLabels[key] }))} testId="select-application-status" /><SelectField label="Priority" value={form.priority} onChange={update('priority')} options={[{ value: 'high', label: 'High' }, { value: 'normal', label: 'Normal' }, { value: 'low', label: 'Low' }]} testId="select-application-priority" /></div><Field label="Next action" name="nextAction" value={form.nextAction} onChange={update('nextAction')} placeholder="Read the role brief, ask for a referral..." data-testid="input-application-next-action" /><TextArea label="Notes" name="notes" value={form.notes} onChange={update('notes')} placeholder="What stood out? What do you want to remember?" data-testid="textarea-application-notes" /><div className="flex justify-end gap-2 pt-2"><Button type="button" variant="outline" onClick={dismiss} data-testid="button-cancel-application">Cancel</Button><Button type="submit" data-testid="button-save-application"><Check size={16} /> Save opportunity</Button></div></form></Modal>;
}

function AssistProgress({ session }: { session: AssistSession }) {
  const current = session.pages.find((page) => page.key === session.currentPageKey);
  return (
    <section className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7" data-testid="assist-session-progress">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
        <div>
          <p className="font-mono-app text-[10px] uppercase tracking-[.16em] text-muted-foreground">Observed page progress</p>
          <h2 className="mt-2 font-display text-2xl">The user stays in control</h2>
          <p className="mt-1 max-w-xl text-sm leading-6 text-muted-foreground">{session.message}</p>
          <p className="mt-2 text-xs text-muted-foreground" data-testid="assist-session-context">Origin: {session.origin || 'Not connected'} · {session.pages.length} page{session.pages.length === 1 ? '' : 's'} observed</p>
        </div>
        <span className={`rounded-full px-3 py-1 font-mono-app text-[10px] uppercase tracking-wide ${session.emergencyStopped ? 'bg-destructive/10 text-destructive' : session.paused ? 'bg-accent/20 text-accent-foreground' : 'bg-secondary text-primary'}`}>
          {session.emergencyStopped ? 'Emergency stop' : session.paused ? 'Paused' : session.active ? 'Active' : 'Not connected'}
        </span>
      </div>
      {current && <div className="mt-5 grid gap-3 sm:grid-cols-5">
        {[
          ['Filled', current.filled],
          ['Already populated', current.alreadyPopulated],
          ['Manual review', current.manualReview],
          ['Blocked', current.blocked],
          ['Unknown', current.unknown],
        ].map(([label, value]) => <div key={String(label)} className="rounded-xl bg-secondary/55 p-3"><p className="font-mono-app text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p><p className="mt-2 font-display text-2xl">{value}</p></div>)}
      </div>}
      <p className="mt-5 border-t border-border pt-4 text-xs leading-5 text-muted-foreground">These are observations of pages the assist session has seen. A route change or filled page is never treated as an application submission or completion.</p>
    </section>
  );
}

function AssistPage({
  profile,
  assistProfile,
  setAssistProfile,
  sourceBindings,
  answers,
  applications,
  setProfile,
  setAnswers,
  setApplications,
}: {
  profile: Profile;
  assistProfile: AssistProfile;
  setAssistProfile: React.Dispatch<React.SetStateAction<AssistProfile>>;
  sourceBindings: SourceBinding[];
  answers: AnswerSnippet[];
  applications: Application[];
  setProfile: React.Dispatch<React.SetStateAction<Profile>>;
  setAnswers: React.Dispatch<React.SetStateAction<AnswerSnippet[]>>;
  setApplications: React.Dispatch<React.SetStateAction<Application[]>>;
}) {
  const [session, setSession] = useStoredState<AssistSession>(ASSIST_SESSION_KEY, initialSession(), parseAssistSessionStatus);
  const [assistAnswers, setAssistAnswers] = useStoredState<AssistAnswer[]>(ASSIST_ANSWERS_KEY, [], (value) => Array.isArray(value) ? value.filter((item): item is AssistAnswer => Boolean(item && typeof item === 'object' && typeof (item as AssistAnswer).id === 'string' && typeof (item as AssistAnswer).content === 'string')) : null);
  const [resume, setResume] = useState<ResumeImport | null>(null);
  const [feedback, setFeedback] = useState('');
  const [pendingSync, setPendingSync] = useState<{ profile: AssistProfile; answers: AssistAnswer[]; baseProfile?: Profile } | null>(null);
  const [milestone, setMilestone] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const sessionFileRef = useRef<HTMLInputElement>(null);
  const currentAnswers: AssistAnswer[] = [...answers.map((answer) => ({ ...answer, scope: 'reusable' as const })), ...assistAnswers].filter((answer, index, items) => items.findIndex((item) => item.id === answer.id) === index);

  const importResume = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const text = file.type === 'text/plain' || file.name.endsWith('.txt') ? String(reader.result) : await extractResumeText(file);
        setResume(parseResumeText(text, file.name));
        setFeedback('Resume read locally. Review each proposal before saving anything.');
      } catch (error) {
        setResume(null);
        setFeedback(error instanceof Error ? error.message : 'The resume could not be read.');
      }
    };
    reader.onerror = () => setFeedback('The resume could not be read.');
    if (file.type === 'text/plain' || file.name.endsWith('.txt')) reader.readAsText(file);
    else reader.readAsArrayBuffer(file);
    event.target.value = '';
  };

  const reviewProposal = (id: string, review: ReviewedProposal['review']) => {
    setResume((current) => current ? { ...current, proposals: current.proposals.map((item) => item.id === id ? { ...item, review } : item) } : current);
  };
  const editProposal = (proposal: ReviewedProposal) => {
    const next = window.prompt('Edit this proposed value before accepting it.', proposal.value);
    if (next === null) return;
    setResume((current) => current ? { ...current, proposals: current.proposals.map((item) => item.id === proposal.id ? { ...item, value: next, review: 'edited' } : item) } : current);
  };
  const approveResume = () => {
    if (!resume) return;
    const accepted = resume.proposals.filter((item) => item.review === 'accepted' || item.review === 'edited');
    const nextAssist = applyAcceptedResumeImport(resume, accepted, assistProfile);
    const nextBase: Profile = { ...profile, ...getAcceptedResumeContactPatch(accepted) };
    setAssistProfile(nextAssist);
    setProfile(nextBase);
    const summaryAnswer = accepted.find((item) => item.section === 'summary' && item.field === 'professional_summary');
    if (summaryAnswer && !answers.some((answer) => answer.title === 'Professional summary')) {
      setAnswers((items) => [{ id: uid(), title: 'Professional summary', category: 'Career story', content: summaryAnswer.value, updatedAt: now() }, ...items]);
      setAssistAnswers((items) => [{ id: uid(), title: 'Professional summary', category: 'Career story', content: summaryAnswer.value, updatedAt: now(), scope: 'reusable', canonicalId: 'professional-summary' }, ...items.filter((item) => item.canonicalId !== 'professional-summary')]);
    }
    setFeedback(`${accepted.length} reviewed proposal${accepted.length === 1 ? '' : 's'} saved locally. Rejected proposals were not saved.`);
    setResume(null);
  };
  const exportSync = () => {
    const blob = new Blob([serializeSyncPayload(assistProfile, currentAnswers, profile, 'cockpit')], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'escape-hatch-assist-sync.json';
    anchor.click();
    URL.revokeObjectURL(url);
    setFeedback('Reviewed assist sync exported. Nothing was sent to a server.');
  };
  const importSync = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const result = parseSyncPayload(JSON.parse(String(reader.result)));
        if (!result.ok) { setFeedback(result.error); return; }
        setPendingSync(result.payload);
        setFeedback('Sync validated. Choose how to handle the incoming changes.');
      } catch { setFeedback('This sync file is not valid JSON.'); }
    };
    reader.onerror = () => setFeedback('The sync file could not be read.');
    reader.readAsText(file);
    event.target.value = '';
  };
  const applySync = (choice: 'keep-current' | 'use-incoming' | 'merge') => {
    if (!pendingSync) return;
    const currentPayload = JSON.parse(serializeSyncPayload(assistProfile, currentAnswers, profile, 'cockpit')) as Parameters<typeof mergeSyncPayload>[0];
    try {
      const next = mergeSyncPayload(currentPayload, { ...pendingSync, schema: 'escape-hatch-assist-sync', version: 1, exportedAt: new Date().toISOString(), source: 'recovery-import' }, choice);
      setAssistProfile(next.profile);
      if (next.baseProfile) setProfile(next.baseProfile);
      setAnswers(next.answers.map(({ scope: _scope, canonicalId: _canonicalId, opportunityId: _opportunityId, provenance: _provenance, ...answer }) => answer));
      setAssistAnswers(next.answers);
      setPendingSync(null);
      setFeedback(choice === 'keep-current' ? 'Current work kept. Incoming sync was not applied.' : 'Sync applied after your explicit choice.');
    } catch {
      setFeedback('These personal profiles cannot be verified as the same workspace owner. No records were changed. Keep each person in a separate workspace and review the incoming file before switching.');
    }
  };
  const recordMilestone = () => {
    if (!milestone) return;
    setApplications((items) => items.map((item) => item.id === milestone ? { ...item, status: 'applied',
      nextAction: 'Application submitted — follow up when appropriate', updatedAt: now() } : item));
    setFeedback('Applied milestone recorded by you. EscapeHatch did not infer it from page progress.');
  };
  const importSession = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const value = parseAssistSessionStatus(JSON.parse(String(reader.result)));
        if (!value) throw new Error('This file is not an assist session status export.');
        setSession(value);
        setFeedback('Observed assist session imported. It does not change application status.');
      } catch (error) {
        setFeedback(error instanceof Error ? error.message : 'The assist session could not be imported.');
      }
    };
    reader.onerror = () => setFeedback('The assist session could not be read.');
    reader.readAsText(file);
    event.target.value = '';
  };
  const exportSession = () => {
    const blob = new Blob([JSON.stringify(session, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'escape-hatch-assist-session.json';
    anchor.click();
    URL.revokeObjectURL(url);
    setFeedback('Assist session status exported. Profile data and application milestones were not changed.');
  };

  return <div>
    {!containerWorkspace && <ManagedBrowserAssist assistProfile={assistProfile} setAssistProfile={setAssistProfile} profile={profile} setProfile={setProfile} applications={applications} setApplications={setApplications} />}
     <PageIntro eyebrow={containerWorkspace ? containerAssistLabel : "Browser assist"} title={containerWorkspace ? "Review your reusable answers." : "Fill the repeatable parts."} description={containerWorkspace ? "Review your reusable answers and career details here. Open the posting from Applications to complete the employer form in your browser." : "Launch an application in managed Chrome above. Review your reusable knowledge here, fill known contact fields, and prepare attachments without installing an extension."} action={<div className="flex flex-wrap justify-end gap-2"><Button variant="outline" type="button" onClick={() => fileRef.current?.click()} data-testid="button-import-resume"><FileUp size={16} /> Import resume</Button><Button variant="outline" type="button" onClick={exportSync} data-testid="button-export-assist-sync"><FileDown size={16} /> Export assist sync</Button><Button variant="outline" type="button" onClick={exportSession} data-testid="button-export-assist-session"><FileDown size={16} /> Export session status</Button><label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2.5 text-sm font-bold hover:bg-secondary"><FileUp size={16} /> Import session<input ref={sessionFileRef} type="file" accept="application/json,.json" onChange={importSession} className="hidden" data-testid="input-import-assist-session" /></label><input ref={fileRef} type="file" accept=".pdf,.txt,text/plain,application/pdf" onChange={importResume} className="hidden" data-testid="input-import-resume" /></div>} />
    <SourcePackageSummary profile={profile} assistProfile={assistProfile} applications={applications} sourceBindings={sourceBindings} />
    {feedback && <p role="status" aria-live="polite" data-testid="assist-feedback" className="mb-5 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3 text-sm font-bold text-primary">{feedback}</p>}
    <div className="grid gap-5 lg:grid-cols-[1.25fr_.75fr]">
      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7">
        <div className="flex items-start justify-between gap-4"><div><p className="font-mono-app text-[10px] uppercase tracking-[.16em] text-muted-foreground">Reviewed local knowledge</p><h2 className="mt-2 font-display text-2xl">Ready for an application page</h2><p className="mt-1 text-sm leading-6 text-muted-foreground">Only accepted or edited proposals become reusable data. Source labels and snippets stay attached for review.</p></div><ShieldCheck size={21} className="text-primary" /></div>
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          {[
            ['Contact', `${[assistProfile.contact.first_name, assistProfile.contact.last_name].filter(Boolean).join(' ') || 'Not reviewed'} · ${assistProfile.contact.email || 'No email'}`],
            ['Summary', assistProfile.summary ? 'Reviewed summary ready' : 'No summary reviewed'],
            ['Skills', `${assistProfile.skills.length} reusable skills`],
            ['Experience', `${assistProfile.experience.length} reviewed roles`],
            ['Projects', `${assistProfile.projects.length} reviewed projects`],
            ['Education', `${assistProfile.education.length} reviewed entries`],
          ].map(([label, value]) => <div key={label} className="rounded-xl bg-secondary/55 p-4"><p className="font-mono-app text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p><p className="mt-2 text-sm font-bold">{value}</p></div>)}
        </div>
        <div className="mt-6 border-t border-border pt-5">
          <p className="font-mono-app text-[10px] uppercase tracking-[.16em] text-muted-foreground">Bridge recovery</p>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">Sync is user initiated and validated. If the extension is unavailable, export this JSON and import it from its Profile bridge panel later.</p>
       <div className="mt-4 flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={exportSync}>Export reviewed sync</Button><label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2.5 text-sm font-bold hover:bg-secondary"><FileUp size={16} /> Import reviewed sync<input type="file" accept="application/json,.json" onChange={importSync} className="hidden" data-testid="input-import-assist-sync" /></label></div>
        </div>
      </section>
      {containerWorkspace ? <aside className="h-fit rounded-2xl border border-border bg-card p-5 sm:p-6">
        <h2 className="font-display text-2xl">Open your employer form</h2>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">Choose the posting from your saved opportunities. This workspace keeps the material you review here, and your browser handles employer sign-in and submission.</p>
        <Link href="/applications" className="mt-4 inline-flex min-h-11 items-center font-bold text-primary underline underline-offset-4">Open Applications</Link>
      </aside> : <aside className="h-fit rounded-2xl border border-border bg-primary p-5 text-primary-foreground shadow-sm sm:p-6">
        <p className="font-mono-app text-[10px] uppercase tracking-[.16em] text-primary-foreground/65">Your application, one place</p>
        <h2 className="mt-2 font-display text-2xl">The cockpit starts the browser.</h2>
        <p className="mt-5 text-sm leading-6 text-primary-foreground/80">Select the opportunity above and click <strong className="text-primary-foreground">Launch application</strong>. EscapeHatch opens a separate managed Chrome window. Return here whenever the employer moves you to a new page to fill recognized fields or attach a PDF.</p>
        <p className="mt-5 border-t border-primary-foreground/15 pt-4 text-xs leading-5 text-primary-foreground/65">The older extension is optional, not part of the native launch path. Authentication, legal answers, Next/Continue, and Submit are yours to control.</p>
      </aside>}
    </div>
    {resume && <section className="mt-5 rounded-2xl border border-accent/50 bg-accent/10 p-5 sm:p-7" data-testid="resume-review-panel">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start"><div><p className="font-mono-app text-[10px] uppercase tracking-[.16em] text-accent-foreground">Review before saving</p><h2 className="mt-2 font-display text-2xl">{resume.fileName}</h2><p className="mt-1 text-sm leading-6 text-muted-foreground">Each proposal includes source context. Accept, edit, or reject individually. Nothing is saved until you choose Save reviewed proposals.</p></div><Button type="button" onClick={approveResume} data-testid="button-save-reviewed-resume"><Check size={16} /> Save reviewed proposals</Button></div>
      <div className="mt-5 grid gap-3 lg:grid-cols-2">{resume.proposals.map((proposal) => <article key={proposal.id} className="rounded-xl border border-border bg-card p-4" data-testid={`resume-proposal-${proposal.id}`}><div className="flex items-start justify-between gap-3"><div><span className="font-mono-app text-[10px] uppercase tracking-wide text-primary">{proposal.section} · {proposal.field}</span><p className="mt-2 whitespace-pre-wrap text-sm leading-6">{proposal.value}</p></div><span className={`rounded-full px-2 py-1 text-[10px] font-bold uppercase ${proposal.review === 'rejected' ? 'bg-destructive/10 text-destructive' : proposal.review === 'proposed' ? 'bg-secondary text-muted-foreground' : 'bg-primary/10 text-primary'}`}>{proposal.review}</span></div><p className="mt-3 border-t border-border pt-3 text-xs leading-5 text-muted-foreground">Source: {proposal.provenance.label}{proposal.provenance.page ? ` · page ${proposal.provenance.page}` : ''}{proposal.provenance.snippet ? ` · “${proposal.provenance.snippet}”` : ''}</p><div className="mt-3 flex flex-wrap gap-2"><Button type="button" variant={proposal.review === 'accepted' ? 'primary' : 'outline'} onClick={() => reviewProposal(proposal.id, 'accepted')}>Accept</Button><Button type="button" variant="quiet" onClick={() => editProposal(proposal)}>Edit</Button><Button type="button" variant="danger" onClick={() => reviewProposal(proposal.id, 'rejected')}>Reject</Button></div></article>)}</div>
    </section>}
    {pendingSync && <section className="mt-5 rounded-2xl border border-accent/45 bg-accent/10 p-5" data-testid="assist-sync-conflict"><p className="font-bold">Incoming sync needs a choice</p><p className="mt-1 text-sm leading-6 text-muted-foreground">The incoming profile or answers differ from current work. Choose a side or merge unique entries; nothing is overwritten silently.</p><div className="mt-4 flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={() => applySync('keep-current')}>Keep current</Button><Button type="button" onClick={() => applySync('merge')}>Merge unique items</Button><Button type="button" onClick={() => applySync('use-incoming')}>Use incoming</Button></div></section>}
    <div className="mt-5"><AssistProgress session={session} /></div>
    <section className="mt-5 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7"><div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end"><div><p className="font-mono-app text-[10px] uppercase tracking-[.16em] text-muted-foreground">Explicit milestone</p><h2 className="mt-2 font-display text-2xl">Record what you decided</h2><p className="mt-1 text-sm leading-6 text-muted-foreground">Observed pages are not applications. Choose an opportunity only when you personally want to record an applied milestone.</p></div><div className="flex flex-wrap gap-2"><select value={milestone} onChange={(event) => setMilestone(event.target.value)} data-testid="select-assist-milestone" className="max-w-[220px] rounded-lg border border-input bg-background px-3 py-2.5 text-sm"><option value="">Choose opportunity</option>{applications.filter((item) => item.status !== 'closed').map((item) => <option key={item.id} value={item.id}>{item.company} · {item.role}</option>)}</select><Button type="button" onClick={recordMilestone} disabled={!milestone} data-testid="button-record-assist-milestone">Record applied</Button></div></div>{session.pages.length > 0 && <div className="mt-6 space-y-2">{session.pages.map((page) => <div key={page.key} className="flex flex-col gap-1 rounded-lg bg-secondary/55 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"><span className="font-bold">{page.title || 'Application page'}</span><span className="text-xs text-muted-foreground">{page.status} · {page.filled} filled · {formatUpdated(page.scannedAt)}</span></div>)}</div>}</section>
  </div>;
}

function NotFoundPage() {
  return <div className="flex min-h-[70dvh] flex-col items-center justify-center text-center"><XCircle size={34} className="text-accent" /><h1 className="mt-5 font-display text-4xl">That hatch is closed.</h1><p className="mt-2 text-sm text-muted-foreground">The page you were looking for does not exist.</p><Link href="/" data-testid="link-back-home" className="mt-6 font-bold text-primary hover:underline">Back to today</Link></div>;
}

function Router() {
  const [profile, setProfile] = useStoredState<Profile>(PROFILE_KEY, emptyProfile, parseProfileStorage);
  const [assistProfile, setAssistProfile] = useStoredState<AssistProfile>(ASSIST_KEY, emptyAssistProfile(profile), parseAssistProfile);
  const [sourceBindings, setSourceBindings] = useStoredState<SourceBinding[]>(SOURCE_BINDINGS_KEY, [], parseSourceBindings);
  const [answers, setAnswers] = useStoredState<AnswerSnippet[]>(ANSWERS_KEY, [], parseAnswersStorage);
  const [applications, setApplications] = useStoredState<Application[]>(APPLICATIONS_KEY, [], parseApplicationsStorage);
  const [draftRecoverySeconds, setDraftRecoverySeconds] = useStoredState(
    DRAFT_RECOVERY_KEY,
    DEFAULT_DRAFT_RECOVERY_SECONDS,
    parseDraftRecoveryStorage,
  );
  const [dismissedAnswerDraft, setDismissedAnswerDraft] = useState<DismissedAnswerDraft | null>(null);
  const [dismissedApplicationDraft, setDismissedApplicationDraft] = useState<DismissedApplicationDraft | null>(null);
  const [answerDraftExpiryAnnouncement, setAnswerDraftExpiryAnnouncement] = useState('');
  const [applicationDraftExpiryAnnouncement, setApplicationDraftExpiryAnnouncement] = useState('');
  const answerDraftRecoverySeconds = useDraftRecoverySeconds(dismissedAnswerDraft?.expiresAt ?? null);
  const applicationDraftRecoverySeconds = useDraftRecoverySeconds(dismissedApplicationDraft?.expiresAt ?? null);
  useEffect(() => {
    if (!dismissedAnswerDraft) return;
    const remainingMs = Math.max(0, dismissedAnswerDraft.expiresAt - Date.now());
    const expire = () => {
      if (dismissedAnswerDraft.expiresAt > Date.now()) return;
      setDismissedAnswerDraft(null);
      setAnswerDraftExpiryAnnouncement('Your unsaved answer draft is no longer available.');
    };
    const timeout = window.setTimeout(expire, remainingMs);
    document.addEventListener('visibilitychange', expire);
    window.addEventListener('focus', expire);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener('visibilitychange', expire);
      window.removeEventListener('focus', expire);
    };
  }, [dismissedAnswerDraft, draftRecoverySeconds]);
  useEffect(() => {
    if (!dismissedApplicationDraft) return;
    const remainingMs = Math.max(0, dismissedApplicationDraft.expiresAt - Date.now());
    const expire = () => {
      if (dismissedApplicationDraft.expiresAt > Date.now()) return;
      setDismissedApplicationDraft(null);
      setApplicationDraftExpiryAnnouncement('Your unsaved opportunity draft is no longer available.');
    };
    const timeout = window.setTimeout(expire, remainingMs);
    document.addEventListener('visibilitychange', expire);
    window.addEventListener('focus', expire);
    return () => {
      window.clearTimeout(timeout);
      document.removeEventListener('visibilitychange', expire);
      window.removeEventListener('focus', expire);
    };
  }, [dismissedApplicationDraft, draftRecoverySeconds]);
  const restoreWorkspace = (workspace: WorkspaceExport) => {
    const storage = getLocalStorage();
    const persisted = [
      writeStoredValue(storage, PROFILE_KEY, workspace.profile),
      writeStoredValue(storage, ANSWERS_KEY, workspace.answers),
      writeStoredValue(storage, APPLICATIONS_KEY, workspace.applications),
    ].every(Boolean);
    setProfile(workspace.profile);
    setAnswers(workspace.answers);
    setApplications(workspace.applications);
    return persisted;
  };
  return <AppShell profile={profile}><Switch><Route path="/"><HomePage profile={profile} answers={answers} assistProfile={assistProfile} applications={applications} setApplications={setApplications} /></Route><Route path="/journey"><JourneyAtlas applications={applications} /></Route><Route path="/interview"><InterviewPracticeScene applications={applications} /></Route><Route path="/profile"><ProfilePage profile={profile} assistProfile={assistProfile} answers={answers} applications={applications} setProfile={setProfile} setAnswers={setAnswers} setApplications={setApplications} onRestoreWorkspace={restoreWorkspace} draftRecoverySeconds={draftRecoverySeconds} setDraftRecoverySeconds={setDraftRecoverySeconds} /></Route><Route path="/answers"><AnswersPage assistProfile={assistProfile} profile={profile} answers={answers} setAnswers={setAnswers} dismissedDraft={dismissedAnswerDraft} setDismissedDraft={setDismissedAnswerDraft} draftExpiryAnnouncement={answerDraftExpiryAnnouncement} onDraftStarted={() => setAnswerDraftExpiryAnnouncement('')} draftRecoverySeconds={answerDraftRecoverySeconds} draftRecoveryWindowSeconds={draftRecoverySeconds} /></Route><Route path="/applications"><ApplicationsPage applications={applications} setApplications={setApplications} dismissedDraft={dismissedApplicationDraft} setDismissedDraft={setDismissedApplicationDraft} draftExpiryAnnouncement={applicationDraftExpiryAnnouncement} onDraftStarted={() => setApplicationDraftExpiryAnnouncement('')} draftRecoverySeconds={applicationDraftRecoverySeconds} draftRecoveryWindowSeconds={draftRecoverySeconds} /></Route><Route path="/sources"><SourcesPage profile={profile} assistProfile={assistProfile} applications={applications} sourceBindings={sourceBindings} onApprove={(value) => { persistSourceApproval(getLocalStorage(), value); setProfile(value.profile); setAssistProfile(value.assist); setSourceBindings(value.bindings); }} onForget={() => setSourceBindings([])} /></Route><Route path="/materials">{containerWorkspace ? <PageIntro eyebrow="Application materials" title="Attach files on the employer’s site." description={containerMaterialsHelp} action={<Link href="/applications" className="inline-flex min-h-11 items-center font-bold text-primary underline">Open Applications</Link>} /> : <MaterialsReviewScene applications={applications} />}</Route><Route path="/assist"><AssistPage assistProfile={assistProfile} setAssistProfile={setAssistProfile} sourceBindings={sourceBindings} profile={profile} answers={answers} applications={applications} setProfile={setProfile} setAnswers={setAnswers} setApplications={setApplications} /></Route><Route component={NotFoundPage} /></Switch></AppShell>;
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return <QueryClientProvider client={queryClient}><TooltipProvider><WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}><RoutedErrorBoundary><Router /></RoutedErrorBoundary></WouterRouter><Toaster /></TooltipProvider></QueryClientProvider>;
}

export default App;
