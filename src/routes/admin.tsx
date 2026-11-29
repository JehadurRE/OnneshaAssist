import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import React, { useEffect, useState } from "react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { StaffShell } from "@/components/layout/StaffShell";
import {
  AdminPracticalPanel,
  type FinalExamDeskView,
} from "@/components/admin/AdminPracticalPanel";
import { AdminLmsPanel } from "@/components/admin/AdminLmsPanel";
import { AdminAiPoolPanel } from "@/components/admin/AdminAiPoolPanel";
import { CertificateDesignerStudio } from "@/components/admin/CertificateDesignerStudio";
import { EmailTemplatesStudio } from "@/components/admin/EmailTemplatesStudio";
import { CertificateView } from "@/components/common/CertificateView";
import { useAuth } from "@/lib/auth-context";
import { useLanguage } from "@/lib/i18n";
import {
  db,
  DbSalesLead,
  DbTransaction,
  formatDeterministicCertNumber,
  isCoursePrivate,
} from "@/lib/db";
import { downloadCertificatePdf } from "@/lib/pdf-generator";
import { clampPassThresholdPct, isPassingScore, resolvePassThresholdPct } from "@/lib/scoring";
import { gameEngine } from "@/lib/game-engine";
import {
  serverAdminBulkSendStudentCredentials,
  serverAdminMutateStore,
  serverAdminSetStudentCredentials,
  serverGetActiveRooms,
  serverResetAllStaffPasswords,
  serverSendCourseCertificateEmail,
} from "@/lib/server-session";
import {
  BrandingSettings,
  CertificateData,
  Course,
  ExamResultRecord,
  ExamSessionRecord,
  ManagedUser,
  Quiz,
  Region,
  RosterStudent,
} from "@/lib/types";
import {
  AlertCircle,
  Award,
  BookOpen,
  Building2,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  GraduationCap,
  KeyRound,
  Layers,
  LayoutDashboard,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Pencil,
  Percent,
  Play,
  Plus,
  Radio,
  Receipt,
  RefreshCw,
  Search,
  Send,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  UserCheck,
  UserCog,
  UserPlus,
  Users,
  X,
  XCircle,
} from "lucide-react";

interface ActiveRoomRow {
  pin: string;
  quizId: string;
  quizTitleEn: string;
  quizTitleBn: string;
  hostId?: string;
  phase: string;
  participantCount: number;
  totalQuestions: number;
  allowedRegionName: string;
}

interface AdminSearch {
  tab?: string | undefined;
  courseId?: string | undefined;
  desk?: string | undefined;
  sub?: string | undefined;
  cert?: "quiz" | "course" | undefined;
  studio?: "theme" | "logos" | "signatories" | undefined;
}

export const Route = createFileRoute("/admin")({
  validateSearch: (search: Record<string, unknown>): AdminSearch => ({
    tab: typeof search["tab"] === "string" ? search["tab"] : undefined,
    courseId: typeof search["courseId"] === "string" ? search["courseId"] : undefined,
    desk: typeof search["desk"] === "string" ? search["desk"] : undefined,
    sub: typeof search["sub"] === "string" ? search["sub"] : undefined,
    cert: search["cert"] === "quiz" || search["cert"] === "course" ? search["cert"] : undefined,
    studio:
      search["studio"] === "theme" ||
      search["studio"] === "logos" ||
      search["studio"] === "signatories"
        ? search["studio"]
        : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Super Admin Control Center · Onnesha Arena" },
      {
        name: "description",
        content:
          "Admin panel for courses, instructors, quizzes, final exams, regions, and settings.",
      },
    ],
  }),
  component: SuperAdminPage,
});

type AdminTab =
  | "courses"
  | "practical"
  | "lms"
  | "instructors"
  | "roster"
  | "certificates"
  | "ai_pool"
  | "settings"
  | "sales_billing";

const ADMIN_DESK_VIEWS = ["live", "grade", "sheet", "setup", "certs"] as const;

function SuperAdminPage() {
  const { lang } = useLanguage();
  const { user, isAuthenticated, isLoading: authLoading, login } = useAuth();
  const navigate = useNavigate({ from: "/admin" });
  const search = Route.useSearch();

  // Admin Gate Login State
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // Active Live Rooms Monitor
  const [activeRooms, setActiveRooms] = useState<ActiveRoomRow[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);

  // Core Database State
  const [activeTab, setActiveTab] = useState<AdminTab>(
    (search.tab as AdminTab | undefined) || "courses",
  );
  const [courses, setCourses] = useState<Course[]>([]);
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [regions, setRegions] = useState<Region[]>([]);
  const [roster, setRoster] = useState<RosterStudent[]>([]);
  const [examSessions, setExamSessions] = useState<ExamSessionRecord[]>([]);
  const [examResults, setExamResults] = useState<ExamResultRecord[]>([]);
  const [certificates, setCertificates] = useState<CertificateData[]>([]);
  const [salesLeads, setSalesLeads] = useState<DbSalesLead[]>([]);
  const [transactions, setTransactions] = useState<DbTransaction[]>([]);
  const [branding, setBranding] = useState<BrandingSettings>(() => db.getBranding());
  const [statusToast, setStatusToast] = useState<string | null>(null);

  // Course Creation / Edit Form State
  const [editingCourseId, setEditingCourseId] = useState<string | null>(null);
  const [courseCode, setCourseCode] = useState("");
  const [courseTitleEn, setCourseTitleEn] = useState("");
  const [courseTitleBn, setCourseTitleBn] = useState("");
  const [courseDescEn, setCourseDescEn] = useState("");
  const [courseCategory, setCourseCategory] = useState("Civil Service & Training");
  const [courseIcon, setCourseIcon] = useState("🎯");
  const [courseIsPrivate, setCourseIsPrivate] = useState<boolean>(true);
  const [coursePassThreshold, setCoursePassThreshold] = useState<string>("");
  const [selectedCourseInstructors, setSelectedCourseInstructors] = useState<string[]>([
    "usr-instructor-1",
  ]);

  // Issued Certificates & Pass Policy State
  const [globalPassThresholdInput, setGlobalPassThresholdInput] = useState<number>(() =>
    resolvePassThresholdPct({
      brandingDefaultThreshold: db.getBranding().defaultPassThresholdPct,
    }),
  );
  const [globalPassThresholdDraft, setGlobalPassThresholdDraft] = useState<string>(() =>
    String(
      resolvePassThresholdPct({
        brandingDefaultThreshold: db.getBranding().defaultPassThresholdPct,
      }),
    ),
  );
  const [revokedCertificates, setRevokedCertificates] = useState<string[]>(() =>
    db.getRevokedCertificates(),
  );
  const [certSearch, setCertSearch] = useState("");
  const [certRegionFilter, setCertRegionFilter] = useState("all");
  const [certQuizFilter, setCertQuizFilter] = useState("all");
  const [certKindFilter, setCertKindFilter] = useState<"all" | "course_completion" | "quiz_session">(
    "all",
  );
  const [previewCert, setPreviewCert] = useState<CertificateData | null>(null);
  const [downloadingCertNo, setDownloadingCertNo] = useState<string | null>(null);
  const [emailingCertNo, setEmailingCertNo] = useState<string | null>(null);
  const [confirmRevokeCertNo, setConfirmRevokeCertNo] = useState<string | null>(null);
  const [confirmPurgeUnder50, setConfirmPurgeUnder50] = useState(false);
  const [isPurgingUnder50, setIsPurgingUnder50] = useState(false);

  // Quick Sequential Quiz Under Course Modal State
  const [addingQuizForCourse, setAddingQuizForCourse] = useState<Course | null>(null);
  const [newQuizNumber, setNewQuizNumber] = useState<number>(1);
  const [newQuizTitleEn, setNewQuizTitleEn] = useState("");
  const [newQuizTitleBn, setNewQuizTitleBn] = useState("");
  const [newQuizInstructorId, setNewQuizInstructorId] = useState("usr-instructor-1");

  // Instructor / User Creation Form State
  const [newUserName, setNewUserName] = useState("");
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserPassword, setNewUserPassword] = useState("instructor123");
  const [newUserRole, setNewUserRole] = useState<"instructor" | "admin">("instructor");
  const [newUserDesignation, setNewUserDesignation] = useState("Course Instructor");
  const [newUserInstitution, setNewUserInstitution] = useState("Onnesha Academic Wing");
  const [newUserPhone, setNewUserPhone] = useState("");
  const [newUserCourses, setNewUserCourses] = useState<string[]>(["course-sanjibon-ai-dm"]);

  // Edit Existing Instructor / Reset Password Modal State
  const [editingUser, setEditingUser] = useState<ManagedUser | null>(null);
  const [editUserName, setEditUserName] = useState("");
  const [editUserDesignation, setEditUserDesignation] = useState("");
  const [editUserInstitution, setEditUserInstitution] = useState("");
  const [editUserPhone, setEditUserPhone] = useState("");
  const [editUserRole, setEditUserRole] = useState<"instructor" | "admin">("instructor");
  const [editUserPassword, setEditUserPassword] = useState("");
  const [editUserCourses, setEditUserCourses] = useState<string[]>([]);
  const [resettingAllStaffPasswords, setResettingAllStaffPasswords] = useState(false);

  // Region & Candidate Form State
  const [newRegCode, setNewRegCode] = useState("");
  const [newRegNameEn, setNewRegNameEn] = useState("");
  const [newRegNameBn, setNewRegNameBn] = useState("");
  const [newRegCenter, setNewRegCenter] = useState("");

  const [stdRoll, setStdRoll] = useState("");
  const [stdName, setStdName] = useState("");
  const [stdPhone, setStdPhone] = useState("");
  const [stdEmail, setStdEmail] = useState("");
  const [stdUsername, setStdUsername] = useState("");
  const [stdPassword, setStdPassword] = useState("");
  const [stdEmailOnEnroll, setStdEmailOnEnroll] = useState(false);
  const [enrollingStudent, setEnrollingStudent] = useState(false);
  const [stdRegionId, setStdRegionId] = useState("reg-gazipur");
  const [stdBatch, setStdBatch] = useState("Sanjibon AI-DM Batch 04");
  const [rosterRegionFilter, setRosterRegionFilter] = useState("all");
  const [rosterSearch, setRosterSearch] = useState("");

  // Student Portal Credentials Dispatch & Edit Modal State
  const [emailingStudentId, setEmailingStudentId] = useState<string | null>(null);
  const [bulkOnlyUnsent, setBulkOnlyUnsent] = useState(true);
  const [bulkBatchLimit, setBulkBatchLimit] = useState<number>(50);
  const [bulkSendingCreds, setBulkSendingCreds] = useState(false);
  const [bulkCredReport, setBulkCredReport] = useState<{
    sentCount: number;
    failedCount: number;
    remainingEligible: number;
    failed: Array<{ rollNumber: string; name: string; email: string; reason: string }>;
  } | null>(null);
  const [editingStudent, setEditingStudent] = useState<RosterStudent | null>(null);
  const [editStdName, setEditStdName] = useState("");
  const [editStdRoll, setEditStdRoll] = useState("");
  const [editStdEmail, setEditStdEmail] = useState("");
  const [editStdPhone, setEditStdPhone] = useState("");
  const [editStdUsername, setEditStdUsername] = useState("");
  const [editStdRegionId, setEditStdRegionId] = useState("reg-gazipur");
  const [editStdPassword, setEditStdPassword] = useState("");
  const [editStdForceChange, setEditStdForceChange] = useState(true);
  const [editStdError, setEditStdError] = useState<string | null>(null);
  const [editStdSavedMsg, setEditStdSavedMsg] = useState<string | null>(null);
  const [savingStudentCreds, setSavingStudentCreds] = useState(false);
  const [lastIssuedCreds, setLastIssuedCreds] = useState<{
    rollNumber: string;
    name: string;
    email?: string | undefined;
    username?: string | undefined;
    password: string;
    emailed?: boolean | undefined;
    provider?: string | undefined;
  } | null>(null);
  const [copiedCredPassword, setCopiedCredPassword] = useState(false);

  const showNotice = (msg: string) => {
    setStatusToast(msg);
    setTimeout(() => setStatusToast(null), 3500);
  };

  const refreshAll = () => {
    setCourses(db.getCourses());
    setUsers(db.getUsers());
    setQuizzes(db.getQuizzes());
    setRegions(db.getRegions());
    setRoster(db.getRoster());
    setExamSessions(db.getExamSessions());
    setExamResults(db.getAllExamResults());
    setCertificates(db.getCertificates());
    setRevokedCertificates(db.getRevokedCertificates());
    setSalesLeads(db.getSalesLeads());
    setTransactions(db.getTransactions());
    const nextBranding = db.getBranding();
    setBranding(nextBranding);
    const nextThreshold = resolvePassThresholdPct({
      brandingDefaultThreshold: nextBranding.defaultPassThresholdPct,
    });
    setGlobalPassThresholdInput(nextThreshold);
    setGlobalPassThresholdDraft(String(nextThreshold));
  };

  const refreshActiveRooms = async () => {
    setLoadingRooms(true);
    try {
      const res = await serverGetActiveRooms();
      if (res.success && Array.isArray(res.rooms)) {
        setActiveRooms(res.rooms);
      }
    } catch {
      // ignore transient network errors
    } finally {
      setLoadingRooms(false);
    }
  };

  const goAdmin = (patch: {
    tab?: AdminTab;
    courseId?: string | undefined;
    desk?: FinalExamDeskView | undefined;
    sub?: string | null | undefined;
    cert?: "quiz" | "course" | undefined;
    studio?: "theme" | "logos" | "signatories" | undefined;
  }) => {
    if (patch.tab) setActiveTab(patch.tab);
    void navigate({
      search: (prev) => {
        const next: AdminSearch = { ...prev };
        if (patch.tab !== undefined) next.tab = patch.tab;
        if (patch.courseId !== undefined) next.courseId = patch.courseId || undefined;
        if (patch.desk !== undefined) next.desk = patch.desk;
        if (patch.sub !== undefined) next.sub = patch.sub || undefined;
        if (patch.cert !== undefined) next.cert = patch.cert;
        if (patch.studio !== undefined) next.studio = patch.studio;
        if (patch.tab && patch.tab !== "practical") {
          next.desk = undefined;
          next.sub = undefined;
        }
        if (patch.tab && patch.tab !== "settings") {
          next.cert = undefined;
          next.studio = undefined;
        }
        return next;
      },
      replace: false,
    });
  };

  useEffect(() => {
    if (search.tab && search.tab !== activeTab) {
      setActiveTab(search.tab as AdminTab);
    }
  }, [search.tab]);

  useEffect(() => {
    refreshAll();
    refreshActiveRooms();
    db.syncFromServerStore().then(refreshAll);
    const unsub = db.subscribe(refreshAll);
    return () => unsub();
  }, []);

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setIsLoggingIn(true);
    const res = await login(loginEmail, loginPassword);
    setIsLoggingIn(false);
    if (!res.success) {
      setLoginError(res.error || "Invalid credentials");
    }
  };

  // Save or Update Course with Multi-Instructor Assignments
  const handleSaveCourse = (e: React.FormEvent) => {
    e.preventDefault();
    if (!courseTitleEn.trim() || !courseCode.trim()) return;

    const instructorObjs = users.filter((u) => selectedCourseInstructors.includes(u.id));
    const id =
      editingCourseId ||
      `course-${courseCode
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "-")}-${Date.now().toString(36).slice(-4)}`;

    const parsedThreshold =
      coursePassThreshold.trim() !== "" && !Number.isNaN(Number(coursePassThreshold))
        ? clampPassThresholdPct(Number(coursePassThreshold))
        : undefined;

    const courseObj: Course = {
      id,
      code: courseCode.trim().toUpperCase(),
      titleEn: courseTitleEn.trim(),
      titleBn: (courseTitleBn || courseTitleEn).trim(),
      descriptionEn:
        courseDescEn.trim() || "Multi-quiz structured course managed under Onnesha Super Admin.",
      descriptionBn: courseDescEn.trim() || "অন্বেষা সুপার অ্যাডমিন পরিচালিত ধারাবাহিক কুইজ কোর্স।",
      categoryEn: courseCategory,
      categoryBn: courseCategory,
      icon: courseIcon || "🎯",
      color: "from-emerald-500/20 to-teal-500/20",
      instructorIds: selectedCourseInstructors,
      instructorNames: instructorObjs.map((i) => i.name),
      isPrivate: courseIsPrivate,
      passThresholdPct: parsedThreshold,
      status: "active",
      createdAt: new Date().toISOString(),
    };

    db.saveCourse(courseObj);

    setEditingCourseId(null);
    setCourseCode("");
    setCourseTitleEn("");
    setCourseTitleBn("");
    setCourseDescEn("");
    setCourseIsPrivate(true);
    setCoursePassThreshold("");
    refreshAll();
    showNotice(
      `Saved course "${courseObj.code} — ${courseObj.titleEn}" (${courseObj.isPrivate ? "Private · Live Exam Only" : "Public Self-Practice"}${typeof parsedThreshold === "number" ? ` · Pass ≥ ${parsedThreshold}%` : ""}) with ${instructorObjs.length} instructor(s).`,
    );
  };

  const handleEditCourse = (c: Course) => {
    setEditingCourseId(c.id);
    setCourseCode(c.code);
    setCourseTitleEn(c.titleEn);
    setCourseTitleBn(c.titleBn);
    setCourseDescEn(c.descriptionEn);
    setCourseCategory(c.categoryEn || "BCS / Job");
    setCourseIcon(c.icon || "🎯");
    setCourseIsPrivate(isCoursePrivate(c));
    setCoursePassThreshold(
      typeof c.passThresholdPct === "number" ? String(c.passThresholdPct) : "",
    );
    setSelectedCourseInstructors(c.instructorIds || []);
  };

  const handleSaveGlobalPassThreshold = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(globalPassThresholdDraft, 10);
    const clamped = clampPassThresholdPct(Number.isNaN(parsed) ? globalPassThresholdInput : parsed);
    const updatedBranding: BrandingSettings = {
      ...branding,
      defaultPassThresholdPct: clamped,
    };
    db.saveBranding(updatedBranding);
    refreshAll();
    showNotice(`Updated Global Minimum Passing Threshold to ${clamped}%.`);
  };

  const handleUpdateCourseThreshold = (course: Course, rawVal: string) => {
    const trimmed = rawVal.trim();
    const nextThreshold =
      trimmed !== "" && !Number.isNaN(Number(trimmed))
        ? clampPassThresholdPct(Number(trimmed))
        : undefined;
    db.saveCourse({ ...course, passThresholdPct: nextThreshold });
    refreshAll();
    showNotice(
      typeof nextThreshold === "number"
        ? `Set passing threshold for "${course.code}" to ${nextThreshold}%.`
        : `"${course.code}" now inherits global passing threshold.`,
    );
  };

  const handleEmailCourseCertificate = async (cert: CertificateData) => {
    if (emailingCertNo) return;
    setEmailingCertNo(cert.certificateNumber);
    try {
      const res = await serverSendCourseCertificateEmail({
        data: { certificateNumber: cert.certificateNumber },
      });
      showNotice(
        res.success
          ? `Certificate email sent to ${res.to} (${res.provider})`
          : res.error || "Could not send certificate email.",
      );
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Certificate email failed.");
    } finally {
      setEmailingCertNo(null);
    }
  };

  const handleDownloadAdminCertPdf = async (cert: CertificateData) => {
    if (downloadingCertNo) return;
    setDownloadingCertNo(cert.certificateNumber);
    try {
      await downloadCertificatePdf(cert, branding);
    } finally {
      setDownloadingCertNo(null);
    }
  };

  const handleExportCertificatesCsv = (rows: CertificateData[]) => {
    const headers = [
      "Certificate Number",
      "Kind",
      "Course Code",
      "Student Name",
      "Roll Number",
      "Assessment",
      "Region",
      "Score",
      "Accuracy / Combined %",
      "Quiz %",
      "Practical %",
      "Rank",
      "Total Participants",
      "Issue Date",
      "Verified",
    ];
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csvLines = [
      headers.map(esc).join(","),
      ...rows.map((c) => {
        const kind = c.kind || (c.courseId ? "course_completion" : "quiz_session");
        const isCourse = kind === "course_completion";
        return [
          c.certificateNumber,
          kind,
          c.courseCode || "",
          c.studentName,
          c.studentRoll,
          c.quizTitle,
          c.regionName || "Dhaka Range",
          isCourse ? c.combinedScorePct ?? c.score ?? "" : c.marksObtained ?? c.score,
          isCourse
            ? c.combinedScorePct ?? c.accuracyPercent ?? c.scorePct ?? 0
            : c.accuracyPercent ?? c.scorePct ?? 0,
          c.quizAccuracyPct ?? "",
          c.practicalScorePct ?? "",
          isCourse ? "" : c.rank,
          isCourse ? "" : c.totalParticipants,
          c.issueDate,
          c.verified ? "VERIFIED" : "UNVERIFIED",
        ]
          .map(esc)
          .join(",");
      }),
    ];
    const blob = new Blob([`\uFEFF${csvLines.join("\n")}`], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `onnesha-issued-certificates-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice(`Exported ${rows.length} issued certificate(s) to CSV.`);
  };

  const handleToggleCoursePrivacy = (c: Course) => {
    const nextPrivate = !isCoursePrivate(c);
    db.saveCourse({ ...c, isPrivate: nextPrivate });
    refreshAll();
    showNotice(
      `"${c.code} — ${c.titleEn}" is now ${
        nextPrivate ? "PRIVATE (Live Exam Only)" : "PUBLIC (Self-Practice Enabled)"
      }.`,
    );
  };

  // Create Sequential Quiz (Quiz 1, Quiz 2, Quiz 3...) under a Course
  const openAddSequentialQuiz = (course: Course) => {
    const courseQuizzes = quizzes.filter((q) => q.courseId === course.id);
    const nextNum = courseQuizzes.reduce((max, q) => Math.max(max, q.quizNumber || 0), 0) + 1;
    setAddingQuizForCourse(course);
    setNewQuizNumber(nextNum);
    setNewQuizTitleEn(`Quiz ${nextNum} — ${course.titleEn}`);
    setNewQuizTitleBn(`কুইজ ${nextNum} — ${course.titleBn}`);
    const fallbackInstructor =
      course.instructorIds[0] ||
      users.find((u) => u.role === "instructor")?.id ||
      users[0]?.id ||
      "";
    setNewQuizInstructorId(fallbackInstructor);
  };

  const handleCreateSequentialQuiz = (e: React.FormEvent) => {
    e.preventDefault();
    if (!addingQuizForCourse || !newQuizTitleEn.trim()) return;

    const assignedInst = users.find((u) => u.id === newQuizInstructorId);
    const id = `quiz-${addingQuizForCourse.code.toLowerCase()}-q${newQuizNumber}-${Date.now().toString(36).slice(-4)}`;
    const newQuiz: Quiz = {
      id,
      slug: id,
      courseId: addingQuizForCourse.id,
      courseTitle: addingQuizForCourse.titleEn,
      quizNumber: newQuizNumber,
      instructorId: assignedInst?.id || user?.id || "",
      instructorName: assignedInst?.name || user?.name || "Course Instructor",
      titleEn: newQuizTitleEn.trim(),
      titleBn: (newQuizTitleBn || newQuizTitleEn).trim(),
      descriptionEn: `Sequential Assessment Quiz #${newQuizNumber} under ${addingQuizForCourse.titleEn}`,
      descriptionBn: `${addingQuizForCourse.titleBn} এর অধীনে ধারাবাহিক কুইজ #${newQuizNumber}`,
      categoryEn: addingQuizForCourse.categoryEn || "BCS / Job",
      categoryBn: addingQuizForCourse.categoryBn || "বিসিএস / চাকরি",
      icon: addingQuizForCourse.icon || "🎯",
      createdAt: new Date().toISOString(),
      questions: [
        {
          id: `q-${Date.now()}-1`,
          textEn: `Sample Question 1 for ${newQuizTitleEn}`,
          textBn: `${newQuizTitleBn || newQuizTitleEn} - প্রশ্ন ১`,
          type: "single_mcq",
          timeLimitSec: 20,
          points: 1000,
          negativeMarks: 0.25,
          options: [
            { id: "o1", textEn: "Option A (Correct)", textBn: "অপশন ক (সঠিক)", isCorrect: true },
            { id: "o2", textEn: "Option B", textBn: "অপশন খ" },
            { id: "o3", textEn: "Option C", textBn: "অপশন গ" },
            { id: "o4", textEn: "Option D", textBn: "অপশন ঘ" },
          ],
          correctOptionIds: ["o1"],
        },
      ],
    };

    db.saveCustomQuiz(newQuiz);
    setAddingQuizForCourse(null);
    refreshAll();
    showNotice(
      `Created Quiz #${newQuizNumber} under ${addingQuizForCourse.titleEn}. Instructors can now add questions in Instructor Studio.`,
    );
  };

  // Add New Instructor / Admin Account
  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUserName.trim() || !newUserEmail.trim() || !newUserPassword.trim()) return;

    const cleanEmail = newUserEmail.trim().toLowerCase();
    const id = `usr-${Date.now().toString(36)}`;
    const newUser: ManagedUser = {
      id,
      name: newUserName.trim(),
      email: cleanEmail,
      passwordHash: newUserPassword.trim(),
      role: newUserRole,
      institution: newUserInstitution.trim() || "Onnesha Assessment Wing",
      designation: newUserDesignation.trim() || "Faculty Instructor",
      phone: newUserPhone.trim(),
      plan: "institution_max",
      assignedCourseIds: newUserCourses,
      status: "active",
      createdAt: new Date().toISOString(),
    };

    const res = await db.saveUserAsync(newUser);
    if (!res.success) {
      showNotice(res.error || "Failed to save new account on server.");
      return;
    }

    // Also add this instructor to their assigned courses
    courses.forEach((c) => {
      if (newUserCourses.includes(c.id) && !c.instructorIds.includes(id)) {
        const updatedCourse: Course = {
          ...c,
          instructorIds: [...c.instructorIds, id],
          instructorNames: [...c.instructorNames, newUser.name],
        };
        db.saveCourse(updatedCourse);
      }
    });

    setNewUserName("");
    setNewUserEmail("");
    setNewUserPhone("");
    refreshAll();
    showNotice(
      `Added ${newUser.role.toUpperCase()} account: ${newUser.email} (Password saved & flushed to server)`,
    );
  };

  const handleToggleUserStatus = (u: ManagedUser) => {
    if (u.email === "admin@onnesha.app") return;
    const nextStatus = u.status === "active" ? "suspended" : "active";
    db.saveUser({ ...u, status: nextStatus });
    refreshAll();
    showNotice(`Updated ${u.name} status to ${nextStatus.toUpperCase()}.`);
  };

  const openEditUser = (u: ManagedUser) => {
    setEditingUser(u);
    setEditUserName(u.name);
    setEditUserDesignation(u.designation || "Course Instructor");
    setEditUserInstitution(u.institution || u.institutionName || "Onnesha Academic Wing");
    setEditUserPhone(u.phone || "");
    setEditUserRole(u.role === "admin" ? "admin" : "instructor");
    setEditUserPassword("");
    const currentCourseIds = new Set<string>(u.assignedCourseIds || []);
    courses.forEach((c) => {
      if ((c.instructorIds || []).includes(u.id)) currentCourseIds.add(c.id);
    });
    setEditUserCourses(Array.from(currentCourseIds));
  };

  const handleSaveEditedUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser || !editUserName.trim()) return;

    const { passwordHash: _oldPass, ...baseUser } = editingUser;
    const newPasswordText = editUserPassword.trim();
    const updatedUser: ManagedUser = {
      ...baseUser,
      passwordHash: newPasswordText ? newPasswordText : "",
      name: editUserName.trim(),
      designation: editUserDesignation.trim() || "Course Instructor",
      institution: editUserInstitution.trim() || "Onnesha Academic Wing",
      institutionName: editUserInstitution.trim() || "Onnesha Academic Wing",
      phone: editUserPhone.trim(),
      role: editingUser.email === "admin@onnesha.app" ? "admin" : editUserRole,
      assignedCourseIds: editUserCourses,
    };

    const res = await db.saveUserAsync(updatedUser);
    if (!res.success) {
      showNotice(res.error || "Failed to persist user changes to server.");
      return;
    }

    courses.forEach((c) => {
      const shouldHave = editUserCourses.includes(c.id);
      const hasNow = (c.instructorIds || []).includes(updatedUser.id);
      if (shouldHave && !hasNow) {
        db.saveCourse({
          ...c,
          instructorIds: [...(c.instructorIds || []), updatedUser.id],
          instructorNames: [...(c.instructorNames || []), updatedUser.name],
        });
      } else if (!shouldHave && hasNow) {
        const nextIds = (c.instructorIds || []).filter((id) => id !== updatedUser.id);
        const nextNames = nextIds
          .map((id) =>
            id === updatedUser.id ? updatedUser.name : users.find((x) => x.id === id)?.name || "",
          )
          .filter(Boolean);
        db.saveCourse({
          ...c,
          instructorIds: nextIds,
          instructorNames: nextNames,
        });
      } else if (shouldHave && hasNow && updatedUser.name !== editingUser.name) {
        const nextNames = (c.instructorIds || [])
          .map((id) =>
            id === updatedUser.id ? updatedUser.name : users.find((x) => x.id === id)?.name || "",
          )
          .filter(Boolean);
        db.saveCourse({ ...c, instructorNames: nextNames });
      }
    });

    setEditingUser(null);
    setEditUserPassword("");
    refreshAll();
    showNotice(
      `Updated "${updatedUser.name}" (${editUserCourses.length} course(s)${
        newPasswordText ? ", password saved & persisted to server" : ""
      }).`,
    );
  };

  const handleResetAllStaffPasswords = async () => {
    const ok = window.confirm(
      "Reset ALL admin passwords to admin123 and ALL instructor passwords to instructor123?\n\nType RESET in the next prompt to confirm.",
    );
    if (!ok) return;
    const confirm = window.prompt('Type RESET to confirm bulk staff password reset:');
    if ((confirm || "").trim().toUpperCase() !== "RESET") {
      showNotice("Bulk password reset cancelled.");
      return;
    }
    setResettingAllStaffPasswords(true);
    try {
      const res = await serverResetAllStaffPasswords({ data: { confirm: "RESET" } });
      if (!res.success) {
        showNotice(res.error || "Password reset failed.");
        return;
      }
      refreshAll();
      showNotice(
        `Reset ${res.adminCount} admin(s) → ${res.adminPassword} · ${res.instructorCount} instructor(s) → ${res.instructorPassword}`,
      );
    } finally {
      setResettingAllStaffPasswords(false);
    }
  };

  const handleAddRegion = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRegCode.trim() || !newRegNameEn.trim()) return;
    db.addRegion({
      code: newRegCode,
      nameEn: newRegNameEn,
      nameBn: newRegNameBn || newRegNameEn,
      centerName: newRegCenter,
    });
    setNewRegCode("");
    setNewRegNameEn("");
    setNewRegNameBn("");
    setNewRegCenter("");
    refreshAll();
    showNotice("Added new Regional Command Center.");
  };

  const handleAddStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stdRoll.trim() || !stdName.trim() || enrollingStudent) return;
    const email = stdEmail.trim().toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showNotice("Enter a valid student email address.");
      return;
    }
    const cleanPass = stdPassword.trim();
    if (cleanPass && cleanPass.length < 6) {
      showNotice("Initial portal password must be at least 6 characters (or leave blank to auto-generate).");
      return;
    }
    if (stdEmailOnEnroll && !email) {
      showNotice("Add an email address to send login credentials on enrollment.");
      return;
    }
    setEnrollingStudent(true);
    try {
      const reg = regions.find((r) => r.id === stdRegionId);
      const created = db.addStudentToRoster(
        {
          rollNumber: stdRoll.trim(),
          name: stdName.trim(),
          phone: stdPhone.trim(),
          email: email || undefined,
          username: stdUsername.trim() || undefined,
          passwordHash: cleanPass || undefined,
          mustChangePassword: cleanPass ? true : undefined,
          regionId: stdRegionId,
          regionName: reg?.nameEn || regions[0]?.nameEn || "",
          batch: stdBatch.trim(),
        },
        true,
      );

      await serverAdminMutateStore({
        data: {
          action: "add_student",
          student: {
            ...created,
            ...(cleanPass ? { passwordHash: cleanPass, mustChangePassword: true } : {}),
          },
        },
      });

      let mailNote = "";
      if (stdEmailOnEnroll && email) {
        const mailRes = await serverAdminSetStudentCredentials({
          data: {
            studentId: created.id,
            email,
            username: stdUsername.trim() || undefined,
            password: cleanPass || undefined,
            generatePassword: !cleanPass,
            sendEmail: true,
            forceChange: true,
          },
        });
        if (mailRes.success && mailRes.email?.emailed) {
          mailNote = ` · Credentials emailed to ${mailRes.email.to} (${mailRes.email.provider})`;
        } else if (!mailRes.success) {
          mailNote = ` · Enrolled, but email failed: ${mailRes.error}`;
        }
      }

      await db.syncFromServerStore();
      setStdRoll("");
      setStdName("");
      setStdPhone("");
      setStdEmail("");
      setStdUsername("");
      setStdPassword("");
      setStdEmailOnEnroll(false);
      refreshAll();
      showNotice(
        `Enrolled ${created.name} (${created.rollNumber}) into ${reg?.nameEn || "Roster"}${mailNote}`,
      );
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Failed to enroll candidate.");
    } finally {
      setEnrollingStudent(false);
    }
  };

  const openEditStudentModal = (student: RosterStudent) => {
    setEditingStudent(student);
    setEditStdName(student.name);
    setEditStdRoll(student.rollNumber);
    setEditStdEmail(student.email || "");
    setEditStdPhone(student.phone || student.guardianPhone || "");
    setEditStdUsername(student.username || "");
    setEditStdRegionId(student.regionId || regions[0]?.id || "");
    setEditStdPassword("");
    setEditStdForceChange(true);
    setEditStdError(null);
    setEditStdSavedMsg(null);
    setLastIssuedCreds(null);
    setCopiedCredPassword(false);
  };

  const handleSaveStudentCredentials = async (opts: {
    generatePassword?: boolean;
    sendEmail?: boolean;
  }) => {
    if (!editingStudent || savingStudentCreds) return;
    setSavingStudentCreds(true);
    setEditStdError(null);
    setEditStdSavedMsg(null);
    setCopiedCredPassword(false);
    try {
      const res = await serverAdminSetStudentCredentials({
        data: {
          studentId: editingStudent.id,
          name: editStdName.trim(),
          rollNumber: editStdRoll.trim(),
          email: editStdEmail.trim(),
          phone: editStdPhone.trim(),
          username: editStdUsername.trim(),
          regionId: editStdRegionId,
          password: editStdPassword.trim() || undefined,
          generatePassword: opts.generatePassword,
          sendEmail: opts.sendEmail,
          forceChange: editStdForceChange,
        },
      });
      await db.syncFromServerStore();
      refreshAll();
      if (!res.success) {
        const errMsg = res.error || "Could not update student profile.";
        setEditStdError(errMsg);
        showNotice(errMsg);
        if ("generatedPassword" in res && res.generatedPassword && "student" in res && res.student) {
          setLastIssuedCreds({
            rollNumber: res.student.rollNumber,
            name: res.student.name,
            email: res.student.email,
            username: res.student.username,
            password: res.generatedPassword,
            emailed: false,
          });
        }
        return;
      }
      setEditingStudent(res.student);
      setEditStdPassword("");
      if (res.generatedPassword) {
        setLastIssuedCreds({
          rollNumber: res.student.rollNumber,
          name: res.student.name,
          email: res.student.email,
          username: res.student.username,
          password: res.generatedPassword,
          emailed: Boolean(res.email?.emailed),
          provider: res.email?.provider,
        });
      }
      const successText = res.email?.emailed
        ? `Portal credentials emailed to ${res.email.to} via ${res.email.provider}.`
        : res.generatedPassword
          ? `Saved new portal password for ${res.student.rollNumber}. Copy it below to share.`
          : `Saved changes for ${res.student.name} (${res.student.rollNumber}).`;
      setEditStdSavedMsg(successText);
      showNotice(successText);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Failed to save student credentials.");
    } finally {
      setSavingStudentCreds(false);
    }
  };

  const handleQuickMailStudentCredentials = async (student: RosterStudent) => {
    if (emailingStudentId) return;
    if (!student.email || !student.email.includes("@")) {
      openEditStudentModal(student);
      showNotice(`Add an email address for ${student.name} (${student.rollNumber}) first.`);
      return;
    }
    const ok = window.confirm(
      `Generate a fresh temporary password and email portal login credentials to ${student.name} (${student.email})?`,
    );
    if (!ok) return;
    setEmailingStudentId(student.id);
    try {
      const res = await serverAdminSetStudentCredentials({
        data: {
          studentId: student.id,
          generatePassword: true,
          sendEmail: true,
          forceChange: true,
        },
      });
      await db.syncFromServerStore();
      refreshAll();
      if (res.success && res.email?.emailed) {
        showNotice(`Credentials mailed to ${res.email.to} (${res.email.provider}).`);
      } else if (!res.success) {
        showNotice(res.error || "Could not send credentials email.");
      }
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Failed to mail credentials.");
    } finally {
      setEmailingStudentId(null);
    }
  };

  const handleBulkMailCredentials = async () => {
    if (bulkSendingCreds) return;
    const scopeLabel =
      rosterRegionFilter === "all"
        ? "All Regions"
        : regions.find((r) => r.id === rosterRegionFilter)?.nameEn || rosterRegionFilter;
    const limitLabel = bulkBatchLimit > 0 ? `up to ${bulkBatchLimit}` : "all matching";
    const ok = window.confirm(
      `Email portal login credentials (${bulkOnlyUnsent ? "unsent only" : "re-issuing fresh temporary passwords to all"}) for ${limitLabel} trainees in "${scopeLabel}"?\n\nEach recipient receives a branded credentials card with their Roll ID, email, and a clean temporary password.`,
    );
    if (!ok) return;
    setBulkSendingCreds(true);
    setBulkCredReport(null);
    try {
      const res = await serverAdminBulkSendStudentCredentials({
        data: {
          regionId: rosterRegionFilter,
          onlyUnsent: bulkOnlyUnsent,
          limit: bulkBatchLimit > 0 ? bulkBatchLimit : undefined,
        },
      });
      await db.syncFromServerStore();
      refreshAll();
      if (!res.success) {
        showNotice(res.error || "Bulk credential dispatch failed.");
        return;
      }
      setBulkCredReport({
        sentCount: res.sentCount,
        failedCount: res.failedCount,
        remainingEligible: res.remainingEligible,
        failed: res.failed,
      });
      showNotice(
        `Credential wave complete: ${res.sentCount} sent, ${res.failedCount} failed, ${res.remainingEligible} remaining.`,
      );
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Bulk credential dispatch failed.");
    } finally {
      setBulkSendingCreds(false);
    }
  };

  const handleSaveBrandingAndSecurity = (e: React.FormEvent) => {
    e.preventDefault();
    db.saveBranding(branding);
    showNotice("Saved Global Anti-Cheat Policy & Co-Branding settings to Server Database.");
  };

  const handleExportDatabase = () => {
    const json = db.exportFullBackup();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `onnesha-db-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice("Downloaded full JSON database backup.");
  };

  const handleImportDatabase = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const content = ev.target?.result as string;
      if (content) {
        const ok = await db.importFullBackup(content);
        if (ok) {
          refreshAll();
          showNotice("Restored full database backup to Server & SQLite!");
        } else {
          showNotice("Failed to parse backup JSON file.");
        }
      }
    };
    reader.readAsText(file);
  };

  const handleHostQuizNow = (quiz: Quiz) => {
    navigate({
      to: "/host/$quizId",
      params: { quizId: quiz.slug || quiz.id },
    });
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-background text-foreground bg-grid flex flex-col">
        <Navbar />
        <main className="flex-1 flex items-center justify-center px-4 py-12">
          <div className="flex items-center gap-3 font-display text-base font-bold text-foreground">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
            <span>Verifying administrator credentials...</span>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  // If user is not logged in as Super Admin, show the Dedicated Super Admin Security Gate
  if (!isAuthenticated || user?.role !== "admin") {
    return (
      <div className="min-h-screen bg-background text-foreground bg-grid flex flex-col">
        <Navbar />
        <main className="flex-1 flex items-center justify-center px-4 py-12">
          <div className="w-full max-w-md rounded-3xl border-2 border-amber-500/40 bg-card p-6 sm:p-8 shadow-2xl space-y-5">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-500 border border-amber-500/30">
                <Shield className="h-6 w-6" />
              </div>
              <div>
                <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  Restricted Console
                </span>
                <h1 className="font-display text-xl font-black text-foreground">
                  Super Admin Control Center
                </h1>
              </div>
            </div>

            <p className="text-xs text-muted-foreground leading-relaxed">
              This portal (<code className="font-mono text-foreground">/admin</code>) is strictly
              separated from the Instructor Studio (
              <code className="font-mono text-foreground">/dashboard</code>). Sign in with Super
              Admin credentials to manage courses, multi-instructor assignments, regions, and
              anti-cheat locks.
            </p>

            {loginError && (
              <div className="flex items-center gap-2 rounded-2xl border border-destructive/40 bg-destructive/10 p-3 text-xs font-bold text-destructive">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{loginError}</span>
              </div>
            )}

            <form onSubmit={handleAdminLogin} className="space-y-3.5">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-1">
                  Super Admin Email
                </label>
                <input
                  type="email"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  className="staff-input text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-1">
                  Super Admin Password
                </label>
                <input
                  type="password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  className="staff-input text-xs"
                />
              </div>

              {import.meta.env.DEV && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] font-mono">
                  <div>
                    <div className="font-bold text-amber-600 dark:text-amber-400">
                      Demo Admin Access:
                    </div>
                    <div className="text-foreground">admin@onnesha.app · admin123</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setLoginEmail("admin@onnesha.app");
                      setLoginPassword("admin123");
                    }}
                    className="shrink-0 rounded-lg border border-amber-500/40 bg-background px-2.5 py-1 text-[10px] font-bold text-amber-600 dark:text-amber-300 hover:bg-amber-500/20"
                  >
                    Auto-Fill
                  </button>
                </div>
              )}

              <button
                type="submit"
                disabled={isLoggingIn}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-amber-500 py-3 text-xs font-black text-black shadow-lg hover:bg-amber-400 transition"
              >
                <ShieldCheck className="h-4 w-4" />
                <span>
                  {isLoggingIn ? "Authenticating..." : "Unlock Super Admin Console (/admin)"}
                </span>
              </button>
            </form>

            <div className="pt-3 border-t border-border/60 flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Are you a Course Instructor?</span>
              <Link to="/dashboard" className="font-bold text-primary hover:underline">
                Go to Instructor Studio →
              </Link>
            </div>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  const filteredRoster = roster.filter((s) => {
    const regionOk = rosterRegionFilter === "all" || s.regionId === rosterRegionFilter;
    const q = rosterSearch.trim().toLowerCase();
    const searchOk =
      !q ||
      s.name.toLowerCase().includes(q) ||
      s.rollNumber.toLowerCase().includes(q) ||
      (s.phone || "").includes(q) ||
      (s.email || "").toLowerCase().includes(q) ||
      (s.username || "").toLowerCase().includes(q);
    return regionOk && searchOk;
  });

  const adminNav = [
    { id: "courses", label: "Courses & Quizzes", shortLabel: "Courses", icon: Layers, badge: courses.length, group: "Curriculum" },
    { id: "practical", label: "Final Exam Desk", shortLabel: "Final Exam", icon: ClipboardList, group: "Curriculum" },
    { id: "lms", label: "Learning Content", shortLabel: "LMS", icon: BookOpen, group: "Curriculum" },
    { id: "instructors", label: "Instructors & Accounts", shortLabel: "Faculty", icon: GraduationCap, badge: users.length, group: "People" },
    { id: "roster", label: "Regions & Roster", shortLabel: "Roster", icon: MapPin, badge: roster.length, group: "People" },
    { id: "certificates", label: "Issued Certificates", shortLabel: "Certificates", icon: Award, badge: certificates.length, group: "Credentials" },
    { id: "ai_pool", label: "AI Pool & Integrations", shortLabel: "AI Pool", icon: Cpu, group: "System" },
    { id: "settings", label: "Anti-Cheat, Branding & Backup", shortLabel: "Settings", icon: Settings, group: "System" },
    { id: "sales_billing", label: "Sales Leads & Billing", shortLabel: "Billing", icon: Receipt, badge: salesLeads.length + transactions.length, group: "System" },
  ] as const;

  return (
    <StaffShell
      variant="admin"
      title="Command Center"
      subtitle="Courses, faculty, final exams, certificates, and settings."
      eyebrow="Super Admin"
      userName={user.name}
      userEmail={user.email}
      activeId={activeTab}
      items={[...adminNav]}
      onNavigate={(id) =>
        goAdmin({
          tab: id as AdminTab,
          desk:
            id === "practical"
              ? ADMIN_DESK_VIEWS.includes(search.desk as FinalExamDeskView)
                ? (search.desk as FinalExamDeskView)
                : "grade"
              : undefined,
          sub: id === "practical" ? search.sub || null : null,
          courseId: id === "practical" ? search.courseId : undefined,
        })
      }
      toast={
        statusToast ? (
          <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-2xl border border-emerald-500/40 bg-emerald-600 px-4 py-3 text-xs font-bold text-white shadow-2xl animate-in fade-in">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{statusToast}</span>
          </div>
        ) : null
      }
      headerActions={
        <>
          <Link
            to="/final-exam-live"
            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-500/20"
          >
            <ClipboardList className="h-3.5 w-3.5" />
            Final Exam Live
          </Link>
          <Link
            to="/portal"
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20"
          >
            Student Portal
          </Link>
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-[11px] font-bold text-foreground hover:bg-accent"
          >
            <LayoutDashboard className="h-3.5 w-3.5 text-primary" />
            Studio
          </Link>
          <button
            type="button"
            onClick={handleExportDatabase}
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-[11px] font-bold text-primary-foreground hover:bg-primary/90"
          >
            <Download className="h-3.5 w-3.5" />
            Backup
          </button>
        </>
      }
    >
      <div className="space-y-6">

        {activeTab === "courses" && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              <button type="button" onClick={() => setActiveTab("courses")} className="staff-metric staff-metric-clickable">
                <div className="flex items-center justify-between gap-2">
                  <span className="staff-metric-label">Courses</span>
                  <span className="staff-metric-icon"><Layers className="h-3.5 w-3.5" /></span>
                </div>
                <div className="staff-metric-value">{courses.length}</div>
              </button>
              <button type="button" onClick={() => setActiveTab("instructors")} className="staff-metric staff-metric-clickable staff-metric-amber">
                <div className="flex items-center justify-between gap-2">
                  <span className="staff-metric-label">Faculty</span>
                  <span className="staff-metric-icon"><GraduationCap className="h-3.5 w-3.5" /></span>
                </div>
                <div className="staff-metric-value">{users.length}</div>
              </button>
              <button type="button" onClick={() => setActiveTab("roster")} className="staff-metric staff-metric-clickable staff-metric-sky">
                <div className="flex items-center justify-between gap-2">
                  <span className="staff-metric-label">Trainees</span>
                  <span className="staff-metric-icon"><Users className="h-3.5 w-3.5" /></span>
                </div>
                <div className="staff-metric-value">{roster.length}</div>
              </button>
              <button type="button" onClick={() => setActiveTab("certificates")} className="staff-metric staff-metric-clickable staff-metric-emerald">
                <div className="flex items-center justify-between gap-2">
                  <span className="staff-metric-label">Certificates</span>
                  <span className="staff-metric-icon"><Award className="h-3.5 w-3.5" /></span>
                </div>
                <div className="staff-metric-value">{certificates.length}</div>
              </button>
              <button type="button" onClick={refreshActiveRooms} className="staff-metric staff-metric-clickable staff-metric-emerald">
                <div className="flex items-center justify-between gap-2">
                  <span className="staff-metric-label">Live rooms</span>
                  <span className="staff-metric-icon"><Radio className={`h-3.5 w-3.5 ${activeRooms.length ? "animate-pulse" : ""}`} /></span>
                </div>
                <div className="staff-metric-value">{activeRooms.length}</div>
              </button>
            </div>

            {activeRooms.length > 0 && (
              <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-black">Live rooms ({activeRooms.length})</h2>
                  <button type="button" onClick={refreshActiveRooms} className="text-[11px] font-bold text-muted-foreground hover:text-foreground inline-flex items-center gap-1">
                    <RefreshCw className={`h-3 w-3 ${loadingRooms ? "animate-spin" : ""}`} /> Refresh
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                  {activeRooms.map((room) => (
                    <div key={room.pin} className="rounded-xl border border-emerald-500/25 bg-card p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-sm font-black text-emerald-600 dark:text-emerald-400">PIN {room.pin}</span>
                        <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[10px] font-bold uppercase">{room.phase} · {room.participantCount}</span>
                      </div>
                      <div className="text-xs font-bold truncate">{room.quizTitleEn || room.quizTitleBn}</div>
                      <div className="flex gap-2">
                        <Link to="/host/$quizId" params={{ quizId: room.quizId }} search={{ pin: room.pin }} className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-primary px-3 py-1.5 text-[11px] font-bold text-primary-foreground">
                          <Play className="h-3 w-3 fill-current" /> Open
                        </Link>
                        <button type="button" onClick={async () => { const ok = await gameEngine.closeRoomAsync(room.pin); if (ok) { showNotice(`Closed live room PIN ${room.pin}.`); refreshActiveRooms(); } }} className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-[11px] font-bold text-destructive">Close</button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {activeTab === "practical" && (
          <div className="staff-panel">
            <AdminPracticalPanel
              courses={courses}
              quizzes={quizzes}
              defaultTestEmail={user?.email}
              initialCourseId={
                search.courseId ||
                courses.find((c) => c.id === "course-sanjibon-ai-dm")?.id ||
                courses[0]?.id
              }
              desk={
                ADMIN_DESK_VIEWS.includes(search.desk as FinalExamDeskView)
                  ? (search.desk as FinalExamDeskView)
                  : "grade"
              }
              subId={search.sub}
              onDeskNavigate={(patch) =>
                goAdmin({
                  tab: "practical",
                  courseId: patch.courseId,
                  desk: patch.desk,
                  sub: patch.subId,
                })
              }
            />
          </div>
        )}

        {activeTab === "lms" && (
          <div className="staff-panel">
            <AdminLmsPanel
              courses={courses}
              initialCourseId={
                courses.find((c) => c.id === "course-sanjibon-ai-dm")?.id || courses[0]?.id
              }
            />
          </div>
        )}

        {activeTab === "ai_pool" && (
          <AdminAiPoolPanel
            onConfigUpdated={() => {
              void db.syncFromServerStore();
            }}
          />
        )}

        {activeTab === "courses" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left Column: Create / Edit Course with Multiple Instructors */}
            <div className="lg:col-span-4 staff-panel space-y-4 h-fit">
              <div className="staff-panel-header !mb-0 !pb-0 !border-0">
                <div className="min-w-0 space-y-1">
                <h2 className="staff-panel-title">
                  {editingCourseId ? "Update Course & Instructors" : "Create New Course"}
                </h2>
                <p className="staff-panel-desc">Code, titles, faculty assignment, and pass threshold.</p>
                </div>
                {editingCourseId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingCourseId(null);
                      setCourseCode("");
                      setCourseTitleEn("");
                      setCourseTitleBn("");
                      setCourseDescEn("");
                      setCourseIsPrivate(true);
                      setCoursePassThreshold("");
                    }}
                    className="text-xs font-bold text-muted-foreground hover:text-foreground"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>

              <form onSubmit={handleSaveCourse} className="space-y-3.5">
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="staff-label mb-1">
                      Course Code
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="AI-DM-04"
                      value={courseCode}
                      onChange={(e) => setCourseCode(e.target.value)}
                      className="staff-input font-mono text-xs font-bold uppercase"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="staff-label mb-1">
                      Category / Wing
                    </label>
                    <input
                      type="text"
                      value={courseCategory}
                      onChange={(e) => setCourseCategory(e.target.value)}
                      placeholder="Civil Service & Training"
                      className="staff-input text-xs font-semibold"
                    />
                  </div>
                </div>

                <div>
                  <label className="staff-label mb-1">
                    Course Title (English)
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Tactical Field Operations & Cyber Security"
                    value={courseTitleEn}
                    onChange={(e) => setCourseTitleEn(e.target.value)}
                    className="staff-input text-xs font-semibold"
                  />
                </div>

                <div>
                  <label className="staff-label mb-1">
                    Course Title (Bangla - Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="ট্যাকটিক্যাল ফিল্ড অপারেশন ও সাইবার নিরাপত্তা কোর্স"
                    value={courseTitleBn}
                    onChange={(e) => setCourseTitleBn(e.target.value)}
                    className="staff-input text-xs font-semibold"
                  />
                </div>

                <div>
                  <label className="staff-label mb-1">
                    Assign Multiple Instructors to This Course
                  </label>
                  <div className="staff-row-card">
                    {users
                      .filter((u) => u.role === "instructor" || u.role === "admin")
                      .map((inst) => {
                        const checked = selectedCourseInstructors.includes(inst.id);
                        return (
                          <label
                            key={inst.id}
                            className={`flex items-center justify-between rounded-xl p-2 text-xs cursor-pointer transition ${
                              checked
                                ? "bg-primary/10 border border-primary/30 font-bold text-foreground"
                                : "hover:bg-muted/60 text-muted-foreground"
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  setSelectedCourseInstructors((prev) =>
                                    prev.includes(inst.id)
                                      ? prev.filter((id) => id !== inst.id)
                                      : [...prev, inst.id],
                                  );
                                }}
                                className="rounded border-border text-primary focus:ring-primary"
                              />
                              <div className="truncate">
                                <div className="text-foreground font-bold truncate">
                                  {inst.name}
                                </div>
                                <div className="text-[10px] text-muted-foreground truncate">
                                  {inst.email} · {inst.designation || inst.role}
                                </div>
                              </div>
                            </div>
                          </label>
                        );
                      })}
                  </div>
                </div>

                <div>
                  <label className="staff-label mb-1">
                    Min Passing Threshold (% · Optional Course Override)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={coursePassThreshold}
                      onChange={(e) => setCoursePassThreshold(e.target.value)}
                      placeholder={`Inherit Global (${resolvePassThresholdPct({ brandingDefaultThreshold: branding.defaultPassThresholdPct })}%)`}
                      className="staff-input font-mono text-xs font-bold"
                    />
                    {coursePassThreshold !== "" && (
                      <button
                        type="button"
                        onClick={() => setCoursePassThreshold("")}
                        className="shrink-0 rounded-xl border border-border px-2.5 py-2 text-[11px] font-bold text-muted-foreground hover:text-foreground"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>

                <label className="flex items-start gap-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={courseIsPrivate}
                    onChange={(e) => setCourseIsPrivate(e.target.checked)}
                    className="mt-0.5 rounded border-border text-primary focus:ring-primary"
                  />
                  <div className="text-xs leading-snug">
                    <div className="font-bold text-foreground">
                      🔒 Private Course (Live Exam Only — Disable Public Self-Practice)
                    </div>
                    <div className="text-[11px] text-muted-foreground mt-0.5">
                      Students cannot self-practice or view questions in public vault; quizzes are
                      unlocked only when an Admin or Instructor starts a live exam room.
                    </div>
                  </div>
                </label>

                <button
                  type="submit"
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-primary py-3 text-xs font-extrabold text-primary-foreground shadow-sm hover:bg-primary/90 transition"
                >
                  <Plus className="h-4 w-4" />
                  <span>
                    {editingCourseId ? "Save Course Changes" : "Create Course & Assign Instructors"}
                  </span>
                </button>
              </form>
            </div>

            {/* Right Column: Course Hierarchy & Sequential Quizzes (Quiz 1, Quiz 2, Quiz 3...) */}
            <div className="lg:col-span-8 space-y-4">
              {courses.map((course) => {
                const courseQuizzes = quizzes
                  .filter((q) => q.courseId === course.id)
                  .sort((a, b) => (a.quizNumber || 99) - (b.quizNumber || 99));
                const coursePrivate = isCoursePrivate(course);

                return (
                  <div
                    key={course.id}
                    className="staff-panel shadow-sm space-y-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border/80 pb-4">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-lg bg-primary/15 px-2.5 py-0.5 font-mono text-xs font-black text-primary">
                            {course.code}
                          </span>
                          <span className="text-xs font-semibold text-muted-foreground">
                            {course.categoryEn}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-bold ${
                              coursePrivate
                                ? "border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400"
                                : "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            }`}
                          >
                            {coursePrivate ? (
                              <>
                                <Lock className="h-2.5 w-2.5" />
                                <span>Private · Live Exam Only</span>
                              </>
                            ) : (
                              <span>Public Self-Practice</span>
                            )}
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 font-mono text-[10px] font-bold text-sky-600 dark:text-sky-400">
                            <Percent className="h-2.5 w-2.5" />
                            <span>
                              Pass &ge;{" "}
                              {resolvePassThresholdPct({
                                courseThreshold: course.passThresholdPct,
                                brandingDefaultThreshold: branding.defaultPassThresholdPct,
                              })}
                              %
                              {typeof course.passThresholdPct === "number"
                                ? " (Course)"
                                : " (Global)"}
                            </span>
                          </span>
                        </div>
                        <h3 className="font-display text-xl font-black text-foreground">
                          {course.icon} {course.titleEn}
                        </h3>
                        <p className="text-xs text-muted-foreground">{course.titleBn}</p>

                        {/* Assigned Multiple Instructors Pills */}
                        <div className="pt-2 flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-bold text-muted-foreground mr-1">
                            Assigned Instructors ({course.instructorNames?.length || 0}):
                          </span>
                          {(course.instructorNames || []).map((name, i) => (
                            <span
                              key={i}
                              className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300"
                            >
                              <UserCheck className="h-3 w-3" />
                              <span>{name}</span>
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openAddSequentialQuiz(course)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-bold text-primary-foreground hover:bg-primary/90 transition"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Add Quiz #{courseQuizzes.length + 1}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleCoursePrivacy(course)}
                          className={`inline-flex items-center gap-1 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                            coursePrivate
                              ? "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300 hover:bg-amber-500/20"
                              : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20"
                          }`}
                          title={
                            coursePrivate
                              ? "Currently locked to Live Exam Only. Click to enable Public Self-Practice."
                              : "Currently open for Public Self-Practice. Click to lock to Live Exam Only."
                          }
                        >
                          <Lock className="h-3 w-3" />
                          <span>{coursePrivate ? "Unlock Practice" : "Lock Live Only"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEditCourse(course)}
                          className="staff-input"
                        >
                          Edit Course
                        </button>
                        {!course.id.startsWith("course-bank-") &&
                          !course.id.startsWith("course-varsity-") &&
                          !course.id.startsWith("course-cyber-") && (
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await db.deleteCourse(course.id);
                                refreshAll();
                                showNotice(
                                  res.success
                                    ? `Deleted course "${course.titleEn}".`
                                    : res.error || "Could not delete course.",
                                );
                              }}
                              className="rounded-xl border border-destructive/30 bg-destructive/10 p-2 text-destructive hover:bg-destructive/20"
                              title="Delete custom course"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                      </div>
                    </div>

                    {/* Sequential Quizzes List under this Course */}
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-muted-foreground">
                        <span>
                          Sequential Quizzes under {course.code} ({courseQuizzes.length})
                        </span>
                        <Link
                          to="/dashboard"
                          search={{ tab: "ai_creator", courseId: course.id, editQuizId: undefined }}
                          className="text-[11px] text-primary hover:underline font-bold"
                        >
                          Open Question Builder in Studio →
                        </Link>
                      </div>

                      {courseQuizzes.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
                          No quizzes added to this course yet. Click <strong>Add Quiz #1</strong>{" "}
                          above to create the first quiz.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {courseQuizzes.map((q, idx) => (
                            <div key={q.id}
                              className="staff-row-card flex flex-col"
                            >
                              <div>
                                <div className="flex items-center justify-between gap-2">
                                  <span className="rounded-md bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 font-mono text-[10px] font-black text-amber-600 dark:text-amber-400">
                                    QUIZ #{q.quizNumber || idx + 1}
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono text-[11px] text-muted-foreground">
                                      {q.questions.length} Questions
                                    </span>
                                    {!q.isTemplate && (
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          const res = await db.deleteCustomQuiz(q.id);
                                          refreshAll();
                                          showNotice(
                                            res.success
                                              ? `Deleted quiz "${q.titleEn}".`
                                              : res.error || "Could not delete quiz.",
                                          );
                                        }}
                                        className="rounded p-1 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition"
                                        title="Delete Quiz"
                                      >
                                        <Trash2 className="h-3 w-3" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                                <h4 className="mt-2 font-display text-sm font-bold text-foreground">
                                  {q.titleEn}
                                </h4>
                                <p className="text-[11px] text-muted-foreground mt-0.5">
                                  Faculty: {q.instructorName || "Assigned Instructor"}
                                </p>
                              </div>

                              <div className="mt-4 pt-3 border-t border-border/60 flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleHostQuizNow(q)}
                                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary/15 px-3 py-1.5 text-xs font-bold text-primary hover:bg-primary hover:text-primary-foreground transition"
                                >
                                  <Play className="h-3 w-3 fill-current" />
                                  <span>Host Live Exam</span>
                                </button>
                                <Link
                                  to="/dashboard"
                                  search={{
                                    tab: "ai_creator",
                                    editQuizId: q.id,
                                    courseId: undefined,
                                  }}
                                  className="text-[11px] font-bold text-primary hover:underline"
                                >
                                  Edit Questions →
                                </Link>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Modal for Adding Sequential Quiz (Quiz 1, Quiz 2, Quiz 3...) under a Course */}
        {addingQuizForCourse && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-in fade-in">
            <div className="w-full max-w-md staff-panel shadow-2xl space-y-4">
              <div className="flex items-center justify-between border-b border-border pb-3">
                <div>
                  <span className="font-mono text-[10px] font-bold uppercase text-primary">
                    {addingQuizForCourse.code} · Sequential Assessment
                  </span>
                  <h3 className="staff-panel-title">
                    Add Quiz #{newQuizNumber} to Course
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setAddingQuizForCourse(null)}
                  className="text-xs font-bold text-muted-foreground hover:text-foreground"
                >
                  ✕
                </button>
              </div>

              <form onSubmit={handleCreateSequentialQuiz} className="space-y-3.5">
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="staff-label mb-1">
                      Quiz Number
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={newQuizNumber}
                      onChange={(e) => setNewQuizNumber(parseInt(e.target.value, 10) || 1)}
                      className="staff-input font-mono text-xs font-bold"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="staff-label mb-1">
                      Lead Instructor
                    </label>
                    <select
                      value={newQuizInstructorId}
                      onChange={(e) => setNewQuizInstructorId(e.target.value)}
                      className="staff-input text-xs font-semibold"
                    >
                      {users
                        .filter((u) => u.role === "instructor" || u.role === "admin")
                        .map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="staff-label mb-1">
                    Quiz Title (English)
                  </label>
                  <input
                    type="text"
                    required
                    value={newQuizTitleEn}
                    onChange={(e) => setNewQuizTitleEn(e.target.value)}
                    className="staff-input text-xs font-semibold"
                  />
                </div>

                <div>
                  <label className="staff-label mb-1">
                    Quiz Title (Bangla)
                  </label>
                  <input
                    type="text"
                    value={newQuizTitleBn}
                    onChange={(e) => setNewQuizTitleBn(e.target.value)}
                    className="staff-input text-xs font-semibold"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setAddingQuizForCourse(null)}
                    className="rounded-xl border border-border px-4 py-2 text-xs font-bold text-muted-foreground"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-xl bg-primary px-5 py-2 text-xs font-extrabold text-primary-foreground"
                  >
                    Create Quiz #{newQuizNumber}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* =================================================================== */}
        {/* TAB 2: MULTIPLE INSTRUCTORS & USER ACCOUNTS                         */}
        {/* =================================================================== */}
        {activeTab === "instructors" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-12 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 text-sm font-black">
                  <KeyRound className="h-4 w-4 text-amber-700 dark:text-amber-300" />
                  Reset all staff passwords
                </div>
                <p className="text-xs text-muted-foreground">
                  Sets every <strong>admin</strong> to <code className="font-mono">admin123</code> and
                  every <strong>instructor</strong> to <code className="font-mono">instructor123</code>.
                  Candidates are not changed.
                </p>
              </div>
              <button
                type="button"
                disabled={resettingAllStaffPasswords}
                onClick={() => void handleResetAllStaffPasswords()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-2.5 text-xs font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-500/25 disabled:opacity-60"
              >
                {resettingAllStaffPasswords ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldAlert className="h-3.5 w-3.5" />
                )}
                Reset all admin + instructor passwords
              </button>
            </div>

            {/* Left: Add New Instructor / Admin Account */}
            <div className="lg:col-span-4 staff-panel space-y-4 h-fit">
              <div className="flex items-center gap-2">
                <UserPlus className="h-5 w-5 text-primary" />
                <h2 className="staff-panel-title">
                  Add Instructor or Co-Admin
                </h2>
              </div>

              <form onSubmit={handleCreateUser} className="space-y-3.5">
                <div>
                  <label className="staff-label mb-1">
                    Full Name &amp; Rank/Title
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Capt. Mahmudul Hasan"
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                    className="staff-input text-xs font-semibold"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="staff-label mb-1">
                      Login Email
                    </label>
                    <input
                      type="email"
                      required
                      placeholder="mahmud@onnesha.app"
                      value={newUserEmail}
                      onChange={(e) => setNewUserEmail(e.target.value)}
                      className="staff-input text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="staff-label mb-1">
                      Initial Password
                    </label>
                    <input
                      type="text"
                      required
                      value={newUserPassword}
                      onChange={(e) => setNewUserPassword(e.target.value)}
                      className="staff-input font-mono text-xs font-bold"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="staff-label mb-1">
                      Portal Role
                    </label>
                    <select
                      value={newUserRole}
                      onChange={(e) => setNewUserRole(e.target.value as "instructor" | "admin")}
                      className="staff-input text-xs font-bold"
                    >
                      <option value="instructor">Instructor (/dashboard)</option>
                      <option value="admin">Super Admin (/admin)</option>
                    </select>
                  </div>
                  <div>
                    <label className="staff-label mb-1">
                      Designation
                    </label>
                    <input
                      type="text"
                      value={newUserDesignation}
                      onChange={(e) => setNewUserDesignation(e.target.value)}
                      className="staff-input text-xs font-semibold"
                    />
                  </div>
                </div>

                <div>
                  <label className="staff-label mb-1">
                    Assign to Courses (Multi-Select)
                  </label>
                  <div className="staff-row-card">
                    {courses.map((c) => {
                      const checked = newUserCourses.includes(c.id);
                      return (
                        <label
                          key={c.id}
                          className="flex items-center gap-2 rounded-lg p-1.5 text-xs cursor-pointer hover:bg-muted/50"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setNewUserCourses((prev) =>
                                prev.includes(c.id)
                                  ? prev.filter((id) => id !== c.id)
                                  : [...prev, c.id],
                              )
                            }
                          />
                          <span className="font-mono font-bold text-primary">{c.code}</span>
                          <span className="truncate text-foreground">{c.titleEn}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="submit"
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-primary py-3 text-xs font-extrabold text-primary-foreground shadow-sm hover:bg-primary/90 transition"
                >
                  <UserPlus className="h-4 w-4" />
                  <span>Create Account &amp; Sync to Server DB</span>
                </button>
              </form>
            </div>

            {/* Right: Directory of All Instructors & Super Admins */}
            <div className="lg:col-span-8 staff-panel space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="staff-panel-title">
                    Registered Faculty Instructors &amp; Administrators ({users.length})
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    All accounts are persisted in the server database and work across any device.
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                {users.map((u) => {
                  const assignedCourseObjs = courses.filter(
                    (c) =>
                      (u.assignedCourseIds || []).includes(c.id) ||
                      (c.instructorIds || []).includes(u.id),
                  );
                  return (
                    <div key={u.id}
                      className="staff-row-card flex flex-col sm:flex-row sm:items-center"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display text-sm font-black text-foreground">
                            {u.name}
                          </span>
                          <span
                            className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-black uppercase ${
                              u.role === "admin"
                                ? "bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30"
                                : "bg-primary/15 text-primary border border-primary/30"
                            }`}
                          >
                            {u.role}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                              u.status === "suspended"
                                ? "bg-destructive/15 text-destructive"
                                : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                            }`}
                          >
                            {u.status}
                          </span>
                        </div>

                        <div className="font-mono text-xs text-muted-foreground">
                          Email: <strong className="text-foreground">{u.email}</strong> · Password:{" "}
                          <code className="rounded bg-muted px-1.5 py-0.5 text-primary font-bold">
                            Protected (scrypt)
                          </code>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <span className="text-[10px] font-bold text-muted-foreground">
                            Assigned Courses:
                          </span>
                          {assignedCourseObjs.length === 0 ? (
                            <span className="text-[10px] text-muted-foreground italic">
                              None assigned
                            </span>
                          ) : (
                            assignedCourseObjs.map((c) => (
                              <span
                                key={c.id}
                                className="rounded-md bg-muted px-2 py-0.5 font-mono text-[10px] font-bold text-foreground"
                              >
                                {c.code}: {c.titleEn}
                              </span>
                            ))
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditUser(u)}
                          className="inline-flex items-center gap-1 rounded-xl border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs font-bold text-primary hover:bg-primary/20"
                          title="Edit instructor details, courses, or reset password"
                        >
                          <UserCog className="h-3.5 w-3.5" />
                          <span>Edit / Reset Pass</span>
                        </button>
                        {u.email !== "admin@onnesha.app" && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleToggleUserStatus(u)}
                              className="rounded-xl border border-border px-3 py-1.5 text-xs font-bold text-foreground hover:bg-accent"
                            >
                              {u.status === "active" ? "Suspend" : "Activate"}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                db.deleteUser(u.id);
                                refreshAll();
                              }}
                              className="rounded-xl border border-destructive/30 bg-destructive/10 p-2 text-destructive hover:bg-destructive/20"
                              title="Delete User"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* =================================================================== */}
        {/* TAB 3: REGIONS & 500+ TRAINEE ROSTER MANAGEMENT                     */}
        {/* =================================================================== */}
        {activeTab === "roster" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left: Add Region & Add Trainee */}
            <div className="lg:col-span-4 space-y-6">
              <div className="staff-panel space-y-4">
                <h3 className="staff-panel-title flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-primary" />
                  <span>Add Regional Command Range</span>
                </h3>
                <form onSubmit={handleAddRegion} className="space-y-3">
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="Code (DHK)"
                      value={newRegCode}
                      onChange={(e) => setNewRegCode(e.target.value)}
                      className="staff-input font-mono uppercase"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Range Name (EN)"
                      value={newRegNameEn}
                      onChange={(e) => setNewRegNameEn(e.target.value)}
                      className="staff-input"
                    />
                  </div>
                  <input
                    type="text"
                    placeholder="HQ / Center Name (Optional)"
                    value={newRegCenter}
                    onChange={(e) => setNewRegCenter(e.target.value)}
                    className="staff-input text-xs font-semibold"
                  />
                  <button
                    type="submit"
                    className="w-full rounded-xl bg-primary py-2.5 text-xs font-bold text-primary-foreground"
                  >
                    + Add Region Range
                  </button>
                </form>

                <div className="max-h-40 overflow-y-auto divide-y divide-border/60 text-xs">
                  {regions.map((r) => (
                    <div key={r.id} className="flex items-center justify-between py-2">
                      <div>
                        <span className="font-mono font-bold text-primary mr-2">{r.code}</span>
                        <span className="font-bold text-foreground">{r.nameEn}</span>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await db.deleteRegion(r.id);
                          refreshAll();
                          showNotice(
                            res.success
                              ? `Removed region "${r.nameEn}".`
                              : res.error || "Could not delete region from server.",
                          );
                        }}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="staff-panel space-y-4">
                <h3 className="staff-panel-title flex items-center gap-2">
                  <UserPlus className="h-4 w-4 text-primary" />
                  <span>Enroll Trainee to Roster</span>
                </h3>
                <form onSubmit={handleAddStudent} className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="Roll / ID (2026-115)"
                      value={stdRoll}
                      onChange={(e) => setStdRoll(e.target.value)}
                      className="staff-input font-mono"
                    />
                    <input
                      type="tel"
                      required
                      placeholder="Mobile (017XXXXXXXX)"
                      value={stdPhone}
                      onChange={(e) => setStdPhone(e.target.value)}
                      className="staff-input font-mono"
                    />
                  </div>
                  <input
                    type="email"
                    placeholder="Email (portal login & certificate delivery)"
                    value={stdEmail}
                    onChange={(e) => setStdEmail(e.target.value)}
                    className="staff-input text-xs font-semibold"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Username (optional)"
                      value={stdUsername}
                      onChange={(e) => setStdUsername(e.target.value)}
                      className="staff-input text-xs font-mono"
                    />
                    <input
                      type="text"
                      placeholder="Password (or auto)"
                      value={stdPassword}
                      onChange={(e) => setStdPassword(e.target.value)}
                      className="staff-input text-xs font-mono"
                    />
                  </div>
                  <input
                    type="text"
                    required
                    placeholder="Candidate Full Name"
                    value={stdName}
                    onChange={(e) => setStdName(e.target.value)}
                    className="staff-input text-xs font-semibold"
                  />
                  <select
                    value={stdRegionId}
                    onChange={(e) => setStdRegionId(e.target.value)}
                    className="staff-input text-xs font-semibold"
                  >
                    {regions.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.nameEn} ({r.code})
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-2 rounded-xl border border-border/80 bg-muted/30 px-3 py-2 text-[11px] font-semibold text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={stdEmailOnEnroll}
                      onChange={(e) => setStdEmailOnEnroll(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-border text-primary"
                    />
                    <span>Email portal login credentials immediately</span>
                  </label>
                  <button
                    type="submit"
                    disabled={enrollingStudent}
                    className="w-full rounded-xl bg-primary py-2.5 text-xs font-bold text-primary-foreground disabled:opacity-50"
                  >
                    {enrollingStudent ? "Enrolling..." : "+ Enroll Candidate"}
                  </button>
                </form>
              </div>
            </div>

            {/* Right: Master Candidate Roster & Portal Credentials Dispatch */}
            <div className="lg:col-span-8 staff-panel space-y-4">
              {(() => {
                const scopedStudents =
                  rosterRegionFilter === "all"
                    ? roster
                    : roster.filter((s) => s.regionId === rosterRegionFilter);
                const withEmailCount = scopedStudents.filter(
                  (s) => s.email && s.email.includes("@"),
                ).length;
                const passwordSetCount = scopedStudents.filter((s) => s.hasPassword).length;
                const mailedCount = scopedStudents.filter((s) => Boolean(s.credentialsEmailedAt)).length;
                const unsentEligibleCount = scopedStudents.filter(
                  (s) =>
                    s.email &&
                    s.email.includes("@") &&
                    !s.credentialsEmailedAt &&
                    !(s.hasPassword && !s.mustChangePassword),
                ).length;

                return (
                  <div className="rounded-2xl border border-primary/25 bg-primary/5 p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-primary">
                          <Mail className="h-4 w-4" />
                          <span>Student Portal Credentials Dispatch</span>
                        </div>
                        <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                          Send branded username/roll &amp; temporary password emails once from here
                          instead of sending OTPs on every login. Batched with polite rate pacing to
                          protect your Resend &amp; Brevo daily quotas.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
                        <span className="rounded-full bg-card border border-border px-2.5 py-1 text-foreground">
                          Email: {withEmailCount}/{scopedStudents.length}
                        </span>
                        <span className="rounded-full bg-emerald-500/12 border border-emerald-500/25 px-2.5 py-1 text-emerald-700 dark:text-emerald-300">
                          Password: {passwordSetCount}
                        </span>
                        <span className="rounded-full bg-sky-500/12 border border-sky-500/25 px-2.5 py-1 text-sky-700 dark:text-sky-300">
                          Mailed: {mailedCount}
                        </span>
                        <span className="rounded-full bg-amber-500/12 border border-amber-500/25 px-2.5 py-1 text-amber-800 dark:text-amber-300">
                          Pending: {unsentEligibleCount}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={bulkOnlyUnsent ? "unsent" : "all"}
                        onChange={(e) => setBulkOnlyUnsent(e.target.value === "unsent")}
                        className="staff-input text-xs font-semibold"
                      >
                        <option value="unsent">
                          Unsent only ({unsentEligibleCount} pending) — Recommended
                        </option>
                        <option value="all">
                          All with email ({withEmailCount}) — Re-issue temp passwords
                        </option>
                      </select>

                      <select
                        value={String(bulkBatchLimit)}
                        onChange={(e) => setBulkBatchLimit(Number(e.target.value))}
                        className="staff-input text-xs font-semibold"
                      >
                        <option value="25">Wave: 25 emails</option>
                        <option value="50">Wave: 50 emails</option>
                        <option value="90">Wave: 90 emails (Resend daily safe)</option>
                        <option value="0">All matching at once</option>
                      </select>

                      <button
                        type="button"
                        disabled={
                          bulkSendingCreds ||
                          (bulkOnlyUnsent ? unsentEligibleCount === 0 : withEmailCount === 0)
                        }
                        onClick={() => void handleBulkMailCredentials()}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-extrabold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition"
                      >
                        {bulkSendingCreds ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {bulkSendingCreds ? "Sending credentials…" : "Mail Credentials Wave"}
                        </span>
                      </button>
                    </div>

                    {bulkCredReport && (
                      <div className="rounded-xl border border-border bg-card p-3 text-xs space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-foreground">
                            Last Dispatch: {bulkCredReport.sentCount} sent ·{" "}
                            {bulkCredReport.failedCount} failed · {bulkCredReport.remainingEligible}{" "}
                            remaining
                          </span>
                          <button
                            type="button"
                            onClick={() => setBulkCredReport(null)}
                            className="text-[11px] font-semibold text-muted-foreground hover:text-foreground"
                          >
                            Dismiss
                          </button>
                        </div>
                        {bulkCredReport.failed.length > 0 && (
                          <div className="max-h-28 overflow-y-auto space-y-1 text-[11px] text-destructive">
                            {bulkCredReport.failed.map((f) => (
                              <div key={f.rollNumber}>
                                <span className="font-mono font-bold">{f.rollNumber}</span> (
                                {f.email}): {f.reason}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="staff-panel-title">
                  Master Candidate Roster ({filteredRoster.length})
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={rosterRegionFilter}
                    onChange={(e) => setRosterRegionFilter(e.target.value)}
                    className="staff-input"
                  >
                    <option value="all">All Regions ({roster.length})</option>
                    {regions.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.nameEn}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    placeholder="Search Roll, Name, Username, Email..."
                    value={rosterSearch}
                    onChange={(e) => setRosterSearch(e.target.value)}
                    className="staff-input"
                  />
                </div>
              </div>

              <div className="max-h-[540px] overflow-x-auto overflow-y-auto rounded-2xl border border-border">
                <table className="w-full min-w-[680px] text-left text-xs">
                  <thead className="bg-muted/60 staff-label sticky top-0 z-10">
                    <tr>
                      <th className="p-3">Roll / User</th>
                      <th className="p-3">Candidate Name</th>
                      <th className="p-3">Email / Mobile</th>
                      <th className="p-3">Portal Access</th>
                      <th className="p-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {filteredRoster.map((s) => (
                      <tr key={s.id} className="hover:bg-muted/30">
                        <td className="p-3 whitespace-nowrap">
                          <div className="font-mono font-bold text-primary">{s.rollNumber}</div>
                          {s.username && (
                            <div className="font-mono text-[10px] text-muted-foreground">
                              @{s.username}
                            </div>
                          )}
                        </td>
                        <td className="p-3">
                          <button
                            type="button"
                            onClick={() => openEditStudentModal(s)}
                            className="text-left font-bold text-foreground hover:text-primary hover:underline"
                            title="Click to edit student profile, mobile number, or email"
                          >
                            {s.name}
                          </button>
                          <div>
                            <span className="inline-block mt-0.5 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary">
                              {s.regionName || "—"}
                            </span>
                          </div>
                        </td>
                        <td className="p-3 text-muted-foreground">
                          <div className="font-mono text-[11px]">{s.email || "No email"}</div>
                          <div className="font-mono text-[10px] opacity-80">
                            {s.phone || s.guardianPhone || "—"}
                          </div>
                        </td>
                        <td className="p-3">
                          <div className="flex flex-wrap items-center gap-1">
                            {s.hasPassword ? (
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  s.mustChangePassword
                                    ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                                    : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                }`}
                              >
                                <Lock className="h-2.5 w-2.5" />
                                {s.mustChangePassword ? "Temp Pass" : "Active"}
                              </span>
                            ) : (
                              <span className="inline-flex rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
                                Not Set
                              </span>
                            )}
                            {s.credentialsEmailedAt && (
                              <span
                                className="inline-flex items-center gap-1 rounded-full bg-sky-500/12 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300"
                                title={`Emailed ${new Date(s.credentialsEmailedAt).toLocaleString()}`}
                              >
                                <Check className="h-2.5 w-2.5" />
                                Mailed
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditStudentModal(s)}
                              className="inline-flex items-center gap-1 rounded-lg border border-primary/40 bg-primary/10 px-2.5 py-1 text-[10px] font-extrabold text-primary hover:bg-primary/20"
                              title="Edit name, roll, mobile number, email, centre, or password"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              disabled={emailingStudentId === s.id}
                              onClick={() => void handleQuickMailStudentCredentials(s)}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2 py-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                              title="Generate temp password & email credentials"
                            >
                              {emailingStudentId === s.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Mail className="h-3 w-3" />
                              )}
                              <span>Mail</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                db.removeStudentFromRoster(s.id);
                                refreshAll();
                              }}
                              className="rounded-lg p-1 text-muted-foreground hover:text-destructive"
                              title="Remove from roster"
                            >
                              <Trash2 className="h-3.5 w-3.5 inline" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* =================================================================== */}
        {/* TAB 4: CERTIFICATE DESIGNER, ANTI-CHEAT LOCK & FULL DATABASE BACKUP */}
        {/* =================================================================== */}
        {activeTab === "settings" && (
          <div className="space-y-6">
            <CertificateDesignerStudio
              branding={branding}
              onChange={setBranding}
              designProfile={search.cert || "course"}
              onDesignProfileChange={(nextProfile) =>
                goAdmin({
                  tab: "settings",
                  cert: nextProfile,
                  studio: search.studio || "theme",
                })
              }
              studioTab={search.studio || "theme"}
              onStudioTabChange={(nextStudio) =>
                goAdmin({
                  tab: "settings",
                  cert: search.cert || "course",
                  studio: nextStudio,
                })
              }
              previewCourse={courses[0]}
              onSave={() => {
                db.saveBranding(branding);
                showNotice(
                  "Saved Certificate Theme, Logos, Partners, Signatories & Policy to Server.",
                );
              }}
            />

            <EmailTemplatesStudio
              defaultTestEmail={user?.email}
              onNotice={showNotice}
            />

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <form
                onSubmit={handleSaveBrandingAndSecurity}
                className="lg:col-span-7 staff-panel space-y-5"
              >
                <h3 className="staff-panel-title flex items-center gap-2">
                  <ShieldAlert className="h-5 w-5 text-primary" />
                  <span>Global Anti-Cheat &amp; Portal Auth Policy</span>
                </h3>

                <div className="staff-row-card space-y-3">
                  <div>
                    <div className="text-xs font-black uppercase tracking-wider text-primary">
                      Student Portal Sign-In Mode
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      Default uses Roll ID / Username / Email + Password so logins consume zero
                      email quota. OTP is only sent when a trainee clicks Forgot Password.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { id: "password" as const, label: "Username / Email & Password (Default)" },
                      { id: "password_or_otp" as const, label: "Password + Optional OTP" },
                      { id: "otp_only" as const, label: "OTP Only (Legacy)" },
                    ].map((opt) => {
                      const active = (branding.portalAuthMode || "password") === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setBranding({ ...branding, portalAuthMode: opt.id })}
                          className={`rounded-xl px-3 py-2 text-xs font-bold border transition ${
                            active
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border text-muted-foreground hover:bg-muted/40"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="pt-2 border-t border-border/60 space-y-2">
                    <div className="text-[11px] font-bold text-foreground">
                      Password Reset &amp; OTP Delivery Channel
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setBranding({ ...branding, portalAuthChannel: "email" })
                        }
                        className={`rounded-xl px-3 py-1.5 text-xs font-bold border ${
                          (branding.portalAuthChannel || "email") === "email"
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border text-muted-foreground hover:bg-muted/40"
                        }`}
                      >
                        Email (Resend → Brevo)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setBranding({ ...branding, portalAuthChannel: "mobile" })
                        }
                        className={`rounded-xl px-3 py-1.5 text-xs font-bold border ${
                          branding.portalAuthChannel === "mobile"
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border text-muted-foreground hover:bg-muted/40"
                        }`}
                      >
                        Mobile SMS (GreenWeb)
                      </button>
                    </div>
                  </div>
                </div>

                {/* Anti-Cheat Controls */}
                <div className="staff-row-card">
                  <div className="text-xs font-black uppercase tracking-wider text-primary">
                    Proctoring &amp; Screen-Switch Prevention
                  </div>

                  <label className="flex items-start justify-between gap-4 cursor-pointer">
                    <div>
                      <div className="text-xs font-bold text-foreground">
                        Enforce Fullscreen Exam Lock by Default
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Requires examinees to enter Fullscreen mode during active questions and logs
                        a strike if they exit Fullscreen.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={!!branding.defaultEnforceFullscreen}
                      onChange={(e) =>
                        setBranding({ ...branding, defaultEnforceFullscreen: e.target.checked })
                      }
                      className="mt-1 h-4 w-4 rounded border-border text-primary"
                    />
                  </label>

                  <label className="flex items-start justify-between gap-4 cursor-pointer">
                    <div>
                      <div className="text-xs font-bold text-foreground">
                        Block Copy/Paste, Right-Click &amp; DevTools Shortcuts
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Prevents copying questions, pasting external answers, right-clicking,
                        PrintScreen, or opening F12 Inspector.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={branding.defaultBlockCopyPaste ?? true}
                      onChange={(e) =>
                        setBranding({ ...branding, defaultBlockCopyPaste: e.target.checked })
                      }
                      className="mt-1 h-4 w-4 rounded border-border text-primary"
                    />
                  </label>

                  <div className="flex items-center justify-between gap-4 pt-2 border-t border-border/60">
                    <div>
                      <div className="text-xs font-bold text-foreground">
                        Automatic Seat Suspension Threshold (Strikes)
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Number of tab-switch / screen-blur violations before the candidate seat is
                        automatically suspended.
                      </div>
                    </div>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={branding.defaultMaxProctorViolations || 3}
                      onChange={(e) =>
                        setBranding({
                          ...branding,
                          defaultMaxProctorViolations: parseInt(e.target.value, 10) || 3,
                        })
                      }
                      className="w-20 rounded-xl border border-border bg-card px-3 py-1.5 font-mono text-xs font-bold text-center"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 pt-2 border-t border-border/60">
                    <div>
                      <div className="text-xs font-bold text-foreground">
                        Global Default Passing Threshold (% for Certificates)
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Minimum accuracy percentage required to pass and unlock official
                        certificates when a course does not define its own threshold.
                      </div>
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={globalPassThresholdDraft}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setGlobalPassThresholdDraft(raw);
                        const parsed = parseInt(raw, 10);
                        if (!Number.isNaN(parsed)) {
                          const clamped = clampPassThresholdPct(parsed);
                          setGlobalPassThresholdInput(clamped);
                          setBranding({
                            ...branding,
                            defaultPassThresholdPct: clamped,
                          });
                        }
                      }}
                      onBlur={() => {
                        const parsed = parseInt(globalPassThresholdDraft, 10);
                        const clamped = clampPassThresholdPct(
                          Number.isNaN(parsed)
                            ? resolvePassThresholdPct({
                                brandingDefaultThreshold: branding.defaultPassThresholdPct,
                              })
                            : parsed,
                        );
                        setGlobalPassThresholdInput(clamped);
                        setGlobalPassThresholdDraft(String(clamped));
                        setBranding({
                          ...branding,
                          defaultPassThresholdPct: clamped,
                        });
                      }}
                      className="w-20 rounded-xl border border-border bg-card px-3 py-1.5 font-mono text-xs font-bold text-center"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  className="staff-btn-primary w-full py-3"
                >
                  Save Global Security &amp; Branding Settings
                </button>
              </form>

              {/* Right: Database Backup & Restore */}
              <div className="lg:col-span-5 staff-panel space-y-5 h-fit">
                <h3 className="staff-panel-title">
                  Database Persistence &amp; JSON Snapshot
                </h3>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  All courses, instructors, sequential quizzes, candidate rosters, and exam results
                  are automatically persisted to the server store (
                  <code className="font-mono text-foreground">onnesha-store.json</code>) and client
                  SQLite. You can also export or restore a complete snapshot below.
                </p>

                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={handleExportDatabase}
                    className="flex w-full items-center justify-center gap-2 rounded-2xl bg-primary py-3 text-xs font-extrabold text-primary-foreground shadow-sm hover:bg-primary/90 transition"
                  >
                    <Download className="h-4 w-4" />
                    <span>Export Full Database Snapshot (.json)</span>
                  </button>

                  <label className="staff-input flex">
                    <Upload className="h-4 w-4 text-primary" />
                    <span>Import / Restore Database Snapshot (.json)</span>
                    <input
                      type="file"
                      accept=".json"
                      onChange={handleImportDatabase}
                      className="hidden"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={async () => {
                      await db.purgeDummyData();
                      refreshAll();
                      showNotice(
                        "Purged pre-seeded dummy roster, bot exam records, and sample certificates.",
                      );
                    }}
                    className="flex w-full items-center justify-center gap-2 rounded-2xl border border-destructive/40 bg-destructive/10 py-3 text-xs font-bold text-destructive hover:bg-destructive/20 transition cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                    <span>Purge Residual Dummy / Test Seed Data</span>
                  </button>

                  {!confirmPurgeUnder50 ? (
                    <button
                      type="button"
                      onClick={() => setConfirmPurgeUnder50(true)}
                      className="flex w-full items-center justify-center gap-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 py-3 text-xs font-bold text-amber-700 dark:text-amber-400 hover:bg-amber-500/20 transition cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                      <span>Purge Quizzes &amp; Records (&lt; 50 Examinees)</span>
                    </button>
                  ) : (
                    <div className="rounded-2xl border border-destructive/50 bg-destructive/10 p-3 space-y-2">
                      <p className="text-[11px] font-bold text-destructive">
                        Permanently remove all taken quizzes/sessions with fewer than 50 examinees
                        along with their results, certificates, and SMS logs?
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isPurgingUnder50}
                          onClick={async () => {
                            setIsPurgingUnder50(true);
                            try {
                              const summary = await db.purgeUnderMinExaminees(50);
                              refreshAll();
                              setConfirmPurgeUnder50(false);
                              if (summary.error) {
                                showNotice(`Purge failed: ${summary.error}`);
                              } else {
                                showNotice(
                                  `Purged ${summary.removedSessions} session(s) < 50 examinees (${summary.removedResults} results, ${summary.removedCertificates} certs, ${summary.removedRevokedCerts} revoked, ${summary.removedSmsLogs} SMS logs; kept ${summary.keptSessions} sessions >= 50).`,
                                );
                              }
                            } finally {
                              setIsPurgingUnder50(false);
                            }
                          }}
                          className="flex-1 rounded-xl bg-destructive py-2 text-xs font-extrabold text-destructive-foreground hover:bg-destructive/90 transition disabled:opacity-50 cursor-pointer"
                        >
                          {isPurgingUnder50 ? "Purging..." : "Confirm Purge (< 50)"}
                        </button>
                        <button
                          type="button"
                          disabled={isPurgingUnder50}
                          onClick={() => setConfirmPurgeUnder50(false)}
                          className="staff-input"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
        {/* =================================================================== */}
        {/* TAB 5: SALES LEADS & BKASH BILLING LEDGER                           */}
        {/* =================================================================== */}
        {activeTab === "sales_billing" && (
          <div className="space-y-6">
            <div className="staff-panel space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="staff-panel-title">
                    Enterprise &amp; Institutional Inquiries ({salesLeads.length})
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Leads submitted via `/contact-sales` persisted on the server disk store.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => db.syncFromServerStore().then(refreshAll)}
                  className="staff-input"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Sync Server</span>
                </button>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-border">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-border bg-muted/40 text-left font-display">
                      <th className="p-3 font-bold">Date</th>
                      <th className="p-3 font-bold">Organization</th>
                      <th className="p-3 font-bold">Contact</th>
                      <th className="p-3 font-bold">Candidates</th>
                      <th className="p-3 font-bold">Notes</th>
                      <th className="p-3 font-bold text-center">Stage</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {salesLeads.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-6 text-center text-muted-foreground">
                          No enterprise inquiries received yet.
                        </td>
                      </tr>
                    ) : (
                      salesLeads.map((lead) => (
                        <tr key={lead.id} className="hover:bg-accent/30">
                          <td className="p-3 font-mono text-muted-foreground whitespace-nowrap">
                            {new Date(lead.createdAt).toLocaleDateString()}
                          </td>
                          <td className="p-3 font-bold text-foreground">{lead.organization}</td>
                          <td className="p-3">
                            <div className="font-semibold text-foreground">{lead.name}</div>
                            <div className="font-mono text-[11px] text-muted-foreground">
                              {lead.email} {lead.phone ? `· ${lead.phone}` : ""}
                            </div>
                          </td>
                          <td className="p-3 font-mono font-bold text-primary">
                            {lead.studentCount}
                          </td>
                          <td className="p-3 text-muted-foreground max-w-xs truncate">
                            {lead.message || "—"}
                          </td>
                          <td className="p-3 text-center">
                            <select
                              value={lead.status || "new"}
                              onChange={(e) => {
                                db.updateSalesLeadStatus(lead.id, e.target.value);
                                refreshAll();
                                showNotice(
                                  `Lead "${lead.organization}" updated to ${e.target.value}.`,
                                );
                              }}
                              className="staff-input font-mono uppercase"
                            >
                              <option value="new">New</option>
                              <option value="contacted">Contacted</option>
                              <option value="qualified">Qualified</option>
                              <option value="closed">Closed</option>
                            </select>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="staff-panel space-y-4">
              <div>
                <h3 className="staff-panel-title">
                  Subscription &amp; bKash Payment Ledger ({transactions.length})
                </h3>
                <p className="text-xs text-muted-foreground">
                  Review payment submissions from `/pricing` bKash checkout and reconcile
                  verification statuses.
                </p>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-border">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-border bg-muted/40 text-left font-display">
                      <th className="p-3 font-bold">Date</th>
                      <th className="p-3 font-bold">TrxID</th>
                      <th className="p-3 font-bold">Plan</th>
                      <th className="p-3 font-bold">MSISDN / Method</th>
                      <th className="p-3 font-bold text-right">Amount</th>
                      <th className="p-3 font-bold text-center">Verification</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {transactions.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-6 text-center text-muted-foreground">
                          No bKash or card payment transactions recorded yet.
                        </td>
                      </tr>
                    ) : (
                      transactions.map((trx) => (
                        <tr key={trx.id} className="hover:bg-accent/30">
                          <td className="p-3 font-mono text-muted-foreground whitespace-nowrap">
                            {new Date(trx.date).toLocaleString()}
                          </td>
                          <td className="p-3 font-mono font-bold text-foreground">
                            {trx.trxId || trx.id}
                          </td>
                          <td className="p-3 font-bold uppercase text-primary">{trx.planId}</td>
                          <td className="p-3 font-mono text-muted-foreground">
                            {trx.method?.toUpperCase()} {trx.msisdn ? `· ${trx.msisdn}` : ""}
                          </td>
                          <td className="p-3 font-mono font-bold text-right text-foreground">
                            ৳{Number(trx.amount || 0).toLocaleString()}
                          </td>
                          <td className="p-3 text-center">
                            <select
                              value={trx.status || "completed"}
                              onChange={(e) => {
                                const nextStatus = e.target.value as DbTransaction["status"];
                                db.updateTransactionStatus(trx.id, nextStatus);
                                refreshAll();
                                showNotice(
                                  `Transaction ${trx.trxId || trx.id} marked ${nextStatus}${nextStatus === "completed" ? " · Account plan synced" : ""}.`,
                                );
                              }}
                              className="staff-input font-mono uppercase"
                            >
                              <option value="completed">Completed</option>
                              <option value="pending">Pending</option>
                              <option value="failed">Failed</option>
                            </select>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* =================================================================== */}
        {/* TAB 4: ISSUED CERTIFICATES REGISTRY & PASSING THRESHOLD POLICY      */}
        {/* =================================================================== */}
        {activeTab === "certificates" &&
          (() => {
            const globalThreshold = resolvePassThresholdPct({
              brandingDefaultThreshold: branding.defaultPassThresholdPct,
            });
            const normalizedSearch = certSearch.trim().toLowerCase();
            const uniqueCertQuizzes = Array.from(
              new Set(certificates.map((c) => c.quizTitle).filter(Boolean)),
            );
            const uniqueCertRegions = Array.from(
              new Set(certificates.map((c) => c.regionName || "Dhaka Range").filter(Boolean)),
            );
            const filteredCerts = certificates.filter((c) => {
              const kind = c.kind || (c.courseId ? "course_completion" : "quiz_session");
              if (certKindFilter !== "all" && kind !== certKindFilter) {
                return false;
              }
              if (
                certRegionFilter !== "all" &&
                (c.regionName || "Dhaka Range") !== certRegionFilter
              ) {
                return false;
              }
              if (certQuizFilter !== "all" && c.quizTitle !== certQuizFilter) {
                return false;
              }
              if (!normalizedSearch) return true;
              return (
                c.certificateNumber.toLowerCase().includes(normalizedSearch) ||
                c.studentName.toLowerCase().includes(normalizedSearch) ||
                (c.studentRoll || "").toLowerCase().includes(normalizedSearch) ||
                c.quizTitle.toLowerCase().includes(normalizedSearch) ||
                (c.regionName || "").toLowerCase().includes(normalizedSearch) ||
                (c.courseCode || "").toLowerCase().includes(normalizedSearch)
              );
            });

            const certNumberSet = new Set(
              certificates.map((c) => c.certificateNumber.toUpperCase()),
            );

            return (
              <div className="space-y-6">
                {/* Pass Threshold Policy Grid */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* Global Threshold Card */}
                  <form
                    onSubmit={handleSaveGlobalPassThreshold}
                    className="lg:col-span-5 staff-panel space-y-4 shadow-sm"
                  >
                    <div className="flex items-center gap-2">
                      <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                        <Percent className="h-4 w-4" />
                      </div>
                      <div>
                        <h3 className="staff-panel-title">
                          Global Passing Threshold (%)
                        </h3>
                        <p className="text-[11px] text-muted-foreground">
                          Applies to all exams unless overridden per course.
                        </p>
                      </div>
                    </div>

                    <div className="staff-row-card">
                      <label className="staff-label">
                        Minimum Accuracy Required for Certificate (0–100%)
                      </label>
                      <div className="flex items-center gap-3">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={globalPassThresholdDraft}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setGlobalPassThresholdDraft(raw);
                            const parsed = parseInt(raw, 10);
                            if (!Number.isNaN(parsed)) {
                              setGlobalPassThresholdInput(clampPassThresholdPct(parsed));
                            }
                          }}
                          onBlur={() => {
                            const parsed = parseInt(globalPassThresholdDraft, 10);
                            const clamped = clampPassThresholdPct(
                              Number.isNaN(parsed) ? globalPassThresholdInput : parsed,
                            );
                            setGlobalPassThresholdInput(clamped);
                            setGlobalPassThresholdDraft(String(clamped));
                          }}
                          className="w-28 rounded-xl border border-border bg-card px-3 py-2 font-mono text-lg font-black text-center text-foreground outline-none focus:border-primary"
                        />
                        <div className="flex-1 text-xs text-muted-foreground leading-snug">
                          Current active policy:{" "}
                          <strong className="text-foreground">{globalThreshold}%</strong> minimum
                          accuracy. Examinees scoring below{" "}
                          <strong className="text-destructive">{globalThreshold}%</strong> are
                          marked <strong>FAILED</strong> and do not receive a certificate.
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      className="flex w-full items-center justify-center gap-2 rounded-2xl bg-primary py-2.5 text-xs font-extrabold text-primary-foreground shadow-sm hover:bg-primary/90 transition"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>Save Global Passing Threshold</span>
                    </button>
                  </form>

                  {/* Per-Course Passing Threshold Overrides */}
                  <div className="lg:col-span-7 staff-panel space-y-4 shadow-sm">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="staff-panel-title">
                          Per-Course Passing Threshold Overrides
                        </h3>
                        <p className="text-[11px] text-muted-foreground">
                          Leave blank to inherit the {globalThreshold}% global threshold, or enter a
                          custom % and press Enter.
                        </p>
                      </div>
                      <span className="rounded-full bg-primary/10 px-3 py-1 font-mono text-[11px] font-bold text-primary">
                        {courses.length} Courses
                      </span>
                    </div>

                    <div className="max-h-56 overflow-y-auto rounded-2xl border border-border divide-y divide-border/60">
                      {courses.map((course) => {
                        const effectiveCourseThreshold = resolvePassThresholdPct({
                          courseThreshold: course.passThresholdPct,
                          brandingDefaultThreshold: branding.defaultPassThresholdPct,
                        });
                        return (
                          <div
                            key={course.id}
                            className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-background/60"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-[11px] font-black text-primary">
                                  {course.code}
                                </span>
                                <span className="text-xs font-bold text-foreground truncate">
                                  {course.titleEn}
                                </span>
                              </div>
                              <div className="text-[10px] text-muted-foreground">
                                Effective: Pass &ge; {effectiveCourseThreshold}%{" "}
                                {typeof course.passThresholdPct === "number"
                                  ? "(Course Override)"
                                  : "(Global Default)"}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <input
                                key={`${course.id}-${course.passThresholdPct ?? "global"}`}
                                type="number"
                                min={0}
                                max={100}
                                defaultValue={
                                  typeof course.passThresholdPct === "number"
                                    ? String(course.passThresholdPct)
                                    : ""
                                }
                                placeholder={`${globalThreshold}%`}
                                onBlur={(e) => {
                                  const next = e.target.value.trim();
                                  const prevStr =
                                    typeof course.passThresholdPct === "number"
                                      ? String(course.passThresholdPct)
                                      : "";
                                  if (next !== prevStr) {
                                    handleUpdateCourseThreshold(course, next);
                                  }
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    (e.target as HTMLInputElement).blur();
                                  }
                                }}
                                className="w-20 rounded-xl border border-border bg-card px-2.5 py-1.5 font-mono text-xs font-bold text-center text-foreground outline-none focus:border-primary"
                              />
                              {typeof course.passThresholdPct === "number" && (
                                <button
                                  type="button"
                                  onClick={() => handleUpdateCourseThreshold(course, "")}
                                  className="rounded-lg border border-border px-2 py-1 text-[10px] font-bold text-muted-foreground hover:text-foreground"
                                  title="Reset to Global Default"
                                >
                                  Reset
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Issued Certificates Registry */}
                <div className="staff-panel space-y-4 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="staff-panel-title flex items-center gap-2">
                        <Award className="h-5 w-5 text-emerald-500" />
                        <span>All Issued Verifiable Certificates ({filteredCerts.length})</span>
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        Only examinees meeting their assessment passing threshold are issued
                        certificates here.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleExportCertificatesCsv(filteredCerts)}
                      disabled={filteredCerts.length === 0}
                      className="staff-input disabled:opacity-50"
                    >
                      <FileSpreadsheet className="h-4 w-4 text-emerald-500" />
                      <span>Export CSV</span>
                    </button>
                  </div>

                  {/* Search & Filter Bar */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                    <div className="sm:col-span-2 relative">
                      <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={certSearch}
                        onChange={(e) => setCertSearch(e.target.value)}
                        placeholder="Search by Certificate ID, student name, roll, or assessment..."
                        className="staff-input pl-9 pr-3"
                      />
                    </div>

                    <select
                      value={certKindFilter}
                      onChange={(e) =>
                        setCertKindFilter(
                          e.target.value as "all" | "course_completion" | "quiz_session",
                        )
                      }
                      className="staff-input"
                    >
                      <option value="all">All kinds</option>
                      <option value="course_completion">Course completion</option>
                      <option value="quiz_session">Quiz session</option>
                    </select>

                    <select
                      value={certRegionFilter}
                      onChange={(e) => setCertRegionFilter(e.target.value)}
                      className="staff-input"
                    >
                      <option value="all">All Regions ({certificates.length})</option>
                      {uniqueCertRegions.map((reg) => (
                        <option key={reg} value={reg}>
                          {reg}
                        </option>
                      ))}
                    </select>

                    <select
                      value={certQuizFilter}
                      onChange={(e) => setCertQuizFilter(e.target.value)}
                      className="staff-input"
                    >
                      <option value="all">All Assessments</option>
                      {uniqueCertQuizzes.map((qt) => (
                        <option key={qt} value={qt}>
                          {qt}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Certificates Table */}
                  <div className="overflow-x-auto rounded-2xl border border-border">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-border bg-muted/40 text-left font-display">
                          <th className="p-3 font-bold">Cert Number</th>
                          <th className="p-3 font-bold">Student &amp; Roll</th>
                          <th className="p-3 font-bold">Kind / Assessment</th>
                          <th className="p-3 font-bold">Region</th>
                          <th className="p-3 font-bold text-center">Score</th>
                          <th className="p-3 font-bold text-center">Issued</th>
                          <th className="p-3 font-bold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {filteredCerts.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="p-8 text-center text-muted-foreground">
                              No issued certificates match your current filter.
                            </td>
                          </tr>
                        ) : (
                          filteredCerts.map((cert) => {
                            const kind =
                              cert.kind || (cert.courseId ? "course_completion" : "quiz_session");
                            const isCourse = kind === "course_completion";
                            const acc =
                              cert.combinedScorePct ??
                              cert.accuracyPercent ??
                              cert.scorePct ??
                              0;
                            const isConfirmingRevoke =
                              confirmRevokeCertNo === cert.certificateNumber;
                            return (
                              <tr key={cert.id} className="hover:bg-accent/30 transition-colors">
                                <td className="p-3 font-mono font-black text-primary whitespace-nowrap">
                                  {cert.certificateNumber}
                                </td>
                                <td className="p-3">
                                  <div className="font-bold text-foreground">
                                    {cert.studentName}
                                  </div>
                                  <div className="font-mono text-[10px] text-muted-foreground">
                                    Roll: {cert.studentRoll}
                                    {!isCourse && (
                                      <>
                                        {" "}
                                        · Rank #{cert.rank}/{cert.totalParticipants}
                                      </>
                                    )}
                                  </div>
                                </td>
                                <td className="p-3 max-w-[240px]">
                                  <span
                                    className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                      isCourse
                                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                        : "bg-sky-500/15 text-sky-800 dark:text-sky-300"
                                    }`}
                                  >
                                    {isCourse ? "Course" : "Quiz"}
                                  </span>
                                  <div className="mt-1 font-semibold text-foreground truncate">
                                    {cert.quizTitle}
                                  </div>
                                </td>
                                <td className="p-3">
                                  <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-[10px] font-bold text-primary whitespace-nowrap">
                                    {cert.regionName || "Dhaka Range"}
                                  </span>
                                </td>
                                <td className="p-3 text-center whitespace-nowrap">
                                  {isCourse ? (
                                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                                      Combined {acc}%
                                    </span>
                                  ) : (
                                    <>
                                      <span className="font-mono font-black text-foreground">
                                        {(cert.marksObtained ?? cert.score ?? 0).toLocaleString()}
                                      </span>{" "}
                                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                                        {acc}%
                                      </span>
                                    </>
                                  )}
                                </td>
                                <td className="p-3 text-center font-mono text-muted-foreground whitespace-nowrap">
                                  {cert.issueDate}
                                </td>
                                <td className="p-3 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center justify-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setPreviewCert(cert)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-bold text-foreground hover:bg-accent"
                                      title="Preview Certificate"
                                    >
                                      <Eye className="h-3 w-3" />
                                      <span>Preview</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={downloadingCertNo === cert.certificateNumber}
                                      onClick={() => handleDownloadAdminCertPdf(cert)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-primary/30 bg-primary/10 px-2.5 py-1 text-[11px] font-bold text-primary hover:bg-primary/20 disabled:opacity-50"
                                      title="Download Official PDF"
                                    >
                                      <Download className="h-3 w-3" />
                                      <span>
                                        {downloadingCertNo === cert.certificateNumber
                                          ? "..."
                                          : "PDF"}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={emailingCertNo === cert.certificateNumber}
                                      onClick={() => void handleEmailCourseCertificate(cert)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-700 hover:bg-emerald-500/20 disabled:opacity-50"
                                      title="Email certificate to roster address"
                                    >
                                      <Mail className="h-3 w-3" />
                                      <span>
                                        {emailingCertNo === cert.certificateNumber ? "..." : "Email"}
                                      </span>
                                    </button>
                                    <Link
                                      to="/verify/$certId"
                                      params={{ certId: cert.certificateNumber }}
                                      className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-bold text-emerald-600 dark:text-emerald-400 hover:bg-accent"
                                      title="Open Public Verification Page"
                                    >
                                      <ExternalLink className="h-3 w-3" />
                                      <span>Verify</span>
                                    </Link>
                                    {isConfirmingRevoke ? (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          db.deleteCertificate(cert.certificateNumber);
                                          setConfirmRevokeCertNo(null);
                                          refreshAll();
                                          showNotice(
                                            `Revoked certificate ${cert.certificateNumber} for ${cert.studentName}.`,
                                          );
                                        }}
                                        className="inline-flex items-center gap-1 rounded-lg bg-destructive px-2.5 py-1 text-[11px] font-extrabold text-destructive-foreground hover:bg-destructive/90"
                                      >
                                        <Trash2 className="h-3 w-3" />
                                        <span>Confirm Revoke</span>
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setConfirmRevokeCertNo(cert.certificateNumber)
                                        }
                                        className="inline-flex items-center gap-1 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1 text-[11px] font-bold text-destructive hover:bg-destructive/20"
                                        title="Revoke Certificate"
                                      >
                                        <Trash2 className="h-3 w-3" />
                                        <span>Revoke</span>
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Revoked Certificates Registry & Restore Controls */}
                {revokedCertificates.length > 0 && (
                  <div className="rounded-3xl border border-amber-500/30 bg-amber-500/5 p-5 space-y-3 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="font-display text-sm font-black text-foreground flex items-center gap-2">
                          <ShieldAlert className="h-4 w-4 text-amber-500" />
                          <span>Revoked Certificates Registry ({revokedCertificates.length})</span>
                        </h3>
                        <p className="text-xs text-muted-foreground">
                          Revoked credentials return &ldquo;Certificate Revoked&rdquo; on public
                          /verify checks until restored.
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {revokedCertificates.map((certNo) => (
                        <div
                          key={certNo}
                          className="inline-flex items-center gap-2 rounded-xl border border-amber-500/30 bg-background px-3 py-1.5 text-xs"
                        >
                          <code className="font-mono font-bold text-amber-600 dark:text-amber-400">
                            {certNo}
                          </code>
                          <button
                            type="button"
                            onClick={async () => {
                              const ok = await db.restoreCertificate(certNo);
                              refreshAll();
                              showNotice(
                                ok
                                  ? `Restored certificate ${certNo}.`
                                  : `Could not restore ${certNo}. Please verify administrator login.`,
                              );
                            }}
                            className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-bold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20"
                          >
                            Restore
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Recent Exam Candidate Pass / Fail Eligibility Log */}
                <div className="staff-panel space-y-4 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="staff-panel-title flex items-center gap-2">
                        <ShieldCheck className="h-4 w-4 text-primary" />
                        <span>
                          Candidate Pass / Fail &amp; Certificate Eligibility Log (Latest{" "}
                          {Math.min(40, examResults.length)})
                        </span>
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        Displays both qualified candidates (certificate issued) and non-passing
                        attempts blocked by threshold policy.
                      </p>
                    </div>
                  </div>

                  <div className="overflow-x-auto rounded-2xl border border-border">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-border bg-muted/40 text-left font-display">
                          <th className="p-3 font-bold">PIN / Assessment</th>
                          <th className="p-3 font-bold">Candidate &amp; Roll</th>
                          <th className="p-3 font-bold">Region</th>
                          <th className="p-3 font-bold text-center">Accuracy / Required</th>
                          <th className="p-3 font-bold text-center">Score</th>
                          <th className="p-3 font-bold text-right">Eligibility Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {examResults.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="p-6 text-center text-muted-foreground">
                              No exam attempt records recorded yet.
                            </td>
                          </tr>
                        ) : (
                          examResults.slice(0, 40).map((r) => {
                            const sess = examSessions.find(
                              (s) => s.id === r.sessionId || s.pin === r.pin,
                            );
                            const sessQuiz = sess
                              ? quizzes.find((q) => q.id === sess.quizId || q.slug === sess.quizId)
                              : undefined;
                            const sessCourse = sessQuiz?.courseId
                              ? courses.find((c) => c.id === sessQuiz.courseId)
                              : undefined;
                            const effThreshold = resolvePassThresholdPct({
                              sessionThreshold: sess?.passThresholdPct,
                              courseThreshold: sessCourse?.passThresholdPct,
                              brandingDefaultThreshold: branding.defaultPassThresholdPct,
                            });
                            const didPass =
                              typeof r.passed === "boolean"
                                ? r.passed
                                : isPassingScore(r.accuracyPct, effThreshold);
                            const candidateCertNo = formatDeterministicCertNumber(
                              r.pin,
                              r.rollNumber,
                              r.rank,
                            ).toUpperCase();
                            const hasCert = certNumberSet.has(candidateCertNo);
                            return (
                              <tr key={r.id} className="hover:bg-accent/30 transition-colors">
                                <td className="p-3">
                                  <div className="font-mono font-bold text-primary">
                                    PIN {r.pin}
                                  </div>
                                  <div className="text-[11px] text-muted-foreground truncate max-w-[200px]">
                                    {sess?.quizTitleEn || sess?.quizId || "Assessment"}
                                  </div>
                                </td>
                                <td className="p-3">
                                  <div className="font-bold text-foreground">{r.name}</div>
                                  <div className="font-mono text-[10px] text-muted-foreground">
                                    Roll: {r.rollNumber}
                                  </div>
                                </td>
                                <td className="p-3 text-muted-foreground font-semibold">
                                  {r.regionName || "Dhaka Range"}
                                </td>
                                <td className="p-3 text-center font-mono">
                                  <span
                                    className={`font-black ${
                                      didPass
                                        ? "text-emerald-600 dark:text-emerald-400"
                                        : "text-destructive"
                                    }`}
                                  >
                                    {r.accuracyPct}%
                                  </span>{" "}
                                  <span className="text-muted-foreground">/ {effThreshold}%</span>
                                </td>
                                <td className="p-3 text-center font-mono font-bold text-foreground">
                                  {r.score.toLocaleString()}
                                </td>
                                <td className="p-3 text-right whitespace-nowrap">
                                  {didPass ? (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-600 dark:text-emerald-400">
                                      <CheckCircle2 className="h-3 w-3" />
                                      <span>
                                        {hasCert
                                          ? "PASSED · Cert Issued"
                                          : "PASSED · Revoked/Pending"}
                                      </span>
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 border border-destructive/30 px-2.5 py-0.5 text-[10px] font-extrabold text-destructive">
                                      <XCircle className="h-3 w-3" />
                                      <span>FAILED (&lt;{effThreshold}%) · No Cert</span>
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            );
          })()}

        {/* Certificate Preview Modal */}
        {previewCert && (
          <div className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-4 sm:p-8 flex flex-col items-center justify-start">
            <div className="w-full max-w-5xl staff-panel p-4 sm:p-6 shadow-2xl space-y-4 my-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
                <div>
                  <span className="font-mono text-[10px] font-bold uppercase text-primary">
                    {previewCert.certificateNumber}
                  </span>
                  <h3 className="staff-panel-title">
                    {previewCert.studentName} · {previewCert.quizTitle}
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={downloadingCertNo === previewCert.certificateNumber}
                    onClick={() => handleDownloadAdminCertPdf(previewCert)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-extrabold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>
                      {downloadingCertNo === previewCert.certificateNumber
                        ? "Generating..."
                        : "Download PDF"}
                    </span>
                  </button>
                  <Link to="/verify/$certId"
                    params={{ certId: previewCert.certificateNumber }}
                    className="staff-row-card"
                  >
                    <ExternalLink className="h-3.5 w-3.5 text-emerald-500" />
                    <span>Open Verification</span>
                  </Link>
                  <button
                    type="button"
                    onClick={() => setPreviewCert(null)}
                    className="rounded-xl border border-border p-2 text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <CertificateView certificate={previewCert} />
            </div>
          </div>
        )}

        {/* Edit Instructor / Reset Password Modal */}
        {editingUser && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-in fade-in">
            <div className="w-full max-w-lg staff-panel shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-border pb-3">
                <div>
                  <span className="font-mono text-[10px] font-bold uppercase text-primary">
                    {editingUser.email}
                  </span>
                  <h3 className="staff-panel-title">
                    Edit Account &amp; Course Assignments
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="rounded-xl p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleSaveEditedUser} className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="staff-label mb-1">
                      Full Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={editUserName}
                      onChange={(e) => setEditUserName(e.target.value)}
                      className="staff-input text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="staff-label mb-1">
                      Role
                    </label>
                    <select
                      value={editUserRole}
                      disabled={editingUser.email === "admin@onnesha.app"}
                      onChange={(e) => setEditUserRole(e.target.value as "instructor" | "admin")}
                      className="staff-input text-xs font-bold disabled:opacity-60"
                    >
                      <option value="instructor">Faculty Instructor</option>
                      <option value="admin">Super Admin</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="staff-label mb-1">
                      Designation
                    </label>
                    <input
                      type="text"
                      value={editUserDesignation}
                      onChange={(e) => setEditUserDesignation(e.target.value)}
                      className="staff-input text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="staff-label mb-1">
                      Phone Number
                    </label>
                    <input
                      type="tel"
                      value={editUserPhone}
                      onChange={(e) => setEditUserPhone(e.target.value)}
                      className="staff-input font-mono text-xs font-semibold"
                    />
                  </div>
                </div>

                <div>
                  <label className="staff-label mb-1">
                    Institution / Wing
                  </label>
                  <input
                    type="text"
                    value={editUserInstitution}
                    onChange={(e) => setEditUserInstitution(e.target.value)}
                    className="staff-input text-xs font-semibold"
                  />
                </div>

                <div>
                  <label className="staff-label mb-1">
                    Reset Password (Optional — leave blank to keep current)
                  </label>
                  <input
                    type="password"
                    minLength={6}
                    value={editUserPassword}
                    onChange={(e) => setEditUserPassword(e.target.value)}
                    placeholder="Enter new password (min 6 chars)"
                    className="staff-input text-xs font-semibold"
                  />
                </div>

                <div>
                  <label className="staff-label mb-1">
                    Assigned Courses ({editUserCourses.length})
                  </label>
                  <div className="staff-row-card">
                    {courses.map((c) => {
                      const checked = editUserCourses.includes(c.id);
                      return (
                        <label
                          key={c.id}
                          className="flex items-center gap-2 rounded-lg p-1.5 text-xs cursor-pointer hover:bg-muted/50"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setEditUserCourses((prev) =>
                                prev.includes(c.id)
                                  ? prev.filter((id) => id !== c.id)
                                  : [...prev, c.id],
                              )
                            }
                          />
                          <span className="font-mono font-bold text-primary">{c.code}</span>
                          <span className="truncate text-foreground">{c.titleEn}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingUser(null)}
                    className="rounded-xl border border-border px-4 py-2 text-xs font-bold text-muted-foreground hover:text-foreground"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="staff-btn-primary"
                  >
                    Save Changes
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* MODAL: STUDENT PORTAL CREDENTIALS & ACCESS EDITOR */}
        {editingStudent && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-4"
            onClick={() => setEditingStudent(null)}
          >
            <div
              className="w-full max-w-lg rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-display text-lg font-extrabold text-foreground flex items-center gap-2">
                    <Pencil className="h-5 w-5 text-primary" />
                    <span>Edit Student Profile &amp; Access</span>
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Update student name, roll, mobile number, Gmail, training centre, or portal password.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingStudent(null)}
                  className="rounded-xl p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {editStdError && (
                <div className="flex items-start gap-2 rounded-2xl border border-destructive/40 bg-destructive/10 p-3 text-xs font-semibold text-destructive">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{editStdError}</span>
                </div>
              )}

              {editStdSavedMsg && !lastIssuedCreds && (
                <div className="flex items-start gap-2 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{editStdSavedMsg}</span>
                </div>
              )}

              {lastIssuedCreds && (
                <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-extrabold text-emerald-800 dark:text-emerald-300">
                      {lastIssuedCreds.emailed
                        ? `Credentials mailed to ${lastIssuedCreds.email} (${lastIssuedCreds.provider})`
                        : "New Portal Password Ready to Share"}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const text = `Student Portal: ${window.location.origin}/portal\nRoll ID: ${lastIssuedCreds.rollNumber}${
                          lastIssuedCreds.username ? `\nUsername: ${lastIssuedCreds.username}` : ""
                        }${lastIssuedCreds.email ? `\nEmail: ${lastIssuedCreds.email}` : ""}\nPassword: ${lastIssuedCreds.password}`;
                        navigator.clipboard?.writeText(text).catch(() => {});
                        setCopiedCredPassword(true);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-800"
                    >
                      {copiedCredPassword ? (
                        <Check className="h-3 w-3" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      <span>{copiedCredPassword ? "Copied!" : "Copy Login Info"}</span>
                    </button>
                  </div>
                  <div className="font-mono text-sm font-black tracking-wider text-foreground">
                    {lastIssuedCreds.password}
                  </div>
                </div>
              )}

              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="staff-label mb-1 block">Roll ID</label>
                    <input
                      type="text"
                      value={editStdRoll}
                      onChange={(e) => setEditStdRoll(e.target.value)}
                      className="staff-input font-mono text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="staff-label mb-1 block">Custom Username (Optional)</label>
                    <input
                      type="text"
                      value={editStdUsername}
                      onChange={(e) => setEditStdUsername(e.target.value)}
                      placeholder="e.g. sifat.gzp01"
                      className="staff-input font-mono text-xs"
                    />
                  </div>
                </div>

                <div>
                  <label className="staff-label mb-1 block">Full Name</label>
                  <input
                    type="text"
                    value={editStdName}
                    onChange={(e) => setEditStdName(e.target.value)}
                    className="staff-input text-xs font-semibold"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="staff-label mb-1 block">Registered Email</label>
                    <input
                      type="email"
                      value={editStdEmail}
                      onChange={(e) => setEditStdEmail(e.target.value)}
                      placeholder="student@gmail.com"
                      className="staff-input text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="staff-label mb-1 block">Mobile Number</label>
                    <input
                      type="tel"
                      value={editStdPhone}
                      onChange={(e) => setEditStdPhone(e.target.value)}
                      placeholder="01XXXXXXXXX"
                      className="staff-input text-xs font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="staff-label mb-1 block">Training Centre / Region</label>
                  <select
                    value={editStdRegionId}
                    onChange={(e) => setEditStdRegionId(e.target.value)}
                    className="staff-input text-xs font-semibold"
                  >
                    {regions.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.nameEn} ({r.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="rounded-2xl border border-border bg-muted/30 p-3.5 space-y-2.5">
                  <label className="staff-label block">
                    Set Custom Password (optional — leave blank to keep current or auto-generate)
                  </label>
                  <input
                    type="text"
                    value={editStdPassword}
                    onChange={(e) => setEditStdPassword(e.target.value)}
                    placeholder="Type password (min 6 chars) or use auto-generate button"
                    className="staff-input font-mono text-xs"
                  />
                  <label className="flex items-center gap-2 text-[11px] font-semibold text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editStdForceChange}
                      onChange={(e) => setEditStdForceChange(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-border text-primary"
                    />
                    <span>Prompt student to set their own personal password after signing in</span>
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                <button
                  type="button"
                  disabled={savingStudentCreds}
                  onClick={() => void handleSaveStudentCredentials({ generatePassword: true, sendEmail: false })}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-2 text-xs font-bold text-foreground hover:bg-accent disabled:opacity-50"
                >
                  <RefreshCw className="h-3.5 w-3.5 text-primary" />
                  <span>Generate Password</span>
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={savingStudentCreds}
                    onClick={() => void handleSaveStudentCredentials({ sendEmail: false })}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-extrabold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  >
                    {savingStudentCreds ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Check className="h-3.5 w-3.5" />
                    )}
                    <span>Save Changes</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingStudentCreds}
                    onClick={() => void handleSaveStudentCredentials({ sendEmail: true })}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-500/20 dark:text-emerald-200 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>Save &amp; Email Login</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

      </div>

    </StaffShell>
  );
}
